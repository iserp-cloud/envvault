/**
 * Store the groups, then change access. In that order a rejected group (a name already taken) changes nobody's
 * access, and anything left unapplied shows up as a difference between the stored groups and real access.
 */
export async function commitSave<R>(writes: ReadonlyArray<() => Promise<unknown>>, apply: () => Promise<R>): Promise<R> {
  for (const write of writes) await write();
  return apply();
}
