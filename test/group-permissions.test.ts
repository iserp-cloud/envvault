import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { grantFor, mergeGrants, sanitizePermissions, setPermission } from "@envvault/shared";

describe("grantFor", () => {
  it("maps the checkboxes onto the vault's level and caps; update brings read with it", () => {
    assert.equal(grantFor([]), null);
    assert.deepEqual(grantFor(["read"]), { level: "read", caps: [] });
    assert.deepEqual(grantFor(["update"]), { level: "write", caps: [] });
    assert.deepEqual(grantFor(["read", "update"]), { level: "write", caps: [] });
    assert.deepEqual(grantFor(["delete"]), { level: "read", caps: ["delete"] });
    assert.deepEqual(grantFor(["update", "delete"]), { level: "write", caps: ["delete"] });
  });
});

describe("mergeGrants", () => {
  it("takes the highest level and every cap across groups", () => {
    assert.equal(mergeGrants([]), null);
    assert.deepEqual(mergeGrants([{ level: "read", caps: [] }, { level: "write", caps: ["delete"] }]), { level: "write", caps: ["delete"] });
    assert.deepEqual(mergeGrants([{ level: "read", caps: ["delete"] }, { level: "read", caps: [] }]), { level: "read", caps: ["delete"] });
  });
});

describe("setPermission", () => {
  it("update implies read, and removing read removes update and delete", () => {
    assert.deepEqual(setPermission([], "update", true), ["read", "update"]);
    assert.deepEqual(setPermission(["read", "update"], "read", false), []);
    assert.deepEqual(setPermission(["read", "update", "delete"], "update", false), ["read", "delete"]);
    assert.deepEqual(setPermission([], "delete", true), ["read", "delete"]);
  });
});

describe("sanitizePermissions", () => {
  it("drops unknown permissions and empty environments, and keeps the order", () => {
    assert.deepEqual(
      sanitizePermissions({ api: { dev: ["delete", "read", "bogus", "read"], prod: [] }, web: {}, 3: "x" } as never),
      { api: { dev: ["read", "delete"] } },
    );
    assert.deepEqual(sanitizePermissions(null as never), {});
  });
});
