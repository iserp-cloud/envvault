import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { RPCHandler } from "@orpc/server/fetch";
import {
  createAccountMaterial,
  envAad,
  generateDek,
  generateIdentityKeyPair,
  sealEnv,
  wrapSecretForPublicKey,
} from "@envvault/shared";
import type { Kysely } from "kysely";
import { pepperPolicy } from "../src/auth-proof.js";
import { openDb } from "../src/db/index.js";
import type { Database } from "../src/db/schema.js";
import { appRouter } from "../src/rpc/router.js";


/** Share an environment the way a client does: with the key generation it just loaded. */
async function grantAccess(api: any, input: any) {
  const rows = await api.environments.list({ tenantId: input.tenantId, project: input.project }).catch(() => []);
  const keyVersion = rows.find((e: any) => e.name === input.name)?.keyVersion ?? 1;
  return api.environments.grantAccess({ keyVersion, ...input });
}

type Api = any;
const PASSWORD = "correct horse battery staple";
const SETUP = "access-setup-token";
let dir: string;
let db: Kysely<Database>;
const handler = new RPCHandler(appRouter);

function client(token?: string, ip = "10.0.0.1"): Api {
  return createORPCClient(
    new RPCLink({
      url: "http://hub.test/rpc",
      headers: () => (token ? { authorization: `Bearer ${token}` } : {}),
      fetch: async (request: Request) => {
        const { response } = await handler.handle(request, {
          prefix: "/rpc",
          context: { headers: request.headers, db, remoteAddress: ip },
        });
        return response ?? new Response("nf", { status: 404 });
      },
    }),
  );
}

type User = { username: string; token: string; privateKey: string; publicKey: string; api: Api };

async function signup(username: string, inviteToken?: string): Promise<User> {
  const m = await createAccountMaterial(username, PASSWORD);
  const r = await client().signup({
    username, authKey: m.authKey, kdf: m.kdf, publicKey: m.publicKey,
    wrappedPrivateKey: m.wrappedPrivateKey,
    recovery: { authKey: m.recovery.recoveryAuthKey, wrappedPrivateKey: m.recovery.recoveryWrappedPrivateKey },
    inviteToken,
  });
  return { username, token: r.token, privateKey: m.privateKey, publicKey: m.publicKey, api: client(r.token) };
}

async function makeProject(u: User, tenantId: string, name: string) {
  const dek = generateDek();
  const recipients = await u.api.tenants.keyRecipients({ tenantId });
  await u.api.projects.create({
    tenantId, name,
    payload: await sealEnv({ K: "v" }, dek, envAad(tenantId, name, "default")),
    keyWraps: await Promise.all(recipients.map(async (r: any) => ({
      username: r.username, wrappedEnvDek: await wrapSecretForPublicKey(dek, r.publicKey),
    }))),
  });
  return dek;
}

async function grant(by: User, tenantId: string, project: string, to: string, level: "read" | "write" | "manage", dek: string) {
  const { publicKey } = await by.api.users.resolve({ username: to });
  await grantAccess(by.api, {
    tenantId, project, name: "default", username: to, level,
    wrappedEnvDek: await wrapSecretForPublicKey(dek, publicKey),
  });
}

