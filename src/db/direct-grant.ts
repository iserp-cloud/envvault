import { effectiveCaps, type AclCap, type AclLevel } from "@envvault/shared";

/*
 * `environment_acl.direct` records what was granted by hand, so removing someone from an access group takes
 * back only what the group added:
 *   NULL            all of the grant is direct (the default, and every grant made before groups existed)
 *   ""              groups gave all of it
 *   "level:cap,cap" the direct grant a group has since added to
 */
type Row = { level: AclLevel; caps: string; direct?: string | null };

/** The value to store when a grant is written over `existing`. */
export function directAfterGrant(existing: Row | undefined, viaGroup: boolean): string | null {
  if (!viaGroup) return null;
  if (!existing) return "";
  return existing.direct ?? `${existing.level}:${existing.caps}`;
}

/** The direct part of a stored row, or null when groups gave all of it. */
export function directOf(row: Row): { level: AclLevel; caps: AclCap[] } | null {
  if (row.direct === "") return null;
  const [level, caps] = row.direct == null ? [row.level, row.caps] : (row.direct.split(":") as [AclLevel, string]);
  return { level, caps: effectiveCaps(level, caps) };
}
