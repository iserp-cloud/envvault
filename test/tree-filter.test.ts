import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { filterTree } from "../dashboard/src/lib/tree-filter";

const projects = [{ name: "backend-cli" }, { name: "module-accounting" }, { name: "shop" }, { name: "a.b" }];
const envs = new Map<string, { name: string }[]>([
  ["backend-cli", [{ name: "admin" }, { name: "dev" }]],
  ["module-accounting", [{ name: "admin" }, { name: "prod" }]],
]);

const names = (rows: ReturnType<typeof filterTree>) => rows.map((r) => r.project.name);

describe("filterTree", () => {
  it("a blank query returns every project, null envs for unloaded ones, nothing forced open", () => {
    const rows = filterTree(projects, envs, "   ");
    assert.deepEqual(names(rows), ["backend-cli", "module-accounting", "shop", "a.b"]);
    assert.equal(rows[2]!.envs, null);
    assert.deepEqual(rows[0]!.envs!.map((e) => e.name), ["admin", "dev"]);
    assert.ok(rows.every((r) => !r.forcedOpen));
  });

  it("a project-name match keeps all its environments and does not force open", () => {
    const [row] = filterTree(projects, envs, "backend");
    assert.deepEqual(row!.envs!.map((e) => e.name), ["admin", "dev"]);
    assert.equal(row!.forcedOpen, false);
  });

  it("an environment-only match shows just the matching environments and forces the project open", () => {
    const rows = filterTree(projects, envs, "prod");
    assert.deepEqual(names(rows), ["module-accounting"]);
    assert.deepEqual(rows[0]!.envs!.map((e) => e.name), ["prod"]);
    assert.equal(rows[0]!.forcedOpen, true);
  });

  it("a match in several projects keeps every one, in the original order", () => {
    const rows = filterTree(projects, envs, "admin");
    assert.deepEqual(names(rows), ["backend-cli", "module-accounting"]);
  });

  it("no match is excluded; matching is case-insensitive", () => {
    assert.deepEqual(filterTree(projects, envs, "zzz"), []);
    assert.deepEqual(names(filterTree(projects, envs, "SHOP")), ["shop"]);
  });

  it("regex characters match literally and never throw", () => {
    assert.deepEqual(names(filterTree(projects, envs, "a.b")), ["a.b"]);
    assert.doesNotThrow(() => filterTree(projects, envs, "("));
    assert.doesNotThrow(() => filterTree(projects, envs, "["));
    assert.deepEqual(filterTree(projects, envs, "("), []);
  });

  it("an unloaded project matches only by its own name", () => {
    assert.deepEqual(names(filterTree(projects, envs, "dev")), ["backend-cli"]);
    assert.deepEqual(names(filterTree(projects, envs, "sho")), ["shop"]);
  });
});
