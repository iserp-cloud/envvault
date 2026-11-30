package vault

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestWatchReadsOneEnvEvent(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("authorization") != "Bearer secret-token" {
			t.Errorf("authorization = %q", r.Header.Get("authorization"))
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(": ready\n\n"))
		_, _ = w.Write([]byte("event: env\ndata: not-json\n\n"))
		_, _ = w.Write([]byte("event: env\ndata: {\"tenantId\":\"ten\",\"project\":\"app\",\"environment\":\"production\",\"updatedAt\":\"2026-04-01T00:00:00Z\"}\n\n"))
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
		<-r.Context().Done()
	}))
	t.Cleanup(srv.Close)

	client, err := NewClient(srv.URL, "secret-token", TLSOptions{Insecure: true})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	got := make(chan EnvChange, 1)
	done := make(chan error, 1)
	go func() {
		done <- client.Watch(ctx, nil, func(change EnvChange) { got <- change })
	}()

	select {
	case change := <-got:
		if change.TenantID != "ten" || change.Project != "app" || change.Environment != "production" || change.UpdatedAt != "2026-04-01T00:00:00Z" || change.Removed {
			t.Fatalf("%+v", change)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("no event")
	}
	cancel()
	select {
	case err := <-done:
		if err != nil && !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("watch did not return")
	}
}

func TestWatchUnsupportedWithoutStream(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		ctype  string
	}{
		{"missing", http.StatusNotFound, "application/json"},
		{"html", http.StatusOK, "text/html"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", tc.ctype)
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(`{"error":"no"}`))
			}))
			t.Cleanup(srv.Close)
			client, err := NewClient(srv.URL, "token", TLSOptions{Insecure: true})
			if err != nil {
				t.Fatal(err)
			}
			err = client.Watch(context.Background(), func() { t.Error("connected") }, nil)
			if !errors.Is(err, ErrWatchUnsupported) {
				t.Fatalf("got %v", err)
			}
		})
	}
}
