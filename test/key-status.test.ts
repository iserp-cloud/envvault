import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { toRows, type EnvRow } from "../dashboard/src/lib/env-rows";
import {
  displayItems,
  keyStatuses,
  restoreRow,
  revertRow,
  summarizeChanges,
} from "../dashboard/src/lib/key-status";

const row = (id: string, key: string, value: string, extra: Partial<EnvRow> = {}): EnvRow => ({
  id,
  key,
  value,
  revealed: false,
  group: "",
  ...extra,
});

const SAVED = { API_URL: "https://a", DB_HOST: "db1", JWT: "s3" };
const GROUPS = { DB_HOST: "db" };

/** The rows as the editor has them right after loading SAVED. */
const loaded = () => toRows(SAVED, GROUPS, { saved: true });

describe("toRows", () => {
  it("with saved:true sets savedKey; without it leaves savedKey undefined", () => {
    assert.deepEqual(toRows(SAVED, GROUPS, { saved: true }).map((r) => r.savedKey), ["API_URL", "DB_HOST", "JWT"]);
    assert.deepEqual(toRows(SAVED, GROUPS).map((r) => r.savedKey), [undefined, undefined, undefined]);
  });
});

describe("keyStatuses", () => {
  it("a key not in the saved env is new; an unchanged key is unchanged", () => {
    const rows = [...loaded(), row("n1", "REDIS_URL", "r")];
    const { byId, counts } = keyStatuses(rows, SAVED, GROUPS);
    assert.equal(byId.get(rows[0]!.id)!.status, "unchanged");
    assert.equal(byId.get("n1")!.status, "new");
    assert.deepEqual(counts, { new: 1, changed: 0, renamed: 0, removed: 0 });
  });

  it("changed value and changed group are changed, with was.value / was.group and the right flags", () => {
    const rows = loaded();
    rows[0] = { ...rows[0]!, value: "https://b" };
    rows[1] = { ...rows[1]!, group: "cache" };
    const { byId, counts } = keyStatuses(rows, SAVED, GROUPS);
    const a = byId.get(rows[0]!.id)!;
    assert.equal(a.status, "changed");
    assert.deepEqual([a.valueChanged, a.groupChanged, a.keyChanged], [true, false, false]);
    assert.deepEqual(a.was, { key: "API_URL", value: "https://a", group: "" });
    const d = byId.get(rows[1]!.id)!;
    assert.deepEqual([d.status, d.valueChanged, d.groupChanged], ["changed", false, true]);
    assert.equal(d.was!.group, "db");
    assert.equal(counts.changed, 2);
  });

  it("editing the key name of a loaded row is renamed with was.key; renaming back is unchanged", () => {
    const rows = loaded();
    rows[0] = { ...rows[0]!, key: "API_BASE" };
    const s = keyStatuses(rows, SAVED, GROUPS);
    const r = s.byId.get(rows[0]!.id)!;
    assert.equal(r.status, "renamed");
    assert.equal(r.was!.key, "API_URL");
    assert.deepEqual(s.counts, { new: 0, changed: 0, renamed: 1, removed: 0 });
    assert.deepEqual(s.removed, [], "the old name is not also a removed ghost");
    rows[0] = { ...rows[0]!, key: "API_URL" };
    assert.equal(keyStatuses(rows, SAVED, GROUPS).byId.get(rows[0]!.id)!.status, "unchanged");
  });

  it("renamed and value-changed row reports renamed with valueChanged true", () => {
    const rows = loaded();
    rows[0] = { ...rows[0]!, key: "API_BASE", value: "https://b" };
    const r = keyStatuses(rows, SAVED, GROUPS).byId.get(rows[0]!.id)!;
    assert.deepEqual([r.status, r.keyChanged, r.valueChanged], ["renamed", true, true]);
    assert.equal(r.was!.value, "https://a");
  });

  it("a rename onto another row's key is not a rename: new + removed", () => {
    const rows = loaded();
    // API_URL's row is renamed to JWT while the JWT row still exists
    rows[0] = { ...rows[0]!, key: "JWT" };
    const s = keyStatuses(rows, SAVED, GROUPS);
    assert.notEqual(s.byId.get(rows[0]!.id)!.status, "renamed");
    assert.deepEqual(s.removed.map((r) => r.key), ["API_URL"]);
    assert.equal(s.counts.renamed, 0);
  });

  it("keys in saved but not in rows are removed, counted once", () => {
    const rows = loaded().filter((r) => r.key !== "JWT");
    const s = keyStatuses(rows, SAVED, GROUPS);
    assert.deepEqual(s.removed, [{ key: "JWT", value: "s3", group: "" }]);
    assert.equal(s.counts.removed, 1);
  });

  it("re-adding a removed key by hand clears its ghost (no removed entry, row is unchanged or changed)", () => {
    const rows = [...loaded().filter((r) => r.key !== "JWT"), row("h1", "JWT", "s3")];
    const s = keyStatuses(rows, SAVED, GROUPS);
    assert.deepEqual(s.removed, []);
    assert.equal(s.byId.get("h1")!.status, "unchanged");
    const edited = [...loaded().filter((r) => r.key !== "JWT"), row("h2", "JWT", "other")];
    assert.equal(keyStatuses(edited, SAVED, GROUPS).byId.get("h2")!.status, "changed");
  });

  it("an empty key is neutral and not counted", () => {
    const s = keyStatuses([...loaded(), row("e1", "  ", "x")], SAVED, GROUPS);
    assert.equal(s.byId.get("e1")!.status, "neutral");
    assert.deepEqual(s.counts, { new: 0, changed: 0, renamed: 0, removed: 0 });
  });

  it("duplicate keys: the last row wins and is classified; the earlier duplicate is neutral", () => {
    const rows = [...loaded(), row("d1", "NEWKEY", "1"), row("d2", "NEWKEY", "2")];
    const s = keyStatuses(rows, SAVED, GROUPS);
    assert.equal(s.byId.get("d1")!.status, "neutral");
    assert.equal(s.byId.get("d2")!.status, "new");
    assert.equal(s.counts.new, 1);
  });
});

