import { useMemo, useState } from "react";
import { Pencil, UserMinus } from "lucide-react";
import { removeTenantMember, type Session, type TenantMember, type TenantMeta } from "@/api";
import { useConfirm } from "@/components/ConfirmDialog";
import { InviteMemberDialog } from "@/components/settings/InviteMemberDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAccessOverview } from "@/hooks/useAccessOverview";
import { useGroups } from "@/hooks/useGroups";
import { accessByProject, hiddenEnvironments } from "@/lib/group-access";
import { Row, Table } from "@/components/layout/DataTable";
import { EmptyState, Page } from "@/components/layout/Page";
import { Notices } from "./AccessShell";
import { UserAccess } from "./UserAccess";
import { UserGroups } from "./UserGroups";
import { useSaveGroups } from "./useSaveGroups";

type Props = {
  session: Session;
  tenant: TenantMeta | undefined;
  members: TenantMember[];
  /** Reload the member list after an invite or a removal. */
  onMembersChanged: () => Promise<unknown>;
  id: string | null;
  onSelect: (username: string | null) => void;
  onAuthFailure: (e: unknown) => boolean | void;
};

export function UsersPage({ session, tenant, members, onMembersChanged, id, onSelect, onAuthFailure }: Props) {
  const { groups, error: groupsError, reload: reloadGroups } = useGroups(session, onAuthFailure);
  const { data: overview, error: overviewError, reload: reloadOverview } = useAccessOverview(session, onAuthFailure);
  const saver = useSaveGroups(session, overview, tenant?.ownerUsername ?? "", () => Promise.all([reloadGroups(), reloadOverview()]), onAuthFailure);
  const canEdit = tenant?.role === "owner" || tenant?.role === "admin";
  const confirm = useConfirm();
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [picked, setPicked] = useState<Set<string> | null>(null); // group ids while editing
  const notices = <Notices errors={[groupsError, overviewError, saver.blocked]} progress={saver.progress} notice={saver.notice} failures={saver.failures} skipped={saver.skipped} waiting={canEdit ? saver.waiting(groups) : 0} onRetry={canEdit && groups ? () => void saver.save(groups, groups) : undefined} />;
  const said = message && <Alert variant={message.bad ? "destructive" : "default"}><AlertDescription>{message.text}</AlertDescription></Alert>;

  const canRemove = (m: TenantMember) =>
    canEdit && m.username !== tenant?.ownerUsername && m.username !== session.username && !(tenant?.role === "admin" && m.role === "admin");

  async function remove(member: TenantMember) {
    const pending = member.status === "pending";
    const ok = await confirm({
      title: pending ? `Revoke invite for ${member.username}?` : `Remove ${member.username}?`,
      description: pending ? undefined : "They lose access to this organization's projects.",
      confirmLabel: pending ? "Revoke invite" : "Remove member",
      destructive: true,
    });
    if (!ok) return;
    setRemoving(true);
    setMessage(null);
    try {
      const result = await removeTenantMember(session, session.activeTenantId, member.username);
      await Promise.all([onMembersChanged(), reloadGroups(), reloadOverview()]);
      setMessage(
        result.notRotated.length > 0
          ? { bad: true, text: `Removed ${member.username}, but could not rotate keys for: ${result.notRotated.join(", ")}. Ask someone with manage access to revoke and re-grant those environments.` }
          : { text: result.wasPending ? `Revoked invite for ${member.username}` : result.rotated > 0 ? `Removed ${member.username} and rotated ${result.rotated} environment key(s)` : `Removed ${member.username}` },
      );
      onSelect(null);
    } catch (err) {
      if (!onAuthFailure(err)) setMessage({ bad: true, text: err instanceof Error ? err.message : "Remove failed" });
    } finally {
      setRemoving(false);
    }
  }
  const person = members.filter((m) => m.username !== tenant?.ownerUsername).find((m) => m.username === id) ?? null;
  const mine = useMemo(() => (groups ?? []).filter((g) => id && g.members.includes(id)), [groups, id]);
  // While editing, the table shows what the ticked groups would give.
  const projects = useMemo(() => {
    if (!id || !groups || !overview) return null;
    const shown = picked
      ? groups.map((g) => ({ ...g, members: picked.has(g.id) ? [id] : [] }))
      : groups;
    return accessByProject(id, shown, overview);
  }, [id, groups, overview, picked]);

  const hidden = overview ? hiddenEnvironments(picked ? (groups ?? []).filter((g) => picked.has(g.id)) : mine, overview) : 0;
  // The owner holds every environment, so there is nothing to manage for them here.
  const others = members.filter((m) => m.username !== tenant?.ownerUsername);

  async function save() {
    if (!groups || !id || !picked) return;
    const after = groups.map((g) => {
      const has = g.members.includes(id);
      const want = picked.has(g.id);
      return has === want ? g : { ...g, members: want ? [...g.members, id] : g.members.filter((m) => m !== id) };
    });
    if (await saver.save(groups, after)) setPicked(null);
  }

  if (id) {
    if (!person) return <Page title="User">{notices}<p className="text-sm text-muted-foreground">This person is not in the workspace.</p><Button variant="outline" onClick={() => onSelect(null)}>Back to users</Button></Page>;
    const editing = picked !== null;
    return (
      <Page
        back={{ label: "All users", onClick: () => { setPicked(null); onSelect(null); } }}
        title={person.username}
        media={<span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-sm font-semibold uppercase text-accent-foreground">{person.username.slice(0, 2)}</span>}
        description={
          <span className="flex items-center gap-2">
            <span className="capitalize">{person.role}</span>
            <Badge variant={person.status === "pending" ? "outline" : "success"}>{person.status === "pending" ? "Invite pending" : "Active"}</Badge>
          </span>
        }
        action={canEdit && groups && (editing ? (
          <span className="flex gap-2">
            <Button variant="outline" disabled={saver.busy} onClick={() => { setPicked(null); saver.clear(); }}>Cancel</Button>
            <Button disabled={saver.busy} onClick={() => void save()}>Save</Button>
          </span>
        ) : (
          <span className="flex gap-2">
            {canRemove(person) && <Button variant="outline" className="text-destructive hover:text-destructive" disabled={removing || saver.busy} onClick={() => void remove(person)}><UserMinus className="size-4" /> {person.status === "pending" ? "Revoke invite" : "Remove"}</Button>}
            <Button disabled={saver.busy || removing} onClick={() => { setPicked(new Set(mine.map((g) => g.id))); saver.clear(); }}><Pencil className="size-4" /> Edit</Button>
          </span>
        ))}
      >
        {said}
        {notices}
        {/* The server sends a member only their own groups, so for anyone else "no groups" would be a guess. */}
        {!canEdit && person.username !== session.username ? (
          <p className="text-sm text-muted-foreground">Only a workspace owner or admin can see other people's groups and access.</p>
        ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <UserGroups
            groups={groups}
            username={person.username}
            picked={picked}
            canEdit={canEdit}
            busy={saver.busy}
            onToggle={(gid, on) => setPicked((set) => { const next = new Set(set); if (on) next.add(gid); else next.delete(gid); return next; })}
          />
          {projects ? <UserAccess key={person.username} projects={projects} preview={editing} hidden={hidden} /> : <p className="text-sm text-muted-foreground">Loading access…</p>}
        </div>
        )}
      </Page>
    );
  }

  return (
    <Page
      title="Users"
      description={canEdit ? "People you share this workspace with. Open one to choose their groups." : "People you share this workspace with."}
      action={canEdit && <InviteMemberDialog session={session} onAuthFailure={onAuthFailure} onInvited={async (name) => { await onMembersChanged(); setMessage({ text: `Invited ${name}` }); }} />}
    >
      {said}
      {notices}
      {others.length === 0 ? <EmptyState>No one else is in this workspace yet.</EmptyState> : (
      <Table columns={[{ label: "User" }, { label: "Role", className: "w-28" }, { label: "Status", className: "w-28" }, ...(canEdit ? [{ label: "Groups" }] : [])]}>
        {others.map((m) => {
          const theirs = (groups ?? []).filter((g) => g.members.includes(m.username));
          return (
            <Row key={m.username} onOpen={() => onSelect(m.username)}>
              <td className="px-4 py-3 font-medium">{m.username}</td>
              <td className="px-4 py-3 capitalize text-muted-foreground">{m.role}</td>
              <td className="px-4 py-3">{m.status === "pending" ? <Badge variant="outline">Pending</Badge> : <span className="text-muted-foreground">Active</span>}</td>
              {canEdit && <td className="px-4 py-3">
                {groups === null ? null : theirs.length ? <div className="flex flex-wrap gap-1">{theirs.map((g) => <Badge key={g.id} variant="secondary">{g.name}</Badge>)}</div> : <span className="text-muted-foreground">None</span>}
              </td>}
            </Row>
          );
        })}
      </Table>
      )}
    </Page>
  );
}
