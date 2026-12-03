import { useCallback, useMemo, useState } from "react";
import { cleanLabels, groupCounts, knownGroups } from "@envvault/shared";
import { rowsToEnv, rowsToGroups, toRows, type EnvRow } from "@/lib/env-rows";
import { keyStatuses, restoreRow, revertRow } from "@/lib/key-status";

type Saved = { env: Record<string, string>; groups: Record<string, string>; labels: string[] };

const parse = (json: string): Record<string, string> => {
  try {
    return json ? (JSON.parse(json) as Record<string, string>) : {};
  } catch {
    return {};
  }
};

/**
 * The key rows being edited and what the hub holds for them (the baseline), with everything derived from the two:
 * whether anything is unsaved, how each key differs, and the groups in use.
 */
let added = 0; // row ids for rows typed in by hand; a counter, so two adds in one millisecond never collide

export function useEnvEditor() {
  const [rows, setRows] = useState<EnvRow[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [baseline, setBaseline] = useState("{}");
  const [baselineGroups, setBaselineGroups] = useState("{}");
  const [baselineLabels, setBaselineLabels] = useState("[]");

  const savedEnv = useMemo(() => parse(baseline), [baseline]);
  const savedGroups = useMemo(() => parse(baselineGroups), [baselineGroups]);

  const dirty = useMemo(
    () =>
      JSON.stringify(rowsToEnv(rows)) !== baseline ||
      JSON.stringify(rowsToGroups(rows)) !== baselineGroups ||
      JSON.stringify(cleanLabels(labels)) !== baselineLabels,
    [rows, baseline, baselineGroups, labels, baselineLabels],
  );
  const statuses = useMemo(() => keyStatuses(rows, savedEnv, savedGroups), [rows, savedEnv, savedGroups]);

  // Every group a key can be given: the registry plus the ones already in use.
  const groupChoices = useMemo(() => knownGroups(labels, rowsToGroups(rows)), [labels, rows]);
  const groupsInUse = useMemo(() => {
    const vars = rowsToEnv(rows);
    return Object.fromEntries(
      groupCounts(vars, rowsToGroups(rows))
        .filter((g) => g.group !== "default")
        .map((g) => [g.group, g.keys]),
    );
  }, [rows]);
  /** The group buttons above the key list: every group in use or registered, with how many keys each holds. */
  const groupTabs = useMemo(() => {
    const counts = new Map<string, number>([["default", 0]]);
    for (const g of groupChoices) counts.set(g, 0);
    for (const r of rows) {
      const g = r.group.trim().toLowerCase() || "default";
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    return [...counts].map(([group, keys]) => ({ group, keys }));
  }, [groupChoices, rows]);

  /** What the hub sent: these rows are the baseline. */
  const load = useCallback((env: Record<string, string>, groups: Record<string, string>, nextLabels: string[]) => {
    setRows(toRows(env, groups, { saved: true }));
    setBaseline(JSON.stringify(env));
    setBaselineGroups(JSON.stringify(rowsToGroups(toRows(env, groups))));
    setLabels(nextLabels);
    setBaselineLabels(JSON.stringify(cleanLabels(nextLabels)));
  }, []);

  /** What a save returned: the rows and the baseline both become it. */
  const markSaved = useCallback((saved: Saved) => {
    setRows(toRows(saved.env, saved.groups, { saved: true }));
    setBaseline(JSON.stringify(saved.env));
    setBaselineGroups(JSON.stringify(saved.groups));
    setLabels(saved.labels);
    setBaselineLabels(JSON.stringify(saved.labels));
  }, []);

  /** An older version as unsaved edits: the baseline stays what the hub holds now. */
  const loadDraft = useCallback((env: Record<string, string>, groups: Record<string, string>, nextLabels: string[]) => {
    setRows(toRows(env, groups));
    setLabels(nextLabels);
  }, []);

  /** Rows built from imported text (not from the hub), so they are compared with the baseline by key. */
  const applyEnv = useCallback((env: Record<string, string>, groups: Record<string, string>) => {
    setRows(toRows(env, groups));
  }, []);

  /** Appends an empty row and returns its id, so the caller can bring it into view. */
  const addRow = useCallback((group: string): string => {
    const id = `new-${++added}`;
    setRows((prev) => [...prev, { id, key: "", value: "", revealed: true, group }]);
    return id;
  }, []);
  const updateRow = useCallback((id: string, patch: Partial<EnvRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }, []);
  const removeRow = useCallback((id: string) => setRows((prev) => prev.filter((r) => r.id !== id)), []);
  const revert = useCallback(
    (id: string) => setRows((prev) => prev.map((r) => (r.id === id ? revertRow(r, savedEnv, savedGroups) : r))),
    [savedEnv, savedGroups],
  );
  const restore = useCallback(
    (key: string) => {
      const gone = statuses.removed.find((r) => r.key === key);
      if (!gone) return;
      setRows((prev) => {
        if (prev.some((r) => r.key.trim() === gone.key)) return prev; // already restored (double click)
        // back where its ghost was shown: before the first named row that sorts after it
        const at = prev.findIndex((r) => r.key.trim() && r.key.trim().localeCompare(gone.key) > 0);
        const row = restoreRow(gone);
        return at < 0 ? [...prev, row] : [...prev.slice(0, at), row, ...prev.slice(at)];
      });
    },
    [statuses.removed],
  );
  const clear = useCallback(() => {
    setRows([]);
    setBaseline("{}");
    setBaselineGroups("{}");
    setBaselineLabels("[]");
    setLabels([]);
  }, []);

  return {
    rows,
    labels,
    setLabels,
    savedEnv,
    savedGroups,
    dirty,
    statuses,
    groupChoices,
    groupsInUse,
    groupTabs,
    load,
    markSaved,
    loadDraft,
    applyEnv,
    addRow,
    updateRow,
    removeRow,
    revert,
    restore,
    clear,
  };
}

export type EnvEditor = ReturnType<typeof useEnvEditor>;
