# Hub push to Kubernetes

When an environment changes on the hub, the operator updates the matching Secret or ConfigMap immediately. The existing poll (`refreshInterval`, `--link-interval`) stays as the fallback. `restartOn` stays opt-in: a push does not roll pods unless the `EnvVaultSecret` lists them.

The channel carries the environment's identity and version, never values or ciphertext. The operator still downloads and decrypts through the normal read path.

## Tasks

- [x] Hub watch: in-process wake plus a short database check, so another hub replica is still seen within a couple of seconds
- [x] `GET /k8s/watch` (SSE), bearer auth, only environments that token can read
- [x] Publish after a successful save, rotation, or delete
- [x] Cloudflare worker answers 404 (it cannot hold the stream); the operator treats that as "no channel"
- [x] Operator: one stream per hub client, wake `EnvVaultSecret` and pull links, leave push links on their own watch
- [x] Log `hub push to kubernetes` and `hub push applied` on the operator
- [x] Tests: hub filtering, SSE parse, secret updated without a rollout, pull link woken and push link not

## Fallback

If the stream drops, the hub is old, or this is the Cloudflare worker, the operator logs that and keeps polling. A missed event is caught on the next interval.
