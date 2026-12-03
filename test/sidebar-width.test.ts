import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SIDEBAR_WIDTH, clampWidth, readWidth, writeWidth } from "../dashboard/src/lib/sidebar-width";

describe("clampWidth", () => {
  it("clamps below the minimum and above the maximum", () => {
    assert.equal(clampWidth(100, 1600), 200);
    assert.equal(clampWidth(900, 1600), 480);
    assert.equal(clampWidth(300, 1600), 300);
  });

  it("never exceeds half the viewport, but the minimum still wins on a tiny viewport", () => {
    assert.equal(clampWidth(450, 600), 300);
    assert.equal(clampWidth(450, 300), 200);
  });

  it("a non-finite width is the default", () => {
    assert.equal(clampWidth(Number.NaN, 1600), SIDEBAR_WIDTH.default);
    assert.equal(clampWidth(Number.POSITIVE_INFINITY, 1600), SIDEBAR_WIDTH.default);
  });
});

describe("readWidth / writeWidth", () => {
  it("returns the stored width, clamped", () => {
    assert.equal(readWidth({ getItem: () => "320" }, 1600), 320);
    assert.equal(readWidth({ getItem: () => "5000" }, 1600), 480);
  });

  it("returns the default for missing, garbage, a throwing getItem or no storage", () => {
    assert.equal(readWidth({ getItem: () => null }, 1600), 256);
    assert.equal(readWidth({ getItem: () => "wide" }, 1600), 256);
    assert.equal(readWidth({ getItem: () => { throw new Error("blocked"); } }, 1600), 256);
    assert.equal(readWidth(null, 1600), 256);
  });

  it("reads and writes under envvault.sidebarWidth", () => {
    const seen: string[] = [];
    readWidth({ getItem: (k) => (seen.push(k), null) }, 1600);
    assert.deepEqual(seen, ["envvault.sidebarWidth"]);
    const written: Array<[string, string]> = [];
    writeWidth({ setItem: (k, v) => void written.push([k, v]) }, 312);
    assert.deepEqual(written, [["envvault.sidebarWidth", "312"]]);
  });

  it("writeWidth does not throw when setItem throws or there is no storage", () => {
    assert.doesNotThrow(() => writeWidth({ setItem: () => { throw new Error("quota"); } }, 300));
    assert.doesNotThrow(() => writeWidth(null, 300));
  });
});
