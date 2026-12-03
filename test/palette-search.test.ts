import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { searchPalette, type PaletteItem } from "../dashboard/src/lib/palette-search";

const item = (kind: PaletteItem["kind"], label: string, extra: Partial<PaletteItem> = {}): PaletteItem => ({ id: `${kind}:${label}`, kind, label, ...extra });

const items: PaletteItem[] = [
  item("page", "Settings"),
  item("project", "module-accounting", { project: "module-accounting" }),
  item("env", "module-accounting / dev", { project: "module-accounting", env: "dev" }),
  item("env", "module-accounting / prod", { project: "module-accounting", env: "prod" }),
  item("project", "backend-api", { project: "backend-api" }),
  item("env", "backend-api / prod", { project: "backend-api", env: "prod" }),
];
const labels = (q: string) => searchPalette(items, q).map((i) => i.label);

describe("searchPalette", () => {
  it("a blank query returns everything in the given order, capped", () => {
    assert.equal(labels("  ").length, 6);
    assert.equal(searchPalette(items, "", 3).length, 3);
  });

  it("matches case-insensitively as a substring", () => {
    assert.deepEqual(labels("ACCOUNT"), ["module-accounting", "module-accounting / dev", "module-accounting / prod"]);
  });

  it("every space-separated word must match, in any order", () => {
    assert.deepEqual(labels("prod acc"), ["module-accounting / prod"]);
    assert.deepEqual(labels("prod backend"), ["backend-api / prod"]);
  });

  it("ranks a label that starts with the query above one that merely contains it", () => {
    assert.equal(labels("backend")[0], "backend-api");
    assert.equal(labels("set")[0], "Settings");
    const r = searchPalette([item("env", "x / settings"), item("page", "Settings")], "settings");
    assert.equal(r[0]!.label, "Settings");
  });

  it("earlier matches rank first and ties keep the original order; no match is empty; regex characters are literal", () => {
    assert.deepEqual(labels("prod"), ["backend-api / prod", "module-accounting / prod"], "an earlier match ranks first");
    const same = searchPalette([item("env", "a-x"), item("env", "b-x")], "-x");
    assert.deepEqual(same.map((i) => i.label), ["a-x", "b-x"]);
    assert.deepEqual(labels("zzz"), []);
    assert.doesNotThrow(() => labels("("));
    assert.deepEqual(labels("("), []);
  });
});
