/**
 * Runs `run(key)` for queued keys, at most `limit` at a time. A key already waiting or running is not queued
 * twice; one that failed or finished can be queued again.
 */
export function createLoadQueue(limit: number, run: (key: string) => Promise<void>) {
  let waiting: string[] = [];
  const running = new Set<string>();

  function pump() {
    while (running.size < limit && waiting.length > 0) {
      const key = waiting.shift()!;
      running.add(key);
      void run(key)
        .catch(() => {})
        .finally(() => {
          running.delete(key);
          pump();
        });
    }
  }

  return {
    enqueue(keys: readonly string[]) {
      for (const key of keys) if (!running.has(key) && !waiting.includes(key)) waiting.push(key);
      pump();
    },
    /** Forget what is still waiting; what is running finishes. */
    clear() {
      waiting = [];
    },
    pending: () => waiting.length,
  };
}
