import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTree, flatten, leafItems, targetSegments } from "../packages/cli/src/cli/tree-view.js";
import { fitLine, initialTreeState, stepTree, type TreeState } from "../packages/cli/src/cli/select-tree.js";
import { parseKeys, type Key } from "../packages/cli/src/cli/select.js";

type T = { dir: string; env: string; name: string };
const t = (dir: string, env: string, project = "p"): T => ({ dir, env, name: `${project}/${env}` });
const labels = (rows: ReturnType<typeof flatten>) => rows.map((r) => r.prefix + r.node.label);

describe("targetSegments", () => {
  it("a folder with one target is that target; a folder shared by several lists them by environment", () => {
    const targets = [t("services/api", "dev", "api"), t("services/api", "prod", "api"), t("services/web", "dev", "web"), t(".", "dev", "root")];
    assert.deepEqual(targetSegments(targets, (x) => x.dir), [
      ["services", "api", "dev"], ["services", "api", "prod"], ["services", "web"], ["root/dev"],
    ]);
  });
});

describe("targets in the config's own folder", () => {
  it("are listed by name at the top, never as a folder called \".\"", () => {
    assert.deepEqual(targetSegments([t(".", "dev", "api"), t(".", "prod", "api")], (x) => x.dir), [["api/dev"], ["api/prod"]]);
  });
  it("keep apart from a folder of the same name", () => {
    const targets = [{ dir: ".", env: "dev", name: "web" }, t("web/api", "dev")];
    const segs = targetSegments(targets, (x) => x.dir);
    assert.deepEqual(segs, [["web (root)"], ["web", "api"]]);
  });
});

describe("fitLine", () => {
  const red = (x: string) => `\u001b[31m${x}\u001b[39m`;
  const visible = (x: string) => x.replace(/\u001b\[[0-9;]*m/g, "");
  it("leaves a line that fits alone", () => {
    assert.equal(fitLine(`  ${red("api")}`, 80), `  ${red("api")}`);
  });
  it("cuts what is visible to the width, not counting colour codes, and ends the colour", () => {
    const out = fitLine(`> ${red("a-very-long-folder-name")}  hint`, 10);
    assert.equal(visible(out), "> a-very-…");
    assert.ok(out.endsWith("\u001b[0m"));
  });
});

describe("targetSegments with a clash", () => {
  it("two targets in one folder with the same environment never merge: the second is named by its target name", () => {
    const targets = [t("backend/cli", "admin", "backend-cli"), { dir: "backend/cli", env: "admin", name: "backend-cli/admin/admin" }];
    const segs = targetSegments(targets, (x) => x.dir);
    assert.equal(new Set(segs.map((x) => x.join("/"))).size, 2);
    assert.deepEqual(segs[0], ["backend", "cli", "admin"]);
  });
});

describe("targetSegments across folders", () => {
  it("a shared folder's environment never hides a target whose folder has the same path", () => {
    const targets = [t("web", "api"), t("web", "prod"), t("web/api", "dev", "other")];
    const segs = targetSegments(targets, (x) => x.dir);
    assert.equal(new Set(segs.map((x) => x.join("/"))).size, 3);
    assert.deepEqual(leafItems(buildTree(segs)).sort(), [0, 1, 2]);
  });
});

describe("selecting a folded folder", () => {
  const tree = buildTree([["services", "api", "dev"], ["services", "api", "prod"], ["services", "web"], ["tools"]]);
  const press = (state: TreeState, name: string) => stepTree(state, { name } as Key, tree, 10);

  it("space picks everything inside it", () => {
    const state = press(press(initialTreeState(), "left"), "space");
    assert.deepEqual([...state.chosen].sort(), [0, 1, 2]);
  });

  it("ctrl+a picks targets inside folded folders too", () => {
    const state = press(press(initialTreeState(), "left"), "all");
    assert.deepEqual([...state.chosen].sort(), [0, 1, 2, 3]);
  });
});

describe("buildTree / flatten", () => {
  const tree = buildTree([["services", "api", "dev"], ["services", "api", "prod"], ["services", "web"], ["tools"]]);

  it("draws directories as a tree with branch glyphs", () => {
    assert.deepEqual(labels(flatten(tree)), [
      "├── services", "│   ├── api", "│   │   ├── dev", "│   │   └── prod", "│   └── web", "└── tools",
    ]);
  });

  it("knows which items sit under a branch", () => {
    const services = tree.children[0]!;
    assert.deepEqual(leafItems(services), [0, 1, 2]);
    assert.deepEqual(leafItems(tree), [0, 1, 2, 3]);
  });

  it("a folder that is itself a target and holds more shows both", () => {
    const x = buildTree([["web"], ["web", "admin"]]);
    const rows = flatten(x);
    assert.deepEqual(labels(rows), ["└── web", "    └── admin"]);
    assert.equal(rows[0]!.node.item, 0);
  });

  it("collapsed branches hide their children, and a filter shows matches with their parents", () => {
    assert.deepEqual(labels(flatten(tree, { collapsed: new Set(["services"]) })), ["├── services", "└── tools"]);
    assert.deepEqual(labels(flatten(tree, { collapsed: new Set(["services"]), filter: "prod" })), ["└── services", "    └── api", "        └── prod"]);
  });
});

describe("stepTree", () => {
  const tree = buildTree([["services", "api", "dev"], ["services", "api", "prod"], ["services", "web"], ["tools"]]);
  const run = (keys: Key[], from: TreeState = initialTreeState()) => keys.reduce((s, k) => stepTree(s, k, tree, 10), from);
  const chosen = (s: TreeState) => [...s.chosen].sort();

  it("space on a branch picks everything beneath it, and again clears it", () => {
    assert.deepEqual(chosen(run([{ name: "space" }])), [0, 1, 2]);
    assert.deepEqual(chosen(run([{ name: "space" }, { name: "space" }])), []);
  });

  it("space on a leaf picks just that target", () => {
    assert.deepEqual(chosen(run([{ name: "down" }, { name: "down" }, { name: "space" }])), [0]);
  });

  it("left collapses a branch and right opens it again", () => {
    const s = run([{ name: "left" }]);
    assert.deepEqual([...s.collapsed], ["services"]);
    assert.equal(run([{ name: "left" }, { name: "right" }]).collapsed.size, 0);
  });

  it("ctrl+a picks every target and a second press clears; typing filters", () => {
    assert.deepEqual(chosen(run([{ name: "all" }])), [0, 1, 2, 3]);
    assert.deepEqual(chosen(run([{ name: "all" }, { name: "all" }])), []);
    assert.deepEqual(chosen(run([{ name: "char", char: "p" }, { name: "char", char: "r" }, { name: "char", char: "o" }, { name: "char", char: "d" }, { name: "all" }])), [1]);
  });

  it("enter submits and escape cancels", () => {
    assert.equal(run([{ name: "enter" }]).done, "submit");
    assert.equal(run([{ name: "cancel" }]).done, "cancel");
  });

  it("decodes the left and right arrows", () => {
    assert.deepEqual(parseKeys("\u001b[D\u001b[C"), [{ name: "left" }, { name: "right" }]);
  });
});
