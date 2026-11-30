package controller

import (
	"context"
	"errors"
	"time"

	logf "sigs.k8s.io/controller-runtime/pkg/log"

	"github.com/iserp-cloud/envvault/operator/internal/vault"
)

// watchHub keeps one push stream open. A dropped stream, or a hub with no channel, does not stop
// the caller's poll: that interval is what still delivers a change the stream missed.
func watchHub(ctx context.Context, fallback time.Duration, next func(context.Context) (*vault.Client, error), on func(vault.EnvChange)) {
	if fallback <= 0 {
		fallback = 30 * time.Second
	}
	log := logf.FromContext(ctx).WithName("hub-push")
	backoff := time.Second
	unsupported := false
	for {
		if ctx.Err() != nil {
			return
		}
		hub, err := next(ctx)
		if err != nil || hub == nil {
			if !wait(ctx, fallback) {
				return
			}
			continue
		}
		start := time.Now()
		err = hub.Watch(ctx, func() {
			log.Info("hub push channel connected")
		}, on)
		if ctx.Err() != nil {
			return
		}
		if errors.Is(err, vault.ErrWatchUnsupported) {
			if !unsupported {
				log.Info("hub has no push channel; refresh interval is the fallback")
				unsupported = true
			}
			if !wait(ctx, fallback) {
				return
			}
			continue
		}
		unsupported = false
		if time.Since(start) > 10*time.Second {
			backoff = time.Second
		}
		log.Info("hub push channel closed; refresh interval still applies", "error", err.Error())
		if !wait(ctx, backoff) {
			return
		}
		if backoff < 30*time.Second {
			backoff *= 2
		}
	}
}

func wait(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}
