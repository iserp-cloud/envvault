import type { EnvRow } from "./env-rows";

/** How a row differs from what the hub holds. `neutral` rows (empty key, shadowed duplicate) are ignored on save. */
export type KeyStatus = "new" | "changed" | "renamed" | "unchanged" | "neutral";

export type RowStatus = {
  status: KeyStatus;
  keyChanged: boolean;
  valueChanged: boolean;
  groupChanged: boolean;
  /** What the hub holds for this row; set for changed and renamed rows. */
  was?: { key: string; value: string; group: string };
};

/** A key the hub holds that the rows no longer have. */
export type RemovedKey = { key: string; value: string; group: string };

export type ChangeCounts = { new: number; changed: number; renamed: number; removed: number };

export type KeyStatuses = {
  byId: Map<string, RowStatus>;
  removed: RemovedKey[];
  counts: ChangeCounts;
};

export type DisplayItem = { kind: "row"; row: EnvRow } | { kind: "removed"; removed: RemovedKey };

const group = (g: string | undefined): string => {
  const name = (g ?? "").trim().toLowerCase();
  return name === "default" ? "" : name;
};

const NEUTRAL: RowStatus = { status: "neutral", keyChanged: false, valueChanged: false, groupChanged: false };

/**
 * Compare the editor's rows with the saved environment. Keys are read the way a save reads them: trimmed, and the
 * last of two rows with the same key wins (the other is neutral).
 */
export function keyStatuses(
  rows: EnvRow[],
  saved: Record<string, string>,
  savedGroups: Record<string, string>,
): KeyStatuses {
  const winner = new Map<string, string>();
  for (const row of rows) {
    const key = row.key.trim();
    if (key) winner.set(key, row.id);
  }

  const byId = new Map<string, RowStatus>();
  const renamedFrom = new Set<string>();
  const counts: ChangeCounts = { new: 0, changed: 0, renamed: 0, removed: 0 };
  const hasSaved = (key: string) => Object.prototype.hasOwnProperty.call(saved, key);

  for (const row of rows) {
    const key = row.key.trim();
    if (!key || winner.get(key) !== row.id) {
      byId.set(row.id, NEUTRAL);
      continue;
    }
    const from = row.savedKey;
    const isRename = from !== undefined && from !== key && hasSaved(from) && !winner.has(from) && !hasSaved(key);
    if (isRename) {
      renamedFrom.add(from);
      const was = { key: from, value: saved[from] ?? "", group: savedGroups[from] ?? "" };
      byId.set(row.id, {
        status: "renamed",
        keyChanged: true,
        valueChanged: row.value !== was.value,
        groupChanged: group(row.group) !== group(was.group),
        was,
      });
      counts.renamed++;
    } else if (hasSaved(key)) {
      const was = { key, value: saved[key] ?? "", group: savedGroups[key] ?? "" };
      const valueChanged = row.value !== was.value;
      const groupChanged = group(row.group) !== group(was.group);
      if (valueChanged || groupChanged) {
        byId.set(row.id, { status: "changed", keyChanged: false, valueChanged, groupChanged, was });
        counts.changed++;
      } else {
        byId.set(row.id, { status: "unchanged", keyChanged: false, valueChanged: false, groupChanged: false });
      }
    } else {
      byId.set(row.id, { status: "new", keyChanged: false, valueChanged: false, groupChanged: false });
      counts.new++;
    }
  }

  const removed: RemovedKey[] = Object.keys(saved)
    .filter((key) => !winner.has(key) && !renamedFrom.has(key))
    .map((key) => ({ key, value: saved[key] ?? "", group: savedGroups[key] ?? "" }));
  counts.removed = removed.length;
  return { byId, removed, counts };
}

/** The rows in order, each removed key shown before the first row that sorts after it (or at the end). */
export function displayItems(rows: EnvRow[], removed: RemovedKey[]): DisplayItem[] {
  const ghosts = [...removed].sort((a, b) => a.key.localeCompare(b.key));
  const items: DisplayItem[] = [];
  let next = 0;
  for (const row of rows) {
    const key = row.key.trim();
    while (next < ghosts.length && key && ghosts[next]!.key.localeCompare(key) < 0) {
      items.push({ kind: "removed", removed: ghosts[next++]! });
    }
    items.push({ kind: "row", row });
  }
  while (next < ghosts.length) items.push({ kind: "removed", removed: ghosts[next++]! });
  return items;
}

/** The row as the hub holds it: its saved key, value and group. A row the hub has no version of is returned as is. */
export function revertRow(row: EnvRow, saved: Record<string, string>, savedGroups: Record<string, string>): EnvRow {
  const has = (k: string) => Object.prototype.hasOwnProperty.call(saved, k);
  // A name the hub holds is that key (what the row's status reports as "was"); otherwise the row was renamed
  // from its saved key, or the hub has no version of it.
  const name = row.key.trim();
  const key = has(name) ? name : (row.savedKey ?? name);
  if (!has(key)) return row;
  return { ...row, key, value: saved[key] ?? "", group: savedGroups[key] ?? "", savedKey: key };
}

/** A removed key put back as it was saved. */
let restored = 0;
export function restoreRow(removed: RemovedKey): EnvRow {
  return {
    id: `restored-${removed.key}-${++restored}`, // unique: a key can be restored, removed and restored again
    key: removed.key,
    value: removed.value,
    revealed: false,
    group: removed.group,
    savedKey: removed.key,
  };
}

/** "3 added · 1 changed · 2 removed": the parts that are not zero, or "" when nothing changed. */
export function summarizeChanges(counts: ChangeCounts): string {
  return [
    counts.new && `${counts.new} added`,
    counts.changed && `${counts.changed} changed`,
    counts.renamed && `${counts.renamed} renamed`,
    counts.removed && `${counts.removed} removed`,
  ]
    .filter(Boolean)
    .join(" · ");
}
