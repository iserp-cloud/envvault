import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createLoadQueue } from "../dashboard/src/lib/load-queue";

/** A runner whose calls finish only when the test says so. */
function controlled() {
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  const run = (key: string) =>
    new Promise<void>((resolve) => {
      started.push(key);
      finish.set(key, resolve);
    });
  const done = async (key: string) => {
    finish.get(key)!();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { started, run, done };
}

describe("createLoadQueue", () => {
  it("never runs more than the limit at once and starts the next when one finishes", async () => {
    const c = controlled();
    const q = createLoadQueue(2, c.run);
    q.enqueue(["a", "b", "c", "d"]);
    assert.deepEqual(c.started, ["a", "b"]);
    await c.done("a");
    assert.deepEqual(c.started, ["a", "b", "c"]);
    await c.done("b");
    await c.done("c");
    assert.deepEqual(c.started, ["a", "b", "c", "d"]);
  });

  it("ignores a key that is already queued or running", () => {
    const c = controlled();
    const q = createLoadQueue(1, c.run);
    q.enqueue(["a", "b"]);
    q.enqueue(["a", "b", "b"]);
    assert.deepEqual(c.started, ["a"]);
    assert.equal(q.pending(), 1);
  });

  it("clear drops what is waiting but lets a running one finish", async () => {
    const c = controlled();
    const q = createLoadQueue(1, c.run);
    q.enqueue(["a", "b", "c"]);
    q.clear();
    assert.equal(q.pending(), 0);
    await c.done("a");
    assert.deepEqual(c.started, ["a"]);
  });

  it("a key can be queued again once it has finished", async () => {
    const c = controlled();
    const q = createLoadQueue(1, c.run);
    q.enqueue(["a"]);
    await c.done("a");
    q.enqueue(["a"]);
    assert.deepEqual(c.started, ["a", "a"]);
  });

  it("a runner that throws still frees its slot", async () => {
    const started: string[] = [];
    const q = createLoadQueue(1, async (k) => {
      started.push(k);
      if (k === "a") throw new Error("boom");
    });
    q.enqueue(["a", "b"]);
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(started, ["a", "b"]);
  });
});
