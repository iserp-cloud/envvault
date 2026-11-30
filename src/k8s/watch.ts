import type { IncomingMessage, ServerResponse } from "node:http";
import type { Kysely } from "kysely";
import { listReadableEnvironments } from "../db/environments.js";
import type { Database as DbSchema } from "../db/schema.js";
import { logError } from "../log.js";
import { getBearerToken } from "../rpc/context.js";
import { resolveAuth } from "../rpc/runtime.js";
import { securityHeaders } from "../security.js";

/** How often a live stream re-reads versions. Covers a save handled by another hub process. */
const TICK_MS = 2_000;
/** A comment this often, so a proxy that kills quiet connections does not drop the stream. */
const HEARTBEAT_MS = 15_000;
/** One operator opens one stream per token. A few extra covers a reconnect overlap. */
const MAX_WATCHES_PER_USER = 8;

export type WatchedEnv = {
  tenantId: string;
  project: string;
  environment: string;
  updatedAt: string;
};

export type EnvChangeEvent = WatchedEnv & {
  removed: boolean;
};

const watches = new Map<string, number>();
const wake = new Set<() => void>();
let generation = 0;

/**
 * Wake every open stream. The payload is not passed through: each stream re-reads the database,
 * so it sees a save from this process at once and a save from another replica on the next tick,
 * and it never emits an environment the caller can no longer read.
 */
export function publishEnvChange(): void {
  generation += 1;
  for (const notify of wake) notify();
}

function watchKey(row: Pick<WatchedEnv, "tenantId" | "project" | "environment">): string {
  return `${row.tenantId}\0${row.project}\0${row.environment}`;
}

/** Changes since `previous`. An empty previous is the baseline and emits nothing. */
export function diffWatched(
  previous: ReadonlyMap<string, string>,
  next: readonly WatchedEnv[],
): { events: EnvChangeEvent[]; cursor: Map<string, string> } {
  const cursor = new Map<string, string>();
  const events: EnvChangeEvent[] = [];
  for (const row of next) {
    const key = watchKey(row);
    cursor.set(key, row.updatedAt);
    const prior = previous.get(key);
    if (prior !== undefined && prior !== row.updatedAt) {
      events.push({ ...row, removed: false });
    }
  }
  for (const key of previous.keys()) {
    if (cursor.has(key)) continue;
    const [tenantId, project, environment] = key.split("\0");
    if (tenantId === undefined || project === undefined || environment === undefined) continue;
    events.push({ tenantId, project, environment, updatedAt: "", removed: true });
  }
  return { events, cursor };
}

function waitForChange(signal: AbortSignal, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      wake.delete(finish);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    wake.add(finish);
    signal.addEventListener("abort", finish, { once: true });
  });
}

function writeChunk(res: ServerResponse, chunk: string): boolean {
  // `write` returns false when the buffer is full, not when the client is gone. A few small
  // events must not drop the stream; a closed socket is `destroyed`.
  if (res.writableEnded || res.destroyed) return false;
  res.write(chunk);
  return true;
}

function eventData(event: EnvChangeEvent): string {
  const wire: EnvChangeEvent = {
    tenantId: event.tenantId,
    project: event.project,
    environment: event.environment,
    updatedAt: event.updatedAt,
    removed: event.removed,
  };
  return `event: env\ndata: ${JSON.stringify(wire)}\n\n`;
}

function sendJson(res: ServerResponse, status: number, error: string): void {
  res.writeHead(status, {
    "content-type": "application/json",
    ...securityHeaders("application/json"),
  });
  res.end(JSON.stringify({ error }));
}

/**
 * Server-sent events for one token. The first read is a baseline (no events); later reads emit
 * version changes. `: ready` tells the caller the baseline is in, so a save after that is not missed
 * as part of the snapshot.
 */
export async function handleK8sWatch(req: IncomingMessage, res: ServerResponse, db: Kysely<DbSchema>): Promise<void> {
  if (req.method !== "GET") {
    sendJson(res, 405, "Method not allowed");
    return;
  }
  const token = getBearerToken(req.headers);
  const auth = await resolveAuth(db, token);
  if (!auth) {
    sendJson(res, 401, token ? "Invalid auth token" : "Missing auth token");
    return;
  }
  const open = watches.get(auth.username) ?? 0;
  if (open >= MAX_WATCHES_PER_USER) {
    sendJson(res, 429, "Too many watch connections");
    return;
  }
  watches.set(auth.username, open + 1);

  const abort = new AbortController();
  const stop = () => abort.abort();
  req.on("close", stop);

  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    "x-accel-buffering": "no",
    connection: "keep-alive",
    ...securityHeaders("text/event-stream"),
  });
  req.socket?.setNoDelay(true);

  let cursor = new Map<string, string>();
  let primed = false;
  let lastBeat = Date.now();
  try {
    while (!abort.signal.aborted) {
      const seen = generation;
      let rows: WatchedEnv[];
      try {
        rows = await listReadableEnvironments(db, auth.username);
      } catch (err) {
        logError("k8s-watch", err);
        await waitForChange(abort.signal, TICK_MS);
        continue;
      }
      if (abort.signal.aborted) return;
      const diff = diffWatched(cursor, rows);
      cursor = diff.cursor;
      if (!primed) {
        primed = true;
        if (!writeChunk(res, ": ready\n\n")) return;
      } else {
        for (const event of diff.events) {
          if (!writeChunk(res, eventData(event))) return;
        }
      }
      const now = Date.now();
      if (now - lastBeat >= HEARTBEAT_MS) {
        if (!writeChunk(res, ": ping\n\n")) return;
        lastBeat = now;
      }
      if (generation !== seen) continue;
      await waitForChange(abort.signal, TICK_MS);
    }
  } finally {
    req.off("close", stop);
    const left = (watches.get(auth.username) ?? 1) - 1;
    if (left <= 0) watches.delete(auth.username);
    else watches.set(auth.username, left);
    if (!res.writableEnded) res.end();
  }
}
