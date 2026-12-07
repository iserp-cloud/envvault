import { stdin as input, stdout as output } from "node:process";
import { c } from "../ui.js";
import { parseKeys, type Key } from "./select.js";
import { buildTree, flatten, leafItems, type TreeNode } from "./tree-view.js";

export type TreeState = {
  filter: string;
  /** Index into the visible rows. */
  cursor: number;
  /** Chosen target indexes. */
  chosen: Set<number>;
  /** Ids of branches folded shut. */
  collapsed: Set<string>;
  done: "submit" | "cancel" | null;
};

export const initialTreeState = (): TreeState => ({ filter: "", cursor: 0, chosen: new Set(), collapsed: new Set(), done: null });

/** Pure reducer, so the behaviour is testable without a terminal. */
export function stepTree(state: TreeState, key: Key, tree: TreeNode, pageSize: number): TreeState {
  const next: TreeState = { ...state, chosen: new Set(state.chosen), collapsed: new Set(state.collapsed) };
  const rows = flatten(tree, state);
  const last = Math.max(0, rows.length - 1);
  const clamp = (n: number) => Math.min(last, Math.max(0, n));
  const here = rows[state.cursor]?.node;
  // A filter limits a pick to the matches on screen. Folding only tidies the view, so folded targets are picked too.
  const shown = (node: TreeNode) => {
    if (!state.filter) return leafItems(node);
    const visible = new Set(rows.flatMap((r) => (r.node.item === undefined ? [] : [r.node.item])));
    return leafItems(node).filter((i) => visible.has(i));
  };
  const toggle = (items: number[]) => {
    const every = items.length > 0 && items.every((i) => next.chosen.has(i));
    for (const i of items) every ? next.chosen.delete(i) : next.chosen.add(i);
  };

  switch (key.name) {
    case "up": next.cursor = rows.length ? (state.cursor <= 0 ? last : state.cursor - 1) : 0; break;
    case "down": next.cursor = rows.length ? (state.cursor >= last ? 0 : state.cursor + 1) : 0; break;
    case "pageup": next.cursor = clamp(state.cursor - pageSize); break;
    case "pagedown": next.cursor = clamp(state.cursor + pageSize); break;
    case "space": if (here) toggle(shown(here)); break;
    case "all": toggle(shown(tree)); break;
    case "left":
      if (here?.children.length && !state.collapsed.has(here.id) && !state.filter) next.collapsed.add(here.id);
      break;
    case "right": if (here) next.collapsed.delete(here.id); break;
    case "char": next.filter = state.filter + key.char; next.cursor = 0; break;
    case "backspace": next.filter = state.filter.slice(0, -1); next.cursor = 0; break;
    case "enter": next.done = "submit"; break;
    case "cancel": next.done = "cancel"; break;
  }
  return next;
}

export type TreeChoice<T> = { segments: string[]; hint?: string; value: T };

/**
 * Cut a coloured line to `width` visible characters. The picker redraws by moving up one row per line it drew,
 * so a line the terminal wraps would leave stale rows behind.
 */
export function fitLine(line: string, width: number): string {
  if (line.replace(/\u001b\[[0-9;]*m/g, "").length <= width) return line;
  let out = "";
  let used = 0;
  for (const part of line.split(/(\u001b\[[0-9;]*m)/)) {
    if (part.startsWith("\u001b")) out += part;
    else {
      const take = part.slice(0, Math.max(0, width - 1 - used));
      out += take;
      used += take.length;
    }
  }
  return `${out}…\u001b[0m`;
}

function render<T>(message: string, tree: TreeNode, choices: TreeChoice<T>[], state: TreeState, pageSize: number): string[] {
  const rows = flatten(tree, state);
  const start = Math.max(0, Math.min(state.cursor - Math.floor(pageSize / 2), rows.length - pageSize));
  const lines = [
    `${c.bold(message)} ${c.dim(`(${state.chosen.size} selected)`)}`,
    c.dim("↑↓ move · space pick · ←→ fold · ^a all · type to filter · enter ok · esc quit"),
    `${c.dim("filter:")} ${state.filter}${c.dim("▏")}`,
  ];
  if (!rows.length) lines.push(c.dim("  no match"));
  for (let row = start; row < Math.min(rows.length, start + pageSize); row++) {
    const { node, prefix } = rows[row]!;
    const items = leafItems(node);
    const picked = items.filter((i) => state.chosen.has(i)).length;
    const box = picked === 0 ? c.dim("◯") : picked === items.length ? c.green("◉") : c.yellow("◐");
    const folded = node.children.length && !state.filter && state.collapsed.has(node.id) ? c.dim(` ▸ ${items.length}`) : "";
    const label = row === state.cursor ? c.bold(node.label) : node.item === undefined ? c.dim(node.label) : node.label;
    const hint = node.item !== undefined && choices[node.item]?.hint ? `  ${c.dim(choices[node.item]!.hint!)}` : "";
    lines.push(`${row === state.cursor ? c.cyan("❯") : " "} ${c.dim(prefix)}${box} ${label}${folded}${hint}`);
  }
  if (rows.length > pageSize) lines.push(c.dim(`  … ${rows.length} shown, scroll for more`));
  return lines;
}

/**
 * Pick targets from a directory tree. Resolves with the chosen values (in list order), or `null` when cancelled.
 * Needs a terminal; throws when there isn't one.
 */
export async function selectTree<T>(message: string, choices: TreeChoice<T>[], opts: { pageSize?: number } = {}): Promise<T[] | null> {
  if (!input.isTTY || !output.isTTY) {
    throw new Error("Interactive selection needs a terminal. Name the targets instead, e.g. `envvault tree pull web api`.");
  }
  const pageSize = opts.pageSize ?? 14;
  const tree = buildTree(choices.map((x) => x.segments));
  let state = initialTreeState();
  let drawn = 0;
  const draw = () => {
    const lines = render(message, tree, choices, state, pageSize);
    if (drawn) output.write(`\u001b[${drawn}A`);
    const width = Math.max(20, (output.columns || 80) - 1);
    output.write(lines.map((l) => `\u001b[2K${fitLine(l, width)}`).join("\n") + "\u001b[0J\n");
    drawn = lines.length;
  };
  return new Promise((resolve) => {
    const wasRaw = input.isRaw;
    const finish = (result: T[] | null) => {
      input.off("data", onData);
      input.setRawMode(wasRaw);
      input.pause();
      output.write("\u001b[?25h");
      resolve(result);
    };
    const onData = (chunk: Buffer) => {
      for (const key of parseKeys(chunk.toString("utf8"))) {
        state = stepTree(state, key, tree, pageSize);
        if (state.done === "cancel") return finish(null);
        if (state.done === "submit") {
          draw();
          return finish(choices.filter((_, i) => state.chosen.has(i)).map((x) => x.value));
        }
      }
      draw();
    };
    output.write("\u001b[?25l");
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
    draw();
  });
}
