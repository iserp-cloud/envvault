import type { Kysely } from "kysely";
import { effectiveCaps, hasCap, type AclCap, type AclLevel } from "@envvault/shared";
import { directOf } from "./direct-grant.js";
import type { Database as DbSchema } from "./schema.js";

export type AccessOverviewRow = {
  project: string;
  name: string;
  keyVersion: number;
  rotatePending: boolean;
  callerLevel: AclLevel;
  callerCaps: AclCap[];
  acl: Array<{ username: string; level: AclLevel; caps: AclCap[]; direct: { level: AclLevel; caps: AclCap[] } | null }>;
};

/**
 * Every environment in a workspace where `username` holds the key and may share or rotate: exactly the ones whose
 * access list they may see and change. Each comes with who has what.
 */
export async function listAccessOverview(db: Kysely<DbSchema>, tenantId: string, username: string): Promise<AccessOverviewRow[]> {
  const [envs, keys, acl] = await Promise.all([
    db.selectFrom("environments").select(["project_name", "name", "key_version", "rotate_pending"]).where("tenant_id", "=", tenantId).execute(),
    db.selectFrom("environment_keys").select(["project_name", "env_name"]).where("tenant_id", "=", tenantId).where("username", "=", username).execute(),
    db.selectFrom("environment_acl").selectAll().where("tenant_id", "=", tenantId).execute(),
  ]);
  const held = new Set(keys.map((k) => `${k.project_name}\0${k.env_name}`));
  const byEnv = new Map<string, typeof acl>();
  for (const a of acl) {
    const k = `${a.project_name}\0${a.env_name}`;
    byEnv.set(k, [...(byEnv.get(k) ?? []), a]);
  }
  const rows: AccessOverviewRow[] = [];
  for (const e of envs) {
    const k = `${e.project_name}\0${e.name}`;
    const list = byEnv.get(k) ?? [];
    const mine = list.find((a) => a.username === username);
    if (!held.has(k) || !mine) continue;
    if (!hasCap(mine.level, mine.caps, "share") && !hasCap(mine.level, mine.caps, "rotate")) continue;
    rows.push({
      project: e.project_name,
      name: e.name,
      keyVersion: e.key_version,
      rotatePending: Boolean(e.rotate_pending),
      callerLevel: mine.level,
      callerCaps: effectiveCaps(mine.level, mine.caps),
      acl: list.map((a) => ({ username: a.username, level: a.level, caps: effectiveCaps(a.level, a.caps), direct: directOf(a) })).sort((x, y) => x.username.localeCompare(y.username)),
    });
  }
  return rows.sort((a, b) => a.project.localeCompare(b.project) || a.name.localeCompare(b.name));
}
