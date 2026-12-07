import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { recordAudit } from "../../audit.js";
import { deleteAccessGroup, getAccessGroup, listAccessGroups, saveAccessGroup, type AccessGroup } from "../../db/access-groups.js";
import { listAccessOverview } from "../../db/access-overview.js";
import { getTenantMember } from "../../db/store.js";
import { AuthedContext, authed, dbOf, requireActiveMember, requireHuman } from "../base.js";

const TenantInput = z.object({ tenantId: z.string().min(1) });

const GroupInput = TenantInput.extend({
  id: z.string().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(60),
  permissions: z.record(z.string().max(200), z.record(z.string().max(200), z.array(z.string().max(20)).max(10))).default({}),
  members: z.array(z.string().trim().min(1).max(64)).max(500).default([]),
});

/** Who may see who has access to what: environments they hold the key for and may share or re-key. */
export const accessOverview = authed.input(TenantInput).handler(async ({ input, context }) => {
  const username = requireHuman((context as AuthedContext).auth);
  const db = dbOf(context);
  await requireActiveMember(db, input.tenantId, username);
  return listAccessOverview(db, input.tenantId, username);
});

/** Owners and admins see every group, since they edit them; a member sees only the groups they are in. */
export const accessGroupsList = authed.input(TenantInput).handler(async ({ input, context }) => {
  const username = requireHuman((context as AuthedContext).auth);
  const db = dbOf(context);
  const { role } = await requireActiveMember(db, input.tenantId, username);
  const groups = await listAccessGroups(db, input.tenantId);
  return role === "owner" || role === "admin" ? groups : groups.filter((g) => g.members.includes(username));
});

async function requireOwnerOrAdmin(context: unknown, tenantId: string) {
  const username = requireHuman((context as AuthedContext).auth);
  const m = await requireActiveMember(dbOf(context as AuthedContext), tenantId, username);
  if (m.role !== "owner" && m.role !== "admin") {
    throw new ORPCError("FORBIDDEN", { message: "Only a workspace owner or admin can change groups" });
  }
  return username;
}

export const accessGroupsSave = authed.input(GroupInput).handler(async ({ input, context }): Promise<AccessGroup> => {
  const actor = await requireOwnerOrAdmin(context, input.tenantId);
  const db = dbOf(context);
  const existing = await listAccessGroups(db, input.tenantId);
  if (input.id && !existing.some((g) => g.id === input.id)) throw new ORPCError("NOT_FOUND", { message: "Group not found" });
  if (existing.some((g) => g.id !== input.id && g.name.toLowerCase() === input.name.toLowerCase())) {
    throw new ORPCError("CONFLICT", { message: "A group with this name already exists" });
  }
  const members = [...new Set(input.members.map((m) => m.toLowerCase()))];
  for (const m of members) {
    const row = await getTenantMember(db, input.tenantId, m);
    if (!row) throw new ORPCError("BAD_REQUEST", { message: `${m} is not a member of this workspace` });
  }
  const saved = await saveAccessGroup(db, input.tenantId, { id: input.id, name: input.name, permissions: input.permissions, members });
  await recordAudit(context, { actor, action: input.id ? "group.update" : "group.create", tenantId: input.tenantId, target: saved.name });
  return saved;
});

export const accessGroupsDelete = authed.input(TenantInput.extend({ id: z.string().min(1).max(64) })).handler(async ({ input, context }) => {
  const actor = await requireOwnerOrAdmin(context, input.tenantId);
  const db = dbOf(context);
  const group = await getAccessGroup(db, input.tenantId, input.id);
  if (!group) throw new ORPCError("NOT_FOUND", { message: "Group not found" });
  await deleteAccessGroup(db, input.tenantId, input.id);
  await recordAudit(context, { actor, action: "group.delete", tenantId: input.tenantId, target: group.name });
  return { ok: true as const };
});
