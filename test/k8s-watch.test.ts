import assert from "node:assert/strict";
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { RPCHandler } from "@orpc/server/node";
import {
  createAccountMaterial,
  envAad,
  generateDek,
  sealEnv,
  wrapSecretForPublicKey,
  type SealedBox,
} from "@envvault/shared";
import type { Kysely } from "kysely";
import { openDb } from "../src/db/index.js";
import type { Database } from "../src/db/schema.js";
import { diffWatched, handleK8sWatch, type WatchedEnv } from "../src/k8s/watch.js";
import { appRouter } from "../src/rpc/router.js";

const PASSWORD = "correct horse battery staple";
const SECRET_VALUE = "super-secret-push-value";

type Account = {
  username: string;
  token: string;
  privateKey: string;
  publicKey: string;
  tenantId: string;
  api: Hub;
};

let dir = "";
let db: Kysely<Database>;
let base = "";
let closeServer: () => Promise<void> = async () => {};
let previousDatabase: string | undefined;
let previousSignup: string | undefined;
let previousSetup: string | undefined;

const handler = new RPCHandler(appRouter);

function client(token?: string) {
  return createORPCClient(
    new RPCLink({
      url: `${base}/rpc`,
      headers: () => (token ? { authorization: `Bearer ${token}` } : {}),
    }),
  );
}

type Hub = ReturnType<typeof client>;

async function signup(username: string, inviteToken?: string): Promise<Account> {
  const material = await createAccountMaterial(username, PASSWORD);
  const created = await client().signup({
    username,
    authKey: material.authKey,
    kdf: material.kdf,
    publicKey: material.publicKey,
    wrappedPrivateKey: material.wrappedPrivateKey,
    recovery: {
      authKey: material.recovery.recoveryAuthKey,
      wrappedPrivateKey: material.recovery.recoveryWrappedPrivateKey,
    },
    inviteToken,
  });
  return {
    username,
    token: created.token,
    privateKey: material.privateKey,
    publicKey: material.publicKey,
    tenantId: created.personalTenantId,
    api: client(created.token),
  };
}

type WatchConn = {
  status: number;
  close: () => void;
  text: () => string;
  until: (part: string, timeoutMs: number) => Promise<void>;
};

function openWatch(token?: string): Promise<WatchConn> {
  const url = new URL("/k8s/watch", base);
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { accept: "text/event-stream" };
    if (token) headers.authorization = `Bearer ${token}`;
    const req = httpRequest(url, { headers }, (res) => {
      let buf = "";
      const pending: Array<{ part: string; finish: () => void }> = [];
      const check = () => {
        for (let index = pending.length - 1; index >= 0; index -= 1) {
          const item = pending[index];
          if (item && buf.includes(item.part)) {
            pending.splice(index, 1);
            item.finish();
          }
        }
      };
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        buf += chunk;
        check();
      });
      resolve({
        status: res.statusCode ?? 0,
        close: () => {
          req.destroy();
          res.destroy();
        },
        text: () => buf,
        until: (part, timeoutMs) =>
          new Promise((finish, fail) => {
            if (buf.includes(part)) {
              finish();
              return;
            }
            const timer = setTimeout(() => {
              fail(new Error(`timed out waiting for ${JSON.stringify(part)} in ${JSON.stringify(buf.slice(0, 240))}`));
            }, timeoutMs);
            pending.push({
              part,
              finish: () => {
                clearTimeout(timer);
                finish();
              },
            });
          }),
      });
    });
    req.on("error", reject);
    req.end();
  });
}

