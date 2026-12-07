import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import { sanitizePermissions, type GroupPermissions } from "@envvault/shared";
import type { Database as DbSchema } from "./schema.js";

export type AccessGroup = { id: string; name: string; permissions: GroupPermissions; members: string[] };
export type AccessGroupInput = { id?: string; name: string; permissions: unknown; members: string[] };

function parse(row: { id: string; name: string; permissions: string; members: string }): AccessGroup {
  const json = (text: string): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  const members = json(row.members);
  return {
    id: row.id,
    name: row.name,
    permissions: sanitizePermissions(json(row.permissions)),
    members: Array.isArray(members) ? members.filter((m): m is string => typeof m === "string") : [],
  };
}

export async function listAccessGroups(db: Kysely<DbSchema>, tenantId: string): Promise<AccessGroup[]> {
  const rows = await db.selectFrom("access_groups").selectAll().where("tenant_id", "=", tenantId).orderBy("name").execute();
  return rows.map(parse);
}

export async function getAccessGroup(db: Kysely<DbSchema>, tenantId: string, id: string): Promise<AccessGroup | null> {
  const row = await db.selectFrom("access_groups").selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).executeTakeFirst();
  return row ? parse(row) : null;
}

/** Create a group, or replace the one with `input.id`. Returns the stored group. */
export async function saveAccessGroup(db: Kysely<DbSchema>, tenantId: string, input: AccessGroupInput): Promise<AccessGroup> {
  const group: AccessGroup = {
    id: input.id ?? randomUUID(),
    name: input.name,
    permissions: sanitizePermissions(input.permissions),
    members: [...new Set(input.members)],
  };
  const values = { name: group.name, permissions: JSON.stringify(group.permissions), members: JSON.stringify(group.members), updated_at: new Date().toISOString() };
  if (input.id) {
    const done = await db.updateTable("access_groups").set(values).where("tenant_id", "=", tenantId).where("id", "=", group.id).executeTakeFirst();
    if (Number(done.numUpdatedRows) > 0) return group;
  }
  await db.insertInto("access_groups").values({ id: group.id, tenant_id: tenantId, ...values }).execute();
  return group;
}

export async function deleteAccessGroup(db: Kysely<DbSchema>, tenantId: string, id: string): Promise<boolean> {
  const done = await db.deleteFrom("access_groups").where("tenant_id", "=", tenantId).where("id", "=", id).executeTakeFirst();
  return Number(done.numDeletedRows) > 0;
}

/** Take someone who has left the workspace out of its groups, or the next save would name a stranger. */
export async function removeFromAccessGroups(db: Kysely<DbSchema>, tenantId: string, username: string): Promise<void> {
  for (const g of await listAccessGroups(db, tenantId)) {
    if (!g.members.includes(username)) continue;
    await saveAccessGroup(db, tenantId, { ...g, members: g.members.filter((m) => m !== username) });
  }
}
