/** One project of the sidebar tree after filtering. `envs` is null while the project's environments are not loaded. */
export type TreeRow<P, E> = { project: P; envs: readonly E[] | null; forcedOpen: boolean };

/**
 * What the sidebar shows for a filter. The query is a plain, case-insensitive substring (never a pattern).
 * A project whose own name matches keeps all of its environments; a project that only has matching environments
 * shows just those and is opened so they are visible. Order follows `projects`.
 */
export function filterTree<P extends { name: string }, E extends { name: string }>(
  projects: readonly P[],
  envsByProject: ReadonlyMap<string, readonly E[]>,
  query: string,
): TreeRow<P, E>[] {
  const needle = query.trim().toLowerCase();
  const rows: TreeRow<P, E>[] = [];
  for (const project of projects) {
    const envs = envsByProject.get(project.name) ?? null;
    if (!needle || project.name.toLowerCase().includes(needle)) {
      rows.push({ project, envs, forcedOpen: false });
      continue;
    }
    const matching = envs?.filter((e) => e.name.toLowerCase().includes(needle)) ?? [];
    if (matching.length) rows.push({ project, envs: matching, forcedOpen: true });
  }
  return rows;
}