describe("hub push channel", () => {
  before(async () => {
    previousDatabase = process.env.DATABASE_URL;
    previousSignup = process.env.ENVVAULT_SIGNUP;
    previousSetup = process.env.ENVVAULT_SETUP_TOKEN;
    delete process.env.DATABASE_URL;
    process.env.ENVVAULT_SIGNUP = "open";
    process.env.ENVVAULT_SETUP_TOKEN = "test-setup-token";
    dir = mkdtempSync(join(tmpdir(), "envvault-watch-"));
    db = await openDb(join(dir, "vault.db"));
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/k8s/watch") {
        void handleK8sWatch(req, res, db);
        return;
      }
      void handler.handle(req, res, {
        prefix: "/rpc",
        context: { headers: req.headers, db, remoteAddress: req.socket.remoteAddress },
      }).then(({ matched }) => {
        if (!matched && !res.headersSent) {
          res.writeHead(404);
          res.end();
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    base = `http://127.0.0.1:${address.port}`;
    closeServer = () =>
      new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  after(async () => {
    await closeServer();
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (previousDatabase === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabase;
    if (previousSignup === undefined) delete process.env.ENVVAULT_SIGNUP;
    else process.env.ENVVAULT_SIGNUP = previousSignup;
    if (previousSetup === undefined) delete process.env.ENVVAULT_SETUP_TOKEN;
    else process.env.ENVVAULT_SETUP_TOKEN = previousSetup;
  });

  it("emits only a version that changed after the baseline", () => {
    const baseline: WatchedEnv[] = [
      { tenantId: "t", project: "app", environment: "production", updatedAt: "2026-01-01T00:00:00.000Z" },
    ];
    const first = diffWatched(new Map(), baseline);
    assert.deepEqual(first.events, []);
    const same = diffWatched(first.cursor, baseline);
    assert.deepEqual(same.events, []);
    const changed = diffWatched(same.cursor, [
      { tenantId: "t", project: "app", environment: "production", updatedAt: "2026-02-02T00:00:00.000Z" },
    ]);
    assert.equal(changed.events.length, 1);
    assert.equal(changed.events[0]?.removed, false);
    assert.equal(changed.events[0]?.updatedAt, "2026-02-02T00:00:00.000Z");
    const gone = diffWatched(changed.cursor, []);
    assert.equal(gone.events.length, 1);
    assert.equal(gone.events[0]?.removed, true);
    assert.equal(gone.events[0]?.environment, "production");
  });

  it("pushes a save to a reader of that environment and to nobody else", async () => {
    const denied = await openWatch();
    assert.equal(denied.status, 401);
    denied.close();

    const owner = await signup("alice", "test-setup-token");
    const stranger = await signup("bob");
    const dek = generateDek();
    const recipients = await owner.api.tenants.keyRecipients({ tenantId: owner.tenantId });
    const keyWraps = await Promise.all(
      recipients.map(async (recipient) => ({
        username: recipient.username,
        wrappedEnvDek: await wrapSecretForPublicKey(dek, recipient.publicKey),
      })),
    );
    const payload: SealedBox = await sealEnv(
      { API_TOKEN: SECRET_VALUE },
      dek,
      envAad(owner.tenantId, "app", "default"),
    );
    await owner.api.projects.create({ tenantId: owner.tenantId, name: "app", payload, keyWraps });

    const ownerWatch = await openWatch(owner.token);
    const strangerWatch = await openWatch(stranger.token);
    try {
      assert.equal(ownerWatch.status, 200);
      assert.equal(strangerWatch.status, 200);
      await ownerWatch.until(": ready", 5_000);
      await strangerWatch.until(": ready", 5_000);

      const listed = await owner.api.environments.list({ tenantId: owner.tenantId, project: "app" });
      const current = listed.find((row) => row.name === "default");
      assert.ok(current);
      const next: SealedBox = await sealEnv(
        { API_TOKEN: SECRET_VALUE },
        dek,
        envAad(owner.tenantId, "app", "default"),
      );
      await owner.api.environments.saveEnv({
        tenantId: owner.tenantId,
        project: "app",
        name: "default",
        payload: next,
        baseUpdatedAt: current.updatedAt,
      });

      await ownerWatch.until("event: env", 5_000);
      const dataLine = ownerWatch
        .text()
        .split("\n")
        .find((line) => line.startsWith("data: "));
      assert.ok(dataLine);
      const event = JSON.parse(dataLine.slice("data: ".length)) as {
        tenantId: string;
        project: string;
        environment: string;
        updatedAt: string;
        removed: boolean;
      };
      assert.equal(event.tenantId, owner.tenantId);
      assert.equal(event.project, "app");
      assert.equal(event.environment, "default");
      assert.equal(event.removed, false);
      assert.notEqual(event.updatedAt, current.updatedAt);
      assert.equal(ownerWatch.text().includes(SECRET_VALUE), false);
      assert.equal(ownerWatch.text().includes(payload.ct), false);

      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(strangerWatch.text().includes("event: env"), false);
      assert.equal(strangerWatch.text().includes(SECRET_VALUE), false);
    } finally {
      ownerWatch.close();
      strangerWatch.close();
    }
  });
});
