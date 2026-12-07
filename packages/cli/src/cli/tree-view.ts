import { relative } from "node:path";

/** A directory tree of sync targets: shared by `tree list` (printing) and the interactive picker. */
export type TreeNode = {
  label: string;
  /** The path from the top, joined with "/": stable, so it can key collapsed state. */
  id: string;
  /** Index of the target that is exactly this directory, when there is one. */
  item?: number;
  children: TreeNode[];
};

export type TreeRow = { node: TreeNode; prefix: string; depth: number };

/**
 * Where each target sits: its directory's segments. A directory holding one target is that target; a directory
 * shared by several (a project's environments) gets one leaf per environment, named by it. A target in the config's
 * own folder has no folder to be called by, so it sits at the top under its target name.
 */
export function targetSegments<T extends { dir: string; env: string; name: string }>(
  targets: readonly T[],
  relDir: (t: T) => string,
): string[][] {
  const dirOf = (t: T) => relDir(t).split(/[\\/]/).filter((p) => p && p !== ".");
  const atRoot = (t: T) => dirOf(t).length === 0;
  const topFolders = new Set(targets.map((t) => dirOf(t)[0]));
  const perDir = new Map<string, number>();
  for (const t of targets) perDir.set(relDir(t), (perDir.get(relDir(t)) ?? 0) + 1);
  // Folders that are a target by themselves keep their path; nothing generated below may land on one.
  const taken = new Set(targets.filter((t) => !atRoot(t) && perDir.get(relDir(t))! <= 1).map((t) => dirOf(t).join("/")));
  return targets.map((t) => {
    if (atRoot(t)) return [topFolders.has(t.name) ? `${t.name} (root)` : t.name];
    if (perDir.get(relDir(t))! <= 1) return dirOf(t);
    // Several targets share this folder: one leaf each, by environment, or by target name if that is already taken.
    const byEnv = [...dirOf(t), t.env];
    let segments = taken.has(byEnv.join("/")) ? [...dirOf(t), t.name] : byEnv;
    if (taken.has(segments.join("/"))) segments = [...dirOf(t), `${t.env} (${t.name})`];
    taken.add(segments.join("/"));
    return segments;
  });
}

export function buildTree(items: readonly (readonly string[])[]): TreeNode {
  const root: TreeNode = { label: "", id: "", children: [] };
  items.forEach((segments, index) => {
    let at = root;
    for (const part of segments) {
      let next = at.children.find((c) => c.label === part);
      if (!next) {
        next = { label: part, id: at.id ? `${at.id}/${part}` : part, children: [] };
        at.children.push(next);
      }
      at = next;
    }
    at.item = index;
  });
  return root;
}

/** Every target index at or beneath a node, in tree order. */
export function leafItems(node: TreeNode): number[] {
  return [...(node.item === undefined ? [] : [node.item]), ...node.children.flatMap(leafItems)];
}

const visibleThrough = (node: TreeNode, q: string): boolean =>
  node.id.toLowerCase().includes(q) || node.children.some((c) => visibleThrough(c, q));

/** The tree as rows to draw. A filter keeps matches and their parents and ignores collapsing. */
export function flatten(root: TreeNode, opts: { collapsed?: ReadonlySet<string>; filter?: string } = {}): TreeRow[] {
  const q = (opts.filter ?? "").trim().toLowerCase();
  const rows: TreeRow[] = [];
  const walk = (node: TreeNode, prefix: string, depth: number): void => {
    const kids = q ? node.children.filter((c) => visibleThrough(c, q)) : node.children;
    kids.forEach((kid, i) => {
      const last = i === kids.length - 1;
      rows.push({ node: kid, prefix: `${prefix}${last ? "└── " : "├── "}`, depth });
      if (q || !opts.collapsed?.has(kid.id)) walk(kid, prefix + (last ? "    " : "│   "), depth + 1);
    });
  };
  walk(root, "", 0);
  return rows;
}

/** A target's folder relative to the config it came from: what the tree is drawn by (not the project's name). */
export const targetDir = (baseDir: string) => (t: { dir: string }) => relative(baseDir, t.dir) || ".";
