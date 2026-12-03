/**
 * `group` is empty for the default group. `savedKey` is the key this row had when it was loaded from (or saved to)
 * the hub; it lets an edited key name be told apart from a new key.
 */
export type EnvRow = { id: string; key: string; value: string; revealed: boolean; group: string; savedKey?: string };

/** `saved: true` marks the rows as exactly what the hub holds (after a load or a save); imports and drafts leave it off. */
export function toRows(
  env: Record<string, string>,
  groups: Record<string, string> = {},
  opts: { saved?: boolean } = {},
): EnvRow[] {
  return Object.keys(env)
    .sort()
    .map((key, i) => ({
      id: `${key}-${i}`,
      key,
      value: env[key] ?? "",
      revealed: false,
      group: groups[key] ?? "",
      ...(opts.saved ? { savedKey: key } : {}),
    }));
}

export function rowsToEnv(rows: EnvRow[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (!key) continue;
    env[key] = row.value;
  }
  return env;
}

/** The group of every key that is not in the default group, for keys that are present. */
export function rowsToGroups(rows: EnvRow[]): Record<string, string> {
  const groups: Record<string, string> = {};
  for (const row of rows) {
    const key = row.key.trim();
    const group = row.group.trim().toLowerCase();
    if (key && group && group !== "default") groups[key] = group;
  }
  return groups;
}

export function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}
