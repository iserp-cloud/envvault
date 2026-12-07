import { useMemo, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { saveAccessGroup, type Session, type TenantMeta } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useConfirm } from "@/components/ConfirmDialog";
import { useAccessOverview } from "@/hooks/useAccessOverview";
import { useGroups } from "@/hooks/useGroups";
import { cn } from "@/lib/utils";
import { hiddenEnvironments, type Group } from "@/lib/group-access";
import { Row, Table } from "@/components/layout/DataTable";
import { EmptyState, Page } from "@/components/layout/Page";
import { Notices } from "./AccessShell";
import { PermissionTable } from "./PermissionTable";
import { useSaveGroups } from "./useSaveGroups";
import { Surface } from "@/components/ui/card";

type Props = {
  session: Session;
  tenant: TenantMeta | undefined;
  id: string | null;
  onSelect: (id: string | null) => void;
  onAuthFailure: (e: unknown) => boolean | void;
};

export function GroupsPage({ session, tenant, id, onSelect, onAuthFailure }: Props) {
  const confirm = useConfirm();
  const { groups, error: groupsError, reload: reloadGroups } = useGroups(session, onAuthFailure);
  const { data: overview, error: overviewError, reload: reloadOverview } = useAccessOverview(session, onAuthFailure);
  const saver = useSaveGroups(session, overview, tenant?.ownerUsername ?? "", () => Promise.all([reloadGroups(), reloadOverview()]), onAuthFailure);
  const canEdit = tenant?.role === "owner" || tenant?.role === "admin";
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Group | null>(null); // set while editing
  const [tab, setTab] = useState<string | null>(null);

  const projects = useMemo(() => {
    const by = new Map<string, NonNullable<typeof overview>>();
    for (const e of overview ?? []) by.set(e.project, [...(by.get(e.project) ?? []), e]);
    return [...by];
  }, [overview]);
  const group = groups?.find((g) => g.id === id) ?? null;
  const shown = draft ?? group;
  const [search, setSearch] = useState("");
  const [onlyGranted, setOnlyGranted] = useState(false);
  const visible = projects.filter(([p]) => p.toLowerCase().includes(search.trim().toLowerCase()) && (!onlyGranted || Object.keys(shown?.permissions[p] ?? {}).length > 0));
  const project = projects.find(([p]) => p === tab) ?? visible[0] ?? projects[0];
  const granted = Object.values(shown?.permissions ?? {}).reduce((n, envs) => n + Object.keys(envs).length, 0);

  const owner = tenant?.ownerUsername;
  const people = (g: Group) => g.members.filter((m) => m !== owner); // the owner holds everything already
  const hidden = shown && overview ? hiddenEnvironments([shown], overview) : 0;

  async function create() {
    setCreateError(null);
    try {
      const made = await saveAccessGroup(session, { name: name.trim(), permissions: {}, members: [] });
      await reloadGroups();
      setCreating(false);
      setName("");
      onSelect(made.id);
      setDraft({ ...made }); // straight into editing the permissions
    } catch (e) {
      if (!onAuthFailure(e)) setCreateError(e instanceof Error ? e.message : "Could not create the group");
    }
  }

  async function saveDraft() {
    if (!draft || !groups) return;
    const ok = await saver.save(groups, groups.map((g) => (g.id === draft.id ? draft : g)));
    if (ok) setDraft(null);
  }

  async function remove(g: Group) {
    if (!groups) return;
    if (!(await confirm({ title: `Delete ${g.name}?`, description: "Its members lose the access it gave them. That re-keys the environments they leave.", confirmLabel: "Delete", destructive: true }))) return;
    if (await saver.save(groups, groups.filter((x) => x.id !== g.id))) onSelect(null);
  }

  const notices = <Notices errors={[groupsError, overviewError, saver.blocked]} progress={saver.progress} notice={saver.notice} failures={saver.failures} skipped={saver.skipped} waiting={canEdit ? saver.waiting(groups) : 0} onRetry={canEdit && groups ? () => void saver.save(groups, groups) : undefined} />;

  // ── one group ──
  if (id) {
    if (!groups || !overview) return <Page title="Group">{notices}<p className="text-sm text-muted-foreground">Loading…</p></Page>;
    if (!group || !shown) {
      return <Page title="Group">{notices}<p className="text-sm text-muted-foreground">This group no longer exists.</p><Button variant="outline" onClick={() => onSelect(null)}>Back to groups</Button></Page>;
    }
    const editing = draft !== null;
    return (
      <Page
        back={{ label: "All groups", onClick: () => { setDraft(null); onSelect(null); } }}
        title={shown.name}
        action={canEdit && (editing ? (
          <span className="flex gap-2">
            <Button variant="outline" disabled={saver.busy} onClick={() => { setDraft(null); saver.clear(); }}>Cancel</Button>
            <Button disabled={saver.busy} onClick={() => void saveDraft()}>Save</Button>
          </span>
        ) : (
          <span className="flex gap-2">
            <Button variant="outline" disabled={saver.busy} onClick={() => void remove(group)}><Trash2 className="size-4" /> Delete</Button>
            <Button disabled={saver.busy} onClick={() => { setDraft({ ...group }); saver.clear(); }}><Pencil className="size-4" /> Edit</Button>
          </span>
        ))}
      >
        {notices}
        {editing && (
          <label className="grid max-w-sm gap-1 text-sm font-medium">Name
            <Input value={shown.name} disabled={saver.busy} onChange={(e) => setDraft({ ...shown, name: e.target.value })} />
          </label>
        )}
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="text-muted-foreground">Members:</span>
          {people(group).length ? people(group).map((m) => <Badge key={m} variant="secondary">{m}</Badge>) : <span className="text-muted-foreground">none yet. Add this group to people from the Users page.</span>}
        </div>
        {hidden > 0 && (
          <p className="text-sm text-muted-foreground">
            This group {projects.length ? "also " : ""}names {hidden} environment{hidden === 1 ? "" : "s"} you can't manage (or that no longer exist{hidden === 1 ? "s" : ""}). {hidden === 1 ? "It is" : "They are"} not shown{canEdit ? `, and saving keeps ${hidden === 1 ? "it" : "them"}` : ""}.
          </p>
        )}
        {projects.length === 0 ? (
          canEdit && <p className="text-sm text-muted-foreground">There are no environments here that you can share, so there is nothing to give yet.</p>
        ) : (
          <div className="grid items-start gap-4 md:grid-cols-[17rem_1fr]">
            <Surface className="grid gap-2 p-3" role="complementary" aria-label="Projects">
              <div className="flex items-baseline justify-between">
                <h2 className="text-sm font-semibold">Projects</h2>
                <span className="text-xs text-muted-foreground">{granted} environment{granted === 1 ? "" : "s"} granted</span>
              </div>
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search projects" aria-label="Search projects" />
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="group" aria-label="Which projects">
                {([["All", false], ["Granted", true]] as const).map(([label, value]) => (
                  <button key={label} type="button" aria-pressed={onlyGranted === value} onClick={() => setOnlyGranted(value)}
                    className={cn("rounded-md py-1 text-xs font-medium", onlyGranted === value ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                    {label}
                  </button>
                ))}
              </div>
              <ul className="grid max-h-[60vh] gap-0.5 overflow-y-auto pr-1">
                {visible.map(([p, list]) => {
                  const n = list.filter((e) => (shown.permissions[p]?.[e.name] ?? []).length > 0).length;
                  return (
                    <li key={p}>
                      <button type="button" onClick={() => setTab(p)} aria-current={project?.[0] === p ? "true" : undefined}
                        className={cn("flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm", project?.[0] === p ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-muted")}>
                        <span className="truncate">{p}</span>
                        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs", n > 0 ? "bg-card text-foreground shadow-sm" : "bg-muted")}>{n}/{list.length}</span>
                      </button>
                    </li>
                  );
                })}
                {visible.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No project matches.</li>}
              </ul>
            </Surface>
            {project ? (
              <PermissionTable project={project[0]} envs={project[1]} value={shown.permissions} editing={editing} busy={saver.busy}
                onChange={(permissions) => setDraft({ ...shown, permissions })} />
            ) : <p className="text-sm text-muted-foreground">Pick a project.</p>}
          </div>
        )}
      </Page>
    );
  }

  // ── the list ──
  return (
    <Page title="Groups" description="Give several people the same access to environments in one step." action={canEdit && <Button onClick={() => { setCreating(true); setCreateError(null); }}><Plus className="size-4" /> Create group</Button>}>
      {notices}
      {!canEdit && <p className="text-sm text-muted-foreground">You see the groups you belong to. Only a workspace owner or admin can change them.</p>}
      {groups === null ? <p className="text-sm text-muted-foreground">Loading…</p> : groups.length === 0 ? (
        <EmptyState>{canEdit ? "No groups yet. A group gives its members the same access to several environments at once." : "You aren't in any group."}</EmptyState>
      ) : (
        <Table columns={[{ label: "Group" }, { label: "Environments", className: "w-36" }, { label: "People", className: "w-28" }]}>
          {groups.map((g) => {
            const envs = Object.values(g.permissions).reduce((n, p) => n + Object.keys(p).length, 0);
            return (
              <Row key={g.id} onOpen={() => onSelect(g.id)}>
                <td className="px-4 py-3 font-medium">{g.name}</td>
                <td className="px-4 py-3 text-muted-foreground">{envs}</td>
                <td className="px-4 py-3 text-muted-foreground">{people(g).length}</td>
              </Row>
            );
          })}
        </Table>
      )}
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) void create(); }} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Create group</DialogTitle>
              <DialogDescription>Name it, then choose what it gives on the next page.</DialogDescription>
            </DialogHeader>
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. backend-team" aria-label="Group name" />
            {createError && <p className="text-sm text-destructive">{createError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreating(false)}>Cancel</Button>
              <Button type="submit" disabled={!name.trim()}>Create</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
