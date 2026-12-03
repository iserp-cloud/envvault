import { useCallback, useEffect, useRef, useState } from "react";
import { listEnvironments, type EnvMeta, type Session } from "@/api";
import { isUnauthorized } from "@/lib/auth-errors";
import { createLoadQueue } from "@/lib/load-queue";

const PREFETCH_CONCURRENCY = 4;

type Token = { generation: number; version: number };

type Options = { session: Session; tenantId: string; onAuthFailure: () => void };

/**
 * Each project's environments, fetched the first time something needs them (a project is expanded, or the sidebar
 * filter is searching) and kept. One project failing to load is recorded for that project only. Switching workspace
 * clears everything.
 */
export function useProjectEnvironments({ session, tenantId, onAuthFailure }: Options) {
  const [envs, setEnvs] = useState<ReadonlyMap<string, EnvMeta[]>>(new Map());
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const [loading, setLoading] = useState<ReadonlySet<string>>(new Set());
  const inFlight = useRef(new Set<string>());
  const generation = useRef(0);
  /** Bumped when one project's cached list is dropped, so an answer already on its way for it is ignored. */
  const versions = useRef(new Map<string, number>());
  const known = useRef<ReadonlySet<string>>(new Set());
  known.current = new Set(envs.keys());
  /** Projects whose cached list may be out of date: shown as is, and asked for again only when something shows them. */
  const stale = useRef(new Set<string>());
  const failed = useRef<ReadonlySet<string>>(new Set());
  failed.current = new Set(errors.keys());
  const latest = useRef({ session, onAuthFailure });
  latest.current = { session, onAuthFailure };

  useEffect(() => {
    generation.current++;
    inFlight.current.clear();
    versions.current.clear();
    stale.current.clear();
    queue.current.clear();
    setEnvs(new Map());
    setErrors(new Map());
    setLoading(new Set());
  }, [tenantId]);

  /** Marks `project` as being fetched by the caller; pass the token to `store` so an answer that went stale is dropped. */
  const claim = useCallback((project: string): Token => {
    inFlight.current.add(project);
    setLoading((prev) => new Set(prev).add(project));
    return { generation: generation.current, version: versions.current.get(project) ?? 0 };
  }, []);
  const stopLoading = (project: string) =>
    setLoading((prev) => {
      if (!prev.has(project)) return prev;
      const next = new Set(prev);
      next.delete(project);
      return next;
    });
  const release = useCallback((project: string) => {
    inFlight.current.delete(project);
    stopLoading(project);
  }, []);

  const store = useCallback((project: string, list: EnvMeta[], token?: Token) => {
    if (token && (token.generation !== generation.current || token.version !== (versions.current.get(project) ?? 0))) return;
    inFlight.current.delete(project);
    stale.current.delete(project);
    stopLoading(project);
    // the tree only needs names, levels and flags; the editor keeps its own list with the keys
    const light = list.map(({ envDek: _dek, wrappedEnvDek: _wrapped, ...meta }) => ({ ...meta, wrappedEnvDek: "" }));
    setEnvs((prev) => new Map(prev).set(project, light));
    setErrors((prev) => {
      if (!prev.has(project)) return prev;
      const next = new Map(prev);
      next.delete(project);
      return next;
    });
  }, []);

  const load = useCallback(
    async (project: string) => {
      if (inFlight.current.has(project)) return;
      const mine = generation.current;
      const version = versions.current.get(project) ?? 0;
      const current = () => mine === generation.current && version === (versions.current.get(project) ?? 0);
      inFlight.current.add(project);
      setLoading((prev) => new Set(prev).add(project));
      try {
        const list = await listEnvironments(latest.current.session, project);
        if (current()) store(project, list);
      } catch (err) {
        if (!current()) return;
        if (isUnauthorized(err)) latest.current.onAuthFailure();
        else setErrors((prev) => new Map(prev).set(project, err instanceof Error ? err.message : "Failed to load environments"));
      } finally {
        if (current()) {
          inFlight.current.delete(project);
          stopLoading(project);
        }
      }
    },
    [store],
  );

  // One queue for everything that wants a project's environments, so expanding, filtering and the palette
  // together never run more than PREFETCH_CONCURRENCY requests.
  const queue = useRef<ReturnType<typeof createLoadQueue>>(null!);
  queue.current ??= createLoadQueue(PREFETCH_CONCURRENCY, (project) => loadRef.current(project));
  const loadRef = useRef(load);
  loadRef.current = load;

  /** `force` asks again for projects already known (a refresh); otherwise known and failed ones are left alone. */
  const enqueue = useCallback(
    (projects: readonly string[], force = false) => {
      const wanted: string[] = [];
      for (const p of projects) {
        const skip = !force && ((known.current.has(p) && !stale.current.has(p)) || failed.current.has(p));
        if (!skip && !inFlight.current.has(p)) wanted.push(p);
      }
      queue.current.enqueue(wanted);
    },
    [],
  );
  const ensureLoaded = useCallback((project: string) => enqueue([project]), [enqueue]);
  const prefetch = useCallback((projects: readonly string[]) => enqueue(projects), [enqueue]);

  /**
   * Something changed on the hub. For one project, drop its list. For everything, keep what is shown and ask again
   * for it in the background (so the tree does not flash), and let failed projects be retried.
   */
  const invalidate = useCallback(
    (project?: string) => {
      if (project === undefined) {
        generation.current++;
        inFlight.current.clear();
        queue.current.clear();
        setLoading(new Set());
        setErrors(new Map());
        failed.current = new Set();
        // not refetched here: only what is shown (the sidebar asks for open projects) is worth a request
        stale.current = new Set(known.current);
        return;
      }
      versions.current.set(project, (versions.current.get(project) ?? 0) + 1);
      inFlight.current.delete(project);
      stale.current.delete(project);
      stopLoading(project);
      setEnvs((prev) => {
        const next = new Map(prev);
        next.delete(project);
        return next;
      });
    },
    [],
  );

  return { envs, errors, loading, ensureLoaded, prefetch, store, claim, release, invalidate };
}
