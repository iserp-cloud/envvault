package controller

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-logr/logr"
	appsv1 "k8s.io/api/apps/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/event"
	logf "sigs.k8s.io/controller-runtime/pkg/log"

	"github.com/iserp-cloud/envvault/operator/internal/vault"
)

type memSink struct {
	mu   sync.Mutex
	msgs []string
}

func (s *memSink) Init(logr.RuntimeInfo) {}

func (s *memSink) Enabled(int) bool { return true }

func (s *memSink) Info(_ int, msg string, keysAndValues ...any) {
	var b strings.Builder
	b.WriteString(msg)
	for i := 0; i+1 < len(keysAndValues); i += 2 {
		fmt.Fprintf(&b, " %v=%v", keysAndValues[i], keysAndValues[i+1])
	}
	s.mu.Lock()
	s.msgs = append(s.msgs, b.String())
	s.mu.Unlock()
}

func (s *memSink) Error(error, string, ...any) {}

func (s *memSink) WithValues(...any) logr.LogSink { return s }

func (s *memSink) WithName(string) logr.LogSink { return s }

func (s *memSink) has(part string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, msg := range s.msgs {
		if strings.Contains(msg, part) {
			return true
		}
	}
	return false
}

func (s *memSink) joined() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return strings.Join(s.msgs, "\n")
}

func TestHubPushUpdatesSecretWithoutRolling(t *testing.T) {
	e := setup(t)
	if err := e.c.Create(context.Background(), &appsv1.Deployment{ObjectMeta: metav1.ObjectMeta{Name: "web", Namespace: "prod"}}); err != nil {
		t.Fatal(err)
	}
	e.reconcile(t)
	tok, err := vault.DecodeToken(e.v.ServiceToken)
	if err != nil {
		t.Fatal(err)
	}
	e.r.watchMu.Lock()
	interest := e.r.interests[e.key]
	e.r.watchMu.Unlock()
	if interest.client == nil {
		t.Fatal("reconcile did not register the hub")
	}

	sink := &memSink{}
	ctx := logf.IntoContext(context.Background(), logr.New(sink))
	e.r.events = make(chan event.TypedGenericEvent[*metav1.PartialObjectMetadata], 1)

	e.r.deliverHubPush(ctx, interest.client, vault.EnvChange{TenantID: tok.W, Project: "other", Environment: "nope"})
	if e.r.consumeHubPush(e.key) {
		t.Fatal("an unrelated environment woke the secret")
	}

	e.hub.updatedAt.Store("2026-02-02T00:00:00Z")
	before := e.hub.getEnvs.Load()
	e.r.deliverHubPush(ctx, interest.client, vault.EnvChange{
		TenantID: tok.W, Project: e.v.Environment.Project, Environment: e.v.Environment.Name, UpdatedAt: "2026-02-02T00:00:00Z",
	})
	select {
	case got := <-e.r.events:
		if got.Object.GetNamespace() != "prod" || got.Object.GetName() != "my-app" {
			t.Fatalf("enqueued %s/%s", got.Object.GetNamespace(), got.Object.GetName())
		}
	case <-time.After(time.Second):
		t.Fatal("push was not enqueued")
	}
	if !sink.has("hub push to kubernetes") {
		t.Fatalf("logs:\n%s", sink.joined())
	}

	if _, err := e.r.Reconcile(ctx, ctrl.Request{NamespacedName: e.key}); err != nil {
		t.Fatal(err)
	}
	if e.hub.getEnvs.Load() != before+1 {
		t.Fatalf("downloaded %d times after the push", e.hub.getEnvs.Load())
	}
	if !strings.HasPrefix(e.secret(t).Annotations[annSource], "2026-02-02") {
		t.Fatalf("secret not updated: %s", e.secret(t).Annotations[annSource])
	}
	if !sink.has("hub push applied") {
		t.Fatalf("logs:\n%s", sink.joined())
	}
	for _, value := range e.v.Environment.Expected {
		if value != "" && sink.has(value) {
			t.Fatalf("log leaked a value:\n%s", sink.joined())
		}
	}
	var deployment appsv1.Deployment
	if err := e.c.Get(context.Background(), types.NamespacedName{Namespace: "prod", Name: "web"}, &deployment); err != nil {
		t.Fatal(err)
	}
	if deployment.Spec.Template.Annotations[annRolled] != "" {
		t.Fatal("deployment rolled without restartOn")
	}
}

func TestHubPushWakesPullLinkOnly(t *testing.T) {
	e := setupLinks(t, "*")
	e.h.links = []vault.AgentLink{
		e.link("pull-1", "prod", "app-env", "pull"),
		e.link("push-1", "prod", "app-src", "push"),
	}
	e.poll(t)
	e.reconcile(t, "pull-1")
	tok, err := vault.DecodeToken(e.v.ServiceToken)
	if err != nil {
		t.Fatal(err)
	}
	sink := &memSink{}
	ctx := logf.IntoContext(context.Background(), logr.New(sink))

	if ids := e.l.deliverHubPush(ctx, vault.EnvChange{TenantID: "someone-else", Project: e.v.Environment.Project, Environment: e.v.Environment.Name}); len(ids) != 0 {
		t.Fatalf("other tenant: %v", ids)
	}
	e.h.mu.Lock()
	e.h.version++
	e.h.mu.Unlock()
	ids := e.l.deliverHubPush(ctx, vault.EnvChange{
		TenantID: tok.W, Project: e.v.Environment.Project, Environment: e.v.Environment.Name, UpdatedAt: "2026-01-01T00:00:02Z",
	})
	if len(ids) != 1 || ids[0] != "pull-1" {
		t.Fatalf("woke %v", ids)
	}
	if _, err := e.l.Reconcile(ctx, ctrl.Request{NamespacedName: types.NamespacedName{Name: "pull-1"}}); err != nil {
		t.Fatal(err)
	}
	secret, ok := e.secret("prod", "app-env")
	if !ok {
		t.Fatal("pull secret missing")
	}
	if !strings.Contains(secret.Annotations[annSource], "2026-01-01T00:00:02Z") {
		t.Fatalf("secret not updated from the push: %s", secret.Annotations[annSource])
	}
	if _, ok := e.secret("prod", "app-src"); ok {
		t.Fatal("push link was written")
	}
	if !sink.has("hub push to kubernetes") || !sink.has("hub push applied") {
		t.Fatalf("logs:\n%s", sink.joined())
	}
}
