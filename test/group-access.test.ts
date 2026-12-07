import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { editProject, groupChanges, hiddenEnvironments, planAccess, summarizePlan, unseenChanges, wantedFor, type Grant, type Group, type OverviewEnv } from "../dashboard/src/lib/group-access";

const env = (project: string, name: string, acl: OverviewEnv["acl"] = [], callerLevel: OverviewEnv["callerLevel"] = "manage"): OverviewEnv => ({
  project, name, keyVersion: 1, rotatePending: false, callerLevel, callerCaps: callerLevel === "manage" ? ["delete", "share", "rotate"] : [], acl,
});
const group = (id: string, members: string[], permissions: Group["permissions"]): Group => ({ id, name: id, members, permissions });
const ENVS = [env("api", "dev"), env("api", "prod"), env("web", "dev")];
const key = (p: string, e: string) => `${p}\0${e}`;
const READ: Grant = { level: "read", caps: [] };
const WRITE: Grant = { level: "write", caps: [] };
const change = (was: Grant | null, now: Grant | null) => ({ was, now });

describe("wantedFor", () => {
  it("is the most generous grant across a person's groups", () => {
    const groups = [group("a", ["bob"], { api: { dev: ["read"] } }), group("b", ["bob"], { api: { dev: ["read", "update"], prod: ["read"] } }), group("c", ["cy"], { web: { dev: ["read"] } })];
    const w = wantedFor("bob", groups, ENVS);
    assert.deepEqual(w.get(key("api", "dev")), { level: "write", caps: [] });
    assert.deepEqual(w.get(key("api", "prod")), { level: "read", caps: [] });
    assert.equal(w.get(key("web", "dev")), null);
  });
});

describe("groupChanges", () => {
  it("only stages what differs, for the people the change touches", () => {
    const before = [group("a", ["bob"], { api: { dev: ["read"] } })];
    const after = [group("a", ["bob", "cy"], { api: { dev: ["read"], prod: ["read", "update"] } })];
    const c = groupChanges(before, after, ENVS);
    assert.deepEqual([...c.keys()].sort(), ["bob", "cy"]);
    assert.deepEqual([...c.get("bob")!], [[key("api", "prod"), { was: null, now: { level: "write", caps: [] } }]]);
    assert.deepEqual([...c.get("cy")!.keys()].sort(), [key("api", "dev"), key("api", "prod")]);
  });

  it("removing someone from a group stages removal of what only it gave", () => {
    const before = [group("a", ["bob"], { api: { dev: ["read"] } }), group("b", ["bob"], { web: { dev: ["read"] } })];
    const after = [group("a", [], { api: { dev: ["read"] } }), group("b", ["bob"], { web: { dev: ["read"] } })];
    assert.deepEqual([...groupChanges(before, after, ENVS).get("bob")!], [[key("api", "dev"), { was: { level: "read", caps: [] }, now: null }]]);
  });

  it("nothing changes, nothing staged", () => {
    const g = [group("a", ["bob"], { api: { dev: ["read"] } })];
    assert.equal(groupChanges(g, g, ENVS).size, 0);
  });
});

type Held = { level: Grant["level"]; caps: Grant["caps"]; direct?: Grant | null };
const manage: Grant = { level: "manage", caps: ["delete", "share", "rotate"] };
/** A row on api/prod: `direct` left out means all of it was granted directly. */
const row = (h: Held) => ({ username: "bob", level: h.level, caps: h.caps, direct: h.direct === undefined ? { level: h.level, caps: h.caps } : h.direct });
const opsFor = (envs: OverviewEnv[], groups: Group[], owner = "owner") =>
  [...planAccess(groups, envs, owner).plan.values()].flat().map((o) => [o.kind, o.name, o.grant?.level]);

describe("planAccess", () => {
  const reads = [group("a", ["bob"], { api: { prod: ["read"] } })];
  const writes = [group("a", ["bob"], { api: { prod: ["read", "update"] } })];
  const prod = (held?: Held) => [env("api", "prod", held ? [row(held)] : [])];

  it("gives what a group says and nobody holds yet", () => {
    assert.deepEqual(opsFor(prod(), reads), [["grant", "prod", "read"]]);
  });
  it("does nothing when access already matches", () => {
    assert.deepEqual(opsFor(prod({ ...READ, direct: null }), reads), []);
  });
  it("takes away what only a group gave, once no group gives it", () => {
    assert.deepEqual(opsFor(prod({ ...READ, direct: null }), []), [["remove", "prod", undefined]]);
  });
  it("never lowers or removes what was granted directly, even when it matches a group", () => {
    assert.deepEqual(opsFor(prod(manage), reads), []);
    assert.deepEqual(opsFor(prod(READ), []), []);
  });
  it("goes back to the direct grant when a group that raised it is gone", () => {
    assert.deepEqual(opsFor(prod({ ...WRITE, direct: READ }), writes), []);
    assert.deepEqual(opsFor(prod({ ...WRITE, direct: READ }), []), [["change", "prod", "read"]]);
  });
  it("leaves the owner alone", () => {
    assert.deepEqual(opsFor(prod(), reads, "bob"), []);
  });
  it("orders a person's removals after their grants, and summarises", () => {
    const envs = [env("api", "dev", [row({ ...READ, direct: null })]), env("api", "prod")];
    const ops = [...planAccess(reads, envs, "owner").plan.values()].flat();
    assert.deepEqual(ops.map((o) => o.kind), ["grant", "remove"]);
    assert.equal(summarizePlan(ops), "1 grant, 1 removal");
  });
  it("reports what the caller may not do instead of leaving it out", () => {
    const noRotate = { ...env("api", "prod", [row({ ...READ, direct: null })]), callerLevel: "write" as const, callerCaps: ["share" as const] };
    assert.deepEqual(planAccess([], [noRotate], "owner").skipped, [{ person: "bob", project: "api", name: "prod", what: "remove access" }]);
    const noShare = { ...env("api", "prod"), callerLevel: "read" as const, callerCaps: ["rotate" as const] };
    assert.deepEqual(planAccess(reads, [noShare], "owner").skipped, [{ person: "bob", project: "api", name: "prod", what: "give access" }]);
  });
});

describe("editProject", () => {
  it("keeps permissions on environments the editor cannot see", () => {
    const value: Group["permissions"] = { api: { dev: ["read"], prod: ["read", "update"] } };
    assert.deepEqual(editProject(value, "api", ["dev"], () => ["read", "update"]), { api: { dev: ["read", "update"], prod: ["read", "update"] } });
    assert.deepEqual(editProject(value, "api", ["dev"], () => []), { api: { prod: ["read", "update"] } });
    assert.deepEqual(editProject({ api: { dev: ["read"] } }, "api", ["dev"], () => []), {});
  });
});

describe("hiddenEnvironments", () => {
  it("counts what the groups give that the viewer cannot see", () => {
    const groups = [group("a", ["bob"], { api: { dev: ["read"], secret: ["read"] } }), group("b", ["bob"], { api: { secret: ["read"] } })];
    assert.equal(hiddenEnvironments(groups, ENVS), 1);
  });
});

describe("unseenChanges", () => {
  it("names changes on environments the caller cannot see", () => {
    const before = [group("a", ["bob"], { api: { secret: ["read"] } })];
    assert.deepEqual(unseenChanges(before, [], ENVS), [{ person: "bob", project: "api", name: "secret", what: "remove access" }]);
  });
});
