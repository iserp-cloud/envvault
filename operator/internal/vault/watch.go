package vault

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"time"
)

// ErrWatchUnsupported means this hub has no push channel (an older hub, or the Cloudflare worker).
// The caller keeps polling.
var ErrWatchUnsupported = errors.New("hub has no push channel")

// EnvChange is a version bump. It never carries a value or ciphertext.
type EnvChange struct {
	TenantID    string `json:"tenantId"`
	Project     string `json:"project"`
	Environment string `json:"environment"`
	UpdatedAt   string `json:"updatedAt"`
	Removed     bool   `json:"removed"`
}

// watchIdle is how long a silent stream may sit. The hub sends a comment well inside this;
// a hub that vanished without closing the socket would otherwise hold the goroutine forever.
const watchIdle = 45 * time.Second

// Watch reads the hub's push stream until ctx is cancelled or the stream fails.
// onConnect runs once the hub has accepted the stream, before the first event.
func (c *Client) Watch(ctx context.Context, onConnect func(), fn func(EnvChange)) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base+"/k8s/watch", nil)
	if err != nil {
		return err
	}
	req.Header.Set("authorization", "Bearer "+c.bearer)
	req.Header.Set("accept", "text/event-stream")
	res, err := c.watch.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("could not reach the hub: %w", unwrapURLError(err))
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusMethodNotAllowed || res.StatusCode == http.StatusNotImplemented {
		return ErrWatchUnsupported
	}
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("hub push channel answered %d", res.StatusCode)
	}
	if !strings.Contains(strings.ToLower(res.Header.Get("content-type")), "text/event-stream") {
		// A 200 that is not the stream (the dashboard HTML, for example) is not a channel.
		return ErrWatchUnsupported
	}
	if onConnect != nil {
		onConnect()
	}
	return readSSE(ctx, res.Body, fn)
}

func readSSE(ctx context.Context, body io.ReadCloser, fn func(EnvChange)) error {
	// Closing the body unblocks the read when the hub stops sending without hanging up.
	var last atomic.Int64
	last.Store(time.Now().UnixNano())
	done := make(chan struct{})
	defer close(done)
	go func() {
		ticker := time.NewTicker(5 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				if time.Since(time.Unix(0, last.Load())) > watchIdle {
					_ = body.Close()
					return
				}
			}
		}
	}()

	reader := bufio.NewReader(body)
	var event, data string
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		line, err := reader.ReadString('\n')
		last.Store(time.Now().UnixNano())
		if len(line) > 64<<10 {
			return errors.New("hub push event is too large")
		}
		if len(line) > 0 {
			line = strings.TrimRight(line, "\r\n")
			if line == "" {
				dispatchSSE(event, data, fn)
				event, data = "", ""
			} else if !strings.HasPrefix(line, ":") {
				name, value, _ := strings.Cut(line, ":")
				value = strings.TrimPrefix(value, " ")
				switch name {
				case "event":
					event = value
				case "data":
					if data == "" {
						data = value
					} else {
						data += "\n" + value
					}
				}
			}
		}
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if errors.Is(err, io.EOF) {
				dispatchSSE(event, data, fn)
				return io.EOF
			}
			return err
		}
	}
}

func dispatchSSE(event, data string, fn func(EnvChange)) {
	if event != "env" || data == "" || fn == nil {
		return
	}
	var change EnvChange
	if json.Unmarshal([]byte(data), &change) != nil {
		return
	}
	if change.Project == "" || change.Environment == "" {
		return
	}
	fn(change)
}