describe("access procedures", () => {
  let owner: User;
  let member: User;
  let outsider: User;
  let orgId: string;
  let dek: string;

  before(async () => {
    for (const k of ["ENVVAULT_SIGNUP", "ENVVAULT_ALLOW_SIGNUP", "ENVVAULT_PEPPER", "ENVVAULT_ALLOW_NO_PEPPER"]) delete process.env[k];
    process.env.ENVVAULT_SETUP_TOKEN = SETUP;
    dir = mkdtempSync(join(tmpdir(), "envvault-access-rpc-"));
    db = await openDb(join(dir, "vault.db"));
    owner = await signup("alice", SETUP);
    orgId = (await owner.api.tenants.create({ name: "acme" })).id;
    const invites = await Promise.all(["bob", "eve"].map((n) => owner.api.admin.invites.create({ expiresInHours: 1, ...(n === "bob" ? { tenantId: orgId } : {}), note: n })));
    member = await signup("bob", invites[0].token);
    outsider = await signup("eve", invites[1].token);
    await member.api.tenants.acceptInvite({ tenantId: orgId });
    dek = await makeProject(owner, orgId, "api");
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  const bobsRow = async () => (await owner.api.access.overview({ tenantId: orgId }))[0].acl.find((a: any) => a.username === "bob");
  const share = async (level: "read" | "write", viaGroup?: boolean) =>
    grantAccess(owner.api, { tenantId: orgId, project: "api", name: "default", username: "bob", level, viaGroup, wrappedEnvDek: await wrapSecretForPublicKey(dek, member.publicKey) });

  it("a plain member can read groups but not change them", async () => {
    const g = await owner.api.groups.save({ tenantId: orgId, name: "backend", permissions: {}, members: ["bob"] });
    assert.equal((await member.api.groups.list({ tenantId: orgId })).length, 1, "their own group");
    await assert.rejects(member.api.groups.save({ tenantId: orgId, name: "mine", permissions: {}, members: [] }), /owner or admin/);
    await assert.rejects(member.api.groups.delete({ tenantId: orgId, id: g.id }), /owner or admin/);
  });

  it("someone outside the workspace sees nothing and can't be added", async () => {
    await assert.rejects(outsider.api.groups.list({ tenantId: orgId }), /Not a member/);
    await assert.rejects(outsider.api.access.overview({ tenantId: orgId }), /Not a member/);
    await assert.rejects(owner.api.groups.save({ tenantId: orgId, name: "x", permissions: {}, members: ["eve"] }), /not a member/);
  });

  it("access given by a group is marked as such", async () => {
    await share("read", true);
    assert.deepEqual((await bobsRow()).direct, null);
  });

  it("access given directly is all direct", async () => {
    await share("read");
    assert.deepEqual((await bobsRow()).direct, { level: "read", caps: [] });
  });

  it("a group raising a direct grant remembers what was direct, however often it changes", async () => {
    await share("write", true);
    assert.deepEqual((await bobsRow()).direct, { level: "read", caps: [] });
    await share("read", true);
    await share("write", true);
    const row = await bobsRow();
    assert.equal(row.level, "write");
    assert.deepEqual(row.direct, { level: "read", caps: [] });
  });

  it("a member sees only the groups they are in; the owner sees all", async () => {
    await owner.api.groups.save({ tenantId: orgId, name: "payments", permissions: { api: { default: ["read"] } }, members: [] });
    assert.deepEqual((await member.api.groups.list({ tenantId: orgId })).map((g: any) => g.name), ["backend"]);
    assert.deepEqual((await owner.api.groups.list({ tenantId: orgId })).map((g: any) => g.name).sort(), ["backend", "payments"]);
  });

  it("a service token can't list groups or people, or look up keys", async () => {
    const keys = await generateIdentityKeyPair();
    const token = client((await owner.api.serviceAccounts.create({ tenantId: orgId, name: "ci", publicKey: keys.publicKey })).token);
    for (const [what, call] of [
      ["groups", () => token.groups.list({ tenantId: orgId })],
      ["members", () => token.tenants.members({ tenantId: orgId })],
      ["admin keys", () => token.tenants.keyRecipients({ tenantId: orgId })],
      ["user lookup", () => token.users.resolve({ username: "alice" })],
    ] as const) {
      await assert.rejects(call(), /Not available to service accounts/, what);
    }
    // what a token is for still works
    assert.equal((await token.me()).kind, "service");
    assert.deepEqual(await token.projects.list({ tenantId: orgId }), []);
  });

  describe("the kubernetes permission", () => {
    let kubeDek: string;
    let cluster: { username: string; publicKey: string };
    const at = () => ({ tenantId: orgId, project: "kube", name: "default" });
    const link = (secretName: string, direction = "pull") => ({ ...at(), cluster: cluster.username, namespace: "apps", secretName, direction });
    const give = async (by: User, to: { username: string; publicKey: string }, level: string, extra: object = {}) =>
      grantAccess(by.api, { ...at(), username: to.username, level, wrappedEnvDek: await wrapSecretForPublicKey(kubeDek, to.publicKey), ...extra });
    const bobHolds = async () => {
      const row = (await owner.api.environments.listAccess(at())).find((a: any) => a.username === "bob");
      return { level: row.level, caps: row.caps };
    };

    before(async () => {
      kubeDek = await makeProject(owner, orgId, "kube");
      const keys = await generateIdentityKeyPair();
      const made = await owner.api.serviceAccounts.create({ tenantId: orgId, name: "k8s-main", publicKey: keys.publicKey });
      cluster = { username: made.username, publicKey: keys.publicKey };
    });

    it("share alone no longer links an environment or lists clusters", async () => {
      await give(owner, member, "write", { caps: ["share"], capsComplete: true });
      await give(owner, cluster, "read");
      await assert.rejects(member.api.k8s.links.create(link("a")), /"kubernetes" permission/);
      await assert.rejects(member.api.k8s.clusters.list({ tenantId: orgId }), /Kubernetes/);
    });

    it("kubernetes lists clusters, gives a cluster token the key, links and unlinks", async () => {
      await give(owner, member, "read", { caps: ["kubernetes"], capsComplete: true });
      assert.equal((await member.api.k8s.clusters.list({ tenantId: orgId })).length, 1);
      await give(member, cluster, "read");
      const made = await member.api.k8s.links.create(link("a"));
      assert.equal((await member.api.k8s.links.delete({ tenantId: orgId, id: made.id })).revoked, true);
    });

    it("kubernetes does not let you give people access, or give a cluster more than you hold", async () => {
      await assert.rejects(give(member, owner, "read"), /owner|share/);
      await assert.rejects(give(member, member, "read"), /"share" permission/);
      const ci = await generateIdentityKeyPair();
      const token = await owner.api.serviceAccounts.create({ tenantId: orgId, name: "ci-kube", publicKey: ci.publicKey });
      await assert.rejects(give(member, { username: token.username, publicKey: ci.publicKey }, "read"), /"share" permission/);
      await assert.rejects(give(member, cluster, "write"), /more access than you have/);
      await assert.rejects(give(member, cluster, "read", { caps: ["kubernetes"] }), /"share" permission/);
    });

    it("a Secret → Vault link needs write as well", async () => {
      await give(owner, cluster, "write");
      await assert.rejects(member.api.k8s.links.create(link("b", "push")), /Requires write access/);
    });

    it("a client that doesn't know the permission leaves it as it was", async () => {
      await give(owner, member, "write", { caps: ["share"] });
      assert.deepEqual(await bobHolds(), { level: "write", caps: ["share", "kubernetes"] });
      await give(owner, member, "write", { caps: ["share"], capsComplete: true });
      assert.deepEqual(await bobHolds(), { level: "write", caps: ["share"] });
      await give(owner, member, "read");
      assert.deepEqual(await bobHolds(), { level: "read", caps: [] }, "nothing to keep");
    });

    it("an older client ticking everything it knows still makes a manager", async () => {
      await give(owner, member, "write", { caps: ["delete", "share", "rotate"] });
      assert.equal((await bobHolds()).level, "manage");
      await give(owner, member, "write", { caps: ["delete", "share", "rotate"], capsComplete: true });
      assert.deepEqual(await bobHolds(), { level: "write", caps: ["delete", "share", "rotate"] });
      await give(owner, member, "read", { capsComplete: true });
    });
  });

  it("removing a member takes their access and their group memberships", async () => {
    await owner.api.tenants.removeMember({ tenantId: orgId, username: "bob" });
    assert.equal(await bobsRow(), undefined);
    assert.ok((await owner.api.groups.list({ tenantId: orgId })).every((g: any) => g.members.length === 0));
  });
});
