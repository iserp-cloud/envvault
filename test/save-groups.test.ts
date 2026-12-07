import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { commitSave } from "../dashboard/src/lib/save-groups";

describe("commitSave", () => {
  it("stores every group change before touching anyone's access", async () => {
    const log: string[] = [];
    const result = await commitSave([async () => log.push("one"), async () => log.push("two")], async () => {
      log.push("apply");
      return "done";
    });
    assert.deepEqual(log, ["one", "two", "apply"]);
    assert.equal(result, "done");
  });

  it("changes no access when a group is rejected", async () => {
    let applied = false;
    const rejected = commitSave([async () => { throw new Error("name taken"); }], async () => { applied = true; });
    await assert.rejects(rejected, /name taken/);
    assert.equal(applied, false);
  });
});
