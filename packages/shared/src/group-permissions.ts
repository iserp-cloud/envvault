import { normalizeGrant, type AclCap, type AclLevel } from "./access.js";

/** What a group can give on one environment. `update` is the write level, `delete` the delete capability. */
export const PERMISSIONS = ["read", "update", "delete"] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** project → environment → permissions. An environment with none is left out. */
export type GroupPermissions = Record<string, Record<string, Permission[]>>;

export type Grant = { level: AclLevel; caps: AclCap[] };

const canonical = (list: readonly string[]): Permission[] => PERMISSIONS.filter((p) => list.includes(p));

/** The vault grant for a set of checkboxes: update is write (which reads), delete is a capability on top. */
export function grantFor(perms: readonly Permission[]): Grant | null {
  if (!perms.length) return null;
  const level: AclLevel = perms.includes("update") ? "write" : "read";
  return normalizeGrant(level, perms.includes("delete") ? ["delete"] : []);
}

const RANK: Record<AclLevel, number> = { read: 1, write: 2, manage: 3 };

/** A person in several groups gets the most generous grant: the highest level and every capability. */
export function mergeGrants(grants: readonly (Grant | null)[]): Grant | null {
  let level: AclLevel | null = null;
  const caps = new Set<AclCap>();
  for (const g of grants) {
    if (!g) continue;
    if (!level || RANK[g.level] > RANK[level]) level = g.level;
    for (const c of g.caps) caps.add(c);
  }
  return level ? normalizeGrant(level, [...caps]) : null;
}

/** Tick or untick one box. Update and delete need read, so ticking them ticks it and unticking read clears them. */
export function setPermission(perms: readonly Permission[], perm: Permission, on: boolean): Permission[] {
  const next = new Set<string>(perms);
  if (on) {
    next.add(perm);
    next.add("read");
  } else if (perm === "read") {
    next.clear();
  } else {
    next.delete(perm);
  }
  return canonical([...next]);
}

/** Clean what a client sent: known permissions only, in order, and no empty environments or projects. */
export function sanitizePermissions(input: unknown): GroupPermissions {
  const out: GroupPermissions = {};
  if (!input || typeof input !== "object") return out;
  for (const [project, envs] of Object.entries(input as Record<string, unknown>)) {
    if (!envs || typeof envs !== "object") continue;
    for (const [env, list] of Object.entries(envs as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const perms = canonical(list.filter((x): x is string => typeof x === "string"));
      if (!perms.length) continue;
      (out[project] ??= {})[env] = perms;
    }
  }
  return out;
}
