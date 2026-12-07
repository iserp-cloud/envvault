import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { openDb } from "../src/db/index.js";
import { deleteAccessGroup, getAccessGroup, listAccessGroups, saveAccessGroup } from "../src/db/access-groups.js";
import { listAccessOverview } from "../src/db/access-overview.js";
import { deleteTenant, removeTenantMember } from "../src/db/tenants.js";

describe("access groups store", () => {
  const dir = mkdtempSync(join(tmpdir(), "envvault-groups-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  let db: Awaited<ReturnType<typeof openDb>>;
  before(async () => {
    db = await openDb(join(dir, "v.db"));
  });

  it("creates, lists, updates and deletes a group, per workspace", async () => {
    const a = await saveAccessGroup(db, "t1", { name: "backend", permissions: { api: { dev: ["read", "update"] } }, members: ["bob"] });
    await saveAccessGroup(db, "t2", { name: "other", permissions: {}, members: [] });
    assert.deepEqual((await listAccessGroups(db, "t1")).map((g) => g.name), ["backend"]);
    assert.deepEqual((await getAccessGroup(db, "t1", a.id))?.permissions, { api: { dev: ["read", "update"] } });

    await saveAccessGroup(db, "t1", { id: a.id, name: "backend-team", permissions: { api: { prod: ["read"] } }, members: ["bob", "cy"] });
    const after = await getAccessGroup(db, "t1", a.id);
    assert.equal(after?.name, "backend-team");
    assert.deepEqual(after?.members, ["bob", "cy"]);
    assert.equal((await listAccessGroups(db, "t1")).length, 1);

    assert.equal(await getAccessGroup(db, "t2", a.id), null, "another workspace cannot read it");
    assert.equal(await deleteAccessGroup(db, "t2", a.id), false);
    assert.equal(await deleteAccessGroup(db, "t1", a.id), true);
    assert.deepEqual(await listAccessGroups(db, "t1"), []);
  });

  it("drops a removed member from every group, and a deleted workspace takes its groups with it", async () => {
    const a = await saveAccessGroup(db, "t4", { name: "a", permissions: {}, members: ["bob", "cy"] });
    await saveAccessGroup(db, "t5", { name: "elsewhere", permissions: {}, members: ["bob"] });
    await removeTenantMember(db, "t4", "bob");
    assert.deepEqual((await getAccessGroup(db, "t4", a.id))?.members, ["cy"]);
    assert.deepEqual((await listAccessGroups(db, "t5"))[0]?.members, ["bob"], "another workspace keeps them");
    await deleteTenant(db, "t4");
    assert.deepEqual(await listAccessGroups(db, "t4"), []);
  });

  it("survives a damaged row without throwing", async () => {
    const g = await saveAccessGroup(db, "t3", { name: "x", permissions: {}, members: [] });
    await db.updateTable("access_groups").set({ permissions: "{nope", members: "7" }).where("id", "=", g.id).execute();
    const read = await getAccessGroup(db, "t3", g.id);
    assert.deepEqual([read?.permissions, read?.members], [{}, []]);
  });
});

describe("access overview", () => {
  const dir = mkdtempSync(join(tmpdir(), "envvault-overview-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  it("lists only environments the caller holds and may share or rotate, with each person's access", async () => {
    const db = await openDb(join(dir, "v.db"));
    const key = (p: string, e: string, u: string) => ({ tenant_id: "t", project_name: p, env_name: e, username: u, wrapped_env_dek: "w" });
    const acl = (p: string, e: string, u: string, level: "read" | "write" | "manage", caps = "") => ({ tenant_id: "t", project_name: p, env_name: e, username: u, level, caps });
    const env = (p: string, e: string) => ({ tenant_id: "t", project_name: p, name: e, updated_at: "x", payload: "{}", rotate_pending: 0, version: 1, updated_by: "u", note: "", key_version: 1 });
    for (const [p, e] of [["api", "dev"], ["api", "prod"], ["web", "dev"]] as const) await db.insertInto("environments").values(env(p, e) as never).execute();
    // alice manages api/dev, can only share web/dev, only reads api/prod, and holds no key for a fourth
    await db.insertInto("environment_keys").values([key("api", "dev", "alice"), key("api", "prod", "alice"), key("web", "dev", "alice")] as never).execute();
    await db.insertInto("environment_acl").values([
      acl("api", "dev", "alice", "manage"), acl("api", "dev", "bob", "read"),
      acl("api", "prod", "alice", "read"),
      acl("web", "dev", "alice", "write", "share"),
    ] as never).execute();
    const rows = await listAccessOverview(db, "t", "alice");
    assert.deepEqual(rows.map((r) => `${r.project}/${r.name}`), ["api/dev", "web/dev"]);
    assert.deepEqual(rows[0]!.acl.map((a) => a.username), ["alice", "bob"]);
    assert.equal(rows[1]!.callerLevel, "write");
  });
});