describe("displayItems / revertRow / restoreRow / summarizeChanges", () => {
  it("displayItems puts a ghost before the first row that sorts after it, else at the end", () => {
    const rows = [row("a", "A", "1"), row("c", "C", "3")];
    const mid = displayItems(rows, [{ key: "B", value: "2", group: "" }]);
    assert.deepEqual(mid.map((i) => (i.kind === "row" ? i.row.key : `ghost:${i.removed.key}`)), ["A", "ghost:B", "C"]);
    const end = displayItems(rows, [{ key: "Z", value: "9", group: "" }]);
    assert.deepEqual(end.map((i) => (i.kind === "row" ? i.row.key : `ghost:${i.removed.key}`)), ["A", "C", "ghost:Z"]);
  });

  it("revertRow restores key, value and group; restoreRow makes a loaded row", () => {
    const rows = loaded();
    const edited = { ...rows[1]!, key: "DB2", value: "x", group: "other" };
    const back = revertRow(edited, SAVED, GROUPS);
    assert.deepEqual([back.key, back.value, back.group], ["DB_HOST", "db1", "db"]);
    assert.equal(back.id, edited.id);
    const r = restoreRow({ key: "JWT", value: "s3", group: "" });
    assert.deepEqual([r.key, r.value, r.group, r.savedKey], ["JWT", "s3", "", "JWT"]);
  });

  it("revertRow on a key renamed onto another saved key restores that key's saved value, not the original row's", () => {
    // saved {API_URL, DB_HOST, JWT}; DB_HOST is deleted and API_URL's row is renamed to DB_HOST
    const rows = loaded().filter((r) => r.key !== "DB_HOST");
    const edited = { ...rows[0]!, key: "DB_HOST" };
    const back = revertRow(edited, SAVED, GROUPS);
    assert.deepEqual([back.key, back.value, back.group], ["DB_HOST", "db1", "db"]);
  });

  it("restoreRow gives every restored row its own id, even for the same key", () => {
    const gone = { key: "JWT", value: "s3", group: "" };
    assert.notEqual(restoreRow(gone).id, restoreRow(gone).id);
  });

  it("summarizeChanges omits zero parts and is empty when nothing changed", () => {
    assert.equal(summarizeChanges({ new: 3, changed: 1, renamed: 1, removed: 2 }), "3 added · 1 changed · 1 renamed · 2 removed");
    assert.equal(summarizeChanges({ new: 0, changed: 2, renamed: 0, removed: 0 }), "2 changed");
    assert.equal(summarizeChanges({ new: 0, changed: 0, renamed: 0, removed: 0 }), "");
  });
});
