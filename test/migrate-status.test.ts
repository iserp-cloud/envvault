import Database from "better-sqlite3";
import { sql } from "kysely";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { openDb } from "../src/db/index.js";
import { describeTarget, peekSchemaVersion, SCHEMA_VERSION } from "../src/db/status.js";

describe("schema status", () => {
  const dir = mkdtempSync(join(tmpdir(), "envvault-migrate-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, "vault.db");

  it("reports a database that was never set up, without creating it", async () => {
    assert.equal(await peekSchemaVersion(target), null);
    assert.equal(await peekSchemaVersion(target), null); // peeking did not create the file
  });

  it("is current after opening, and sees an older version", async () => {
    const db = await openDb(target); // opening migrates
    assert.equal(await peekSchemaVersion(target), SCHEMA_VERSION);
    await db.updateTable("settings").set({ value: "zk-4" }).where("key", "=", "schema_version").execute();
    assert.equal(await peekSchemaVersion(target), "zk-4");
    await db.destroy();
  });

  it("hides the password when printing a Postgres target", () => {
    assert.equal(describeTarget("postgresql://u:secret@db:5432/x"), "postgresql://u:***@db:5432/x");
    assert.ok(!describeTarget("postgresql://u:secret@db:5432/x").includes("secret"));
  });
});

describe("upgrading a database made before access groups", () => {
  const dir = mkdtempSync(join(tmpdir(), "envvault-upgrade-"));
  after(() => rmSync(dir, { recursive: true, force: true }));

  /** A database as the previous release left it: version zk-6, no access_groups, no environment_acl.direct. */
  async function previousRelease(name: string) {
    // openDb keeps SQLite connections by path, so the old database is a copy that it has never opened.
    const source = join(dir, `source-${name}`);
    await (await openDb(source)).destroy();
    const target = join(dir, name);
    copyFileSync(source, target);
    const raw = new Database(target);
    raw.exec("DROP TABLE access_groups; ALTER TABLE environment_acl DROP COLUMN direct; UPDATE settings SET value = 'zk-6' WHERE key = 'schema_version'");
    raw.close();
    return target;
  }

  it("is reported as pending, and migrating creates what is missing", async () => {
    const target = await previousRelease("old.db");
    assert.notEqual(await peekSchemaVersion(target), SCHEMA_VERSION);
    const db = await openDb(target);
    await sql`SELECT id FROM access_groups`.execute(db);
    await sql`SELECT direct FROM environment_acl`.execute(db);
    await db.destroy();
    assert.equal(await peekSchemaVersion(target), SCHEMA_VERSION);
  });

  it("is not marked current when a step fails", async () => {
    const target = await previousRelease("broken.db");
    const raw = new Database(target);
    raw.exec("CREATE VIEW access_groups AS SELECT 1 AS tenant_id"); // an index can't be made on a view
    raw.close();
    await assert.rejects(openDb(target), /views may not be indexed/);
    assert.equal(await peekSchemaVersion(target), "zk-6");
  });
});
