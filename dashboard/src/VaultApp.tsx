import { useEffect, useRef, useState } from "react";
import {
  Boxes,
  Copy,
  Ellipsis,
  History,
  FolderOpen,
  Menu,
  Plus,
  Settings,
  Tags,
  Trash2,
  Upload,
} from "lucide-react";
import {
  createEnvironment,
  createProject,
  deleteEnvironment,
  deleteProject,
  getEnv,
  listEnvironmentAccess,
  listEnvironments,
  listInvites,
  listProjects,
  listTenantMembers,
  listTenants,
  resetKeyPins,
  rotateEnvironmentNow,
  saveEnv,
  saveSession,
  type AccessEntry,
  type EnvMeta,
  type ProjectMeta,
  type Session,
  type TenantInvite,
  type TenantMember,
  type TenantMeta,
} from "@/api";
import { cleanLabels, describeAccess, hasCap, levelAtLeast, validateGroupName } from "@envvault/shared";
import { useEnvEditor } from "@/hooks/useEnvEditor";
import { ChangeSummary } from "@/components/keys/ChangeSummary";
import { ImportPanel } from "@/components/keys/ImportPanel";
import { KeyTable } from "@/components/keys/KeyTable";
import { KeyToolbar, type StatusFilter } from "@/components/keys/KeyToolbar";
import { CommandPalette } from "@/components/palette/CommandPalette";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { useProjectEnvironments } from "@/hooks/useProjectEnvironments";
import { GroupRegistry } from "@/components/GroupRegistry";
import { Page } from "@/components/layout/Page";
import { ActivityLog } from "@/components/ActivityLog";
import { GeneralSettings } from "@/components/settings/GeneralSettings";
import { ServerInvites } from "@/components/settings/ServerInvites";
import { ServerUsers } from "@/components/settings/ServerUsers";
import { ServiceTokens } from "@/components/ServiceTokens";
import { Sessions } from "@/components/Sessions";
import { GroupsPage } from "@/components/access/GroupsPage";
import { UsersPage } from "@/components/access/UsersPage";
import { RecoveryKeyPanel } from "@/components/RecoveryKeyPanel";
import { Logo } from "@/components/Logo";
import { EnvHistory } from "@/components/EnvHistory";
import { EnvironmentCombobox } from "@/components/EnvironmentCombobox";
import { KubernetesLinks } from "@/components/KubernetesLinks";
import { InvitesBanner } from "@/components/InvitesBanner";
import { PasswordDialog } from "@/components/PasswordDialog";
import { RecoveryKeyDialog } from "@/components/RecoveryKeyDialog";
import { ProjectVisibility } from "@/components/ProjectVisibility";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { isUnauthorized } from "@/lib/auth-errors";
import { useLivePolling } from "@/lib/live";
import { formatRoute, parseRoute, type AppPage, type ProjectPane } from "@/lib/route";
import { formatDate, rowsToEnv, rowsToGroups, type EnvRow } from "@/lib/env-rows";
import {
  detectAndParseImport,
  serializeEnvExport,
  serializeJsonExport,
  type ImportFormat,
} from "./env-import";
import { useConfirm } from "@/components/ConfirmDialog";


type Props = {
  session: Session;
  onLock: () => void;
  onSignOut: () => void;
  onSessionUpdate: (session: Session) => void;
  onAuthFailure: () => void;
};

/** Keep the previous value (so React skips the re-render and dependent effects) when equal. */
function unchanged<T>(prev: T, next: T): T {
  return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
}

export function VaultApp({ session, onLock, onSignOut, onSessionUpdate, onAuthFailure }: Props) {
  const confirm = useConfirm();
  // Where you were before a refresh, from the URL hash (see lib/route.ts).
  const [start] = useState(() => parseRoute(window.location.hash));
  const [page, setPage] = useState<AppPage>(start.page);
  // The open group or person on the Groups / Users pages.
  const [routeId, setRouteId] = useState<string | null>(start.id);
  const [projectPane, setProjectPane] = useState<ProjectPane>(start.pane);
  // The panel is reset when a different environment is opened, not when the same one reloads (a refresh keeps
  // the panel the URL named).
  const loadSeq = useRef(0);
  const loadedEnvKey = useRef<string | null>(start.project && start.env ? `${start.project}\0${start.env}` : null);
  const [tenants, setTenants] = useState<TenantMeta[]>([]);
  const [invites, setInvites] = useState<TenantInvite[]>([]);
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [selected, setSelected] = useState<string | null>(start.project);
  const [environments, setEnvironments] = useState<EnvMeta[]>([]);
  const [selectedEnv, setSelectedEnv] = useState<string | null>(start.env);
  const [envDek, setEnvDek] = useState<string | null>(null);
  const [accessLevel, setAccessLevel] = useState<"read" | "write" | "manage">("read");
  const [accessCaps, setAccessCaps] = useState("");
  const [projectCanManage, setProjectCanManage] = useState(false);
  const editor = useEnvEditor();
  const { rows, labels, savedEnv, dirty, groupChoices, groupsInUse, groupTabs } = editor;
  /** Which group the key list shows: "" for all of them. */
  const [groupFilter, setGroupFilter] = useState("");
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [keySearch, setKeySearch] = useState("");
  /** The row just added with Add key, which the table scrolls to. */
  const [focusId, setFocusId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importHint, setImportHint] = useState<string | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  /** Label for the next save, set when a draft was restored from an older version. */
  const [pendingNote, setPendingNote] = useState<string | null>(null);
  const [members, setMembers] = useState<TenantMember[]>([]);
  const [accessList, setAccessList] = useState<AccessEntry[]>([]);
  const [newEnvName, setNewEnvName] = useState("");
  const [envDialogOpen, setEnvDialogOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [newRecoveryKey, setNewRecoveryKey] = useState<string | null>(null);
  const [recoveryDialogOpen, setRecoveryDialogOpen] = useState(false);

  const knownInvites = useRef<Set<string> | null>(null);
  const projectsJson = useRef("");
  const skipEnvReload = useRef(false);
  const selectedRef = useRef<string | null>(null);
  /** An environment chosen in the sidebar for a project that is still loading its environments. */
  const wantedEnv = useRef<{ project: string; env: string } | null>(null);
  const projectEnvs = useProjectEnvironments({ session, tenantId: session.activeTenantId, onAuthFailure });
  selectedRef.current = selected;

  // a filter on a group that has gone (no keys, not registered) shows everything again
  const activeFilter = groupTabs.some((t) => t.group === groupFilter) ? groupFilter : "";
  const canWrite = accessLevel === "write" || accessLevel === "manage";
  const canShareEnv = hasCap(accessLevel, accessCaps, "share");
  const canRotateEnv = hasCap(accessLevel, accessCaps, "rotate");
  const canLinkEnv = hasCap(accessLevel, accessCaps, "kubernetes");
  const canRemoveFromEnv = hasCap(accessLevel, accessCaps, "delete");
  /** The access pane is for anyone who may share or re-key; each action inside checks its own. */
  const canManageEnv = canShareEnv || canRotateEnv;
  const canDeleteEnv = canRemoveFromEnv && environments.length > 1;
  const activeTenant = tenants.find((t) => t.id === session.activeTenantId);
  const isOrg = activeTenant?.kind === "org";
  /** For code that has a thrown error in hand: sign out only when the hub really rejected our token. */
  const onAuthError = (err: unknown): boolean => {
    if (!isUnauthorized(err)) return false;
    onAuthFailure();
    return true;
  };
  const canCreateProject =
    activeTenant?.role === "owner" || activeTenant?.role === "admin";

  /** `notify`: this is a background poll, so announce invitations we haven't seen before. */
  async function refreshTenants(notify = false) {
    const [list, pending] = await Promise.all([
      listTenants(session),
      listInvites(session),
    ]);
    setTenants((prev) => unchanged(prev, list));
    setInvites((prev) => unchanged(prev, pending));
    const known = knownInvites.current;
    if (notify && known) {
      const fresh = pending.filter((i) => !known.has(i.id));
      if (fresh.length > 0) {
        setStatus(
          fresh.length === 1
            ? `New invitation to ${fresh[0]!.name}`
            : `${fresh.length} new invitations`,
        );
      }
    }
    knownInvites.current = new Set(pending.map((i) => i.id));
    if (!list.some((t) => t.id === session.activeTenantId) && list[0]) {
      const next = { ...session, activeTenantId: list[0].id };
      saveSession(next);
      onSessionUpdate(next);
    }
    return list;
  }

  async function refreshMembers(tenantId = session.activeTenantId) {
    try {
      const m = await listTenantMembers(session, tenantId);
      setMembers(m);
      return m;
    } catch {
      setMembers([]);
      return [];
    }
  }

  async function refreshProjects(prefer?: string) {
    const list = await listProjects(session);
    projectsJson.current = JSON.stringify(list);
    setProjects(list);
    const next =
      prefer && list.some((p) => p.name === prefer)
        ? prefer
        : selected && list.some((p) => p.name === selected)
          ? selected
          : (list[0]?.name ?? null);
    setSelected(next);
    return next;
  }

  async function refreshEnvironments(projectName: string, prefer?: string) {
    const token = projectEnvs.claim(projectName); // the sidebar need not fetch this list too
    let list: EnvMeta[];
    try {
      list = await listEnvironments(session, projectName);
    } catch (err) {
      projectEnvs.release(projectName);
      throw err;
    }
    projectEnvs.store(projectName, list, token);
    // The user moved on to another project while this was loading: its list is not for the open one.
    if (selectedRef.current !== projectName) return { list, selected: null };
    setEnvironments(list);
    if (!prefer && wantedEnv.current?.project === projectName) prefer = wantedEnv.current.env;
    wantedEnv.current = null;
    const meta = projects.find((p) => p.name === projectName);
    setProjectCanManage(Boolean(meta?.canManage));
    const next =
      prefer && list.some((e) => e.name === prefer)
        ? prefer
        : selectedEnv && list.some((e) => e.name === selectedEnv)
          ? selectedEnv
          : (list[0]?.name ?? null);
    setSelectedEnv(next);
    return { list, selected: next };
  }

  async function loadEnv(
    projectName: string,
    envName: string,
    dek: string,
    level: EnvMeta["level"],
    caps: string,
  ) {
    const mine = ++loadSeq.current;
    const superseded = () => mine !== loadSeq.current; // a newer load (or a clear) happened meanwhile
    setBusy(true);
    setError(null);
    try {
      const envData = await getEnv(session, projectName, envName, dek);
      if (superseded()) return;
      editor.load(envData.env, envData.groups, envData.labels);
      setGroupsOpen(false);
      setUpdatedAt(envData.updatedAt);
      setEnvDek(dek);
      setAccessLevel(level);
      setAccessCaps(caps);
      setStatus(null);
      setImportOpen(false);
      setImportText("");
      setImportHint(null);
      setPendingNote(null);
      const envKey = `${projectName}\0${envName}`;
      if (loadedEnvKey.current !== envKey) setProjectPane("env");
      loadedEnvKey.current = envKey;
      if (hasCap(level, caps, "share") || hasCap(level, caps, "rotate")) {
        const access = await listEnvironmentAccess(session, projectName, envName);
        if (!superseded()) setAccessList(access);
      } else {
        setAccessList([]);
      }
    } catch (err) {
      if (superseded()) return;
      if (isUnauthorized(err)) {
        onAuthFailure();
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load environment");
    } finally {
      if (!superseded()) setBusy(false);
    }
  }

  /**
   * Background refresh: pick up invitations, accepted invites and newly shared projects
   * without a reload. It must never disturb what the user is doing, so it only writes state
   * that actually changed and never reloads (or resets) the open environment.
   */
  async function pollOnce() {
    const [list, members] = await Promise.all([
      listProjects(session),
      // Unlike refreshMembers, a failed poll keeps what's on screen instead of blanking it.
      listTenantMembers(session, session.activeTenantId).catch((err) => {
        if (isUnauthorized(err)) throw err;
        return null;
      }),
      refreshTenants(true),
    ]).then(([l, m]) => [l, m] as const);
    if (members) setMembers((prev) => unchanged(prev, members));

    const json = JSON.stringify(list);
    if (json === projectsJson.current) return;
    projectsJson.current = json;
    projectEnvs.invalidate(); // another project may have gained or lost environments; the tree reloads what it shows
    const cur = selectedRef.current;
    const needsSelection = cur === null ? list.length > 0 : !list.some((p) => p.name === cur);
    // Same project still selected: refresh the list quietly, leave the editor alone.
    if (!needsSelection) {
      skipEnvReload.current = true;
      setProjectCanManage(Boolean(list.find((p) => p.name === cur)?.canManage));
    }
    setProjects(list);
    if (needsSelection) setSelected(list[0]?.name ?? null);
  }

  useLivePolling(async () => {
    try {
      await pollOnce();
    } catch (err) {
      if (isUnauthorized(err)) onAuthFailure();
      // Anything else (offline, a blip) is retried on the next tick.
    }
  }, 10_000);

  useEffect(() => {
    Promise.all([refreshTenants(), refreshProjects()])
      .then(async () => {
        await refreshMembers();
      })
      .catch((err) => {
        if (isUnauthorized(err)) {
          onAuthFailure();
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load vault");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.activeTenantId]);

  useEffect(() => {
    // A background poll refreshed the project list only: don't reload the open environment.
    if (skipEnvReload.current) {
      skipEnvReload.current = false;
      return;
    }
    if (selected) {
      void refreshEnvironments(selected).catch((err) => {
        if (isUnauthorized(err)) {
          onAuthFailure();
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load environments");
      });
    } else {
      setEnvironments([]);
      setSelectedEnv(null);
      editor.clear();
      setUpdatedAt(null);
      setEnvDek(null);
      setProjectPane("env");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, projects]);

  useEffect(() => {
    if (selected && selectedEnv) {
      const meta = environments.find((e) => e.name === selectedEnv);
      if (meta?.envDek) {
        void loadEnv(selected, selectedEnv, meta.envDek, meta.level, meta.caps);
      } else {
        // an environment this project's list does not have: never leave the previous one's keys on screen
        loadSeq.current++;
        editor.clear();
        setUpdatedAt(null);
        setEnvDek(null);
        setAccessLevel("read");
      }
    } else {
      loadSeq.current++;
      editor.clear();
      setUpdatedAt(null);
      setEnvDek(null);
      setAccessLevel("read");
      setProjectPane("env");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, selectedEnv, environments]);

  // Keep the URL in step with where you are, without adding history entries.
  useEffect(() => {
    const hash = formatRoute({ page, project: selected, env: selectedEnv, pane: projectPane, id: routeId });
    if (window.location.hash !== hash) window.history.replaceState(null, "", hash);
  }, [page, selected, selectedEnv, projectPane, routeId]);

  async function onSwitchTenant(tenantId: string) {
    const next = { ...session, activeTenantId: tenantId };
    saveSession(next);
    onSessionUpdate(next);
    setProjects([]); // the old workspace's projects must not be shown (or used to prune saved state) in the new one
    setSelected(null);
    setSelectedEnv(null);
    setPage("projects");
  }

  /** Create a project and open it. Errors go back to the New project dialog, which shows them. */
  async function onCreate(name: string) {
    setBusy(true);
    setError(null);
    try {
      const { project } = await createProject(session, name);
      await refreshProjects(project.name);
    } finally {
      setBusy(false);
    }
  }

  /** Open an environment from the sidebar tree, switching project first when it is another one. */
  async function onOpenEnv(project: string, env: string) {
    const here = selected === project && selectedEnv === env;
    if (dirty && !here) {
      const ok = await confirm({
        title: "Discard your unsaved edits?",
        description: `Opening ${project} / ${env} replaces the keys you are editing.`,
        confirmLabel: "Discard edits",
        destructive: true,
      });
      if (!ok) return;
    }
    if (wantedEnv.current?.project === project) {
      // that project's list is still on its way (and `environments` is still another project's): just change the target
      wantedEnv.current = { project, env };
    } else if (selected !== project) {
      // The project's environments load next; the effect picks `env` from them (see wantedEnv).
      wantedEnv.current = { project, env };
      setSelected(project);
      setSelectedEnv(null);
    } else if (environments.some((e) => e.name === env)) {
      setSelectedEnv(env);
    } else {
      // The tree knows an environment this editor has not loaded yet (created elsewhere): load the list first,
      // so the table never shows another environment's keys under this name.
      void refreshEnvironments(project, env).catch((err) => {
        if (isUnauthorized(err)) onAuthFailure();
        else setError(err instanceof Error ? err.message : "Failed to load environments");
      });
    }
    setPage("projects");
    setProjectPane("env");
    setSidebarOpen(false);
  }

  async function onResetTrustedKeys() {
    const ok = await confirm({
      title: "Reset trusted keys?",
      description:
        "Every remembered public key for this server is forgotten. You'll be asked to verify fingerprints again the next time you share.",
      confirmLabel: "Reset keys",
      destructive: true,
    });
    if (!ok) return;
    resetKeyPins();
    setStatus("Trusted keys reset");
  }

  async function onCreateEnvironment() {
    const name = newEnvName.trim();
    if (!selected || !name) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createEnvironment(session, selected, name);
      setNewEnvName("");
      setEnvDialogOpen(false);
      await refreshEnvironments(selected, created.name);
      setStatus(`Created environment "${created.name}"`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Create environment failed");
    } finally {
      setBusy(false);
    }
  }

  async function onSave() {
    if (!selected || !selectedEnv || !envDek || !canWrite) return;
    setBusy(true);
    setError(null);
    try {
      const env = rowsToEnv(rows);
      const groups = rowsToGroups(rows);
      const bad = Object.values(groups).map(validateGroupName).find((m) => m !== null);
      if (bad) throw new Error(bad);
      const saved = await saveEnv(session, selected, selectedEnv, env, { groups, labels }, envDek, updatedAt, pendingNote ?? undefined);
      setPendingNote(null);
      editor.markSaved(saved);
      setUpdatedAt(saved.updatedAt);
      setStatus("Saved");
      await refreshProjects(selected);
      await refreshEnvironments(selected, selectedEnv);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  /** Load an older version into the editor as an unsaved draft (saving it adds a new version). */
  async function onRestoreVersion(env: Record<string, string>, grouping: { groups: Record<string, string>; labels: string[] }, version: number) {
    if (dirty) {
      const ok = await confirm({
        title: "Replace your unsaved edits?",
        description: `Version ${version} will be loaded into the editor instead.`,
        confirmLabel: "Replace edits",
        destructive: true,
      });
      if (!ok) return;
    }
    editor.loadDraft(env, grouping.groups, grouping.labels);
    setPendingNote(`Restored from v${version}`);
    setProjectPane("env");
    setStatus(null);
    setError(null);
  }

  async function onDeleteEnvironment() {
    if (!selected || !selectedEnv || !canDeleteEnv) return;
    const ok = await confirm({
      title: `Delete environment "${selectedEnv}"?`,
      description: `It will be removed from "${selected}" along with its version history. This cannot be undone.`,
      confirmLabel: "Delete environment",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await deleteEnvironment(session, selected, selectedEnv);
      setSelectedEnv(null);
      await refreshEnvironments(selected);
      setStatus("Environment deleted");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete environment failed");
    } finally {
      setBusy(false);
    }
  }

  async function onDelete() {
    if (!selected || !projectCanManage) return;
    const ok = await confirm({
      title: `Delete project "${selected}"?`,
      description: "Every environment and its version history will be removed. This cannot be undone.",
      confirmLabel: "Delete project",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await deleteProject(session, selected);
      projectEnvs.invalidate(selected);
      setSelected(null);
      setSelectedEnv(null);
      await refreshProjects();
      setStatus("Deleted");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  function updateRow(id: string, patch: Partial<EnvRow>) {
    if (!canWrite && ("key" in patch || "value" in patch || "group" in patch)) return;
    editor.updateRow(id, patch);
    setStatus(null);
  }

  function addRow() {
    if (!canWrite) return;
    // A search or change filter could hide the empty row, so show everything before adding it.
    setKeySearch("");
    setStatusFilter("all");
    setFocusId(editor.addRow(activeFilter === "default" ? "" : activeFilter));
    setStatus(null);
  }

  function removeRow(id: string) {
    if (!canWrite) return;
    editor.removeRow(id);
    setStatus(null);
  }

  function applyImport(mode: "merge" | "replace") {
    if (!canWrite) return;
    setError(null);
    setImportHint(null);
    try {
      const found = detectAndParseImport(importText);
      const { format, env } = found;
      const next = mode === "replace" ? env : { ...rowsToEnv(rows), ...env };
      // Text that names groups decides the group of every key in it (keys outside any group go to default); text
      // that names none leaves the groups of keys that were already here alone.
      const before = rowsToGroups(rows);
      const groups = { ...before };
      if (found.hasGroups) for (const key of Object.keys(env)) delete groups[key];
      Object.assign(groups, found.groups);
      const saved = editor.savedEnv;
      const hasSaved = (k: string) => Object.prototype.hasOwnProperty.call(saved, k);
      const fresh = Object.keys(env).filter((k) => !hasSaved(k)).length;
      const changed = Object.keys(env).filter((k) => hasSaved(k) && saved[k] !== env[k]).length;
      editor.applyEnv(next, groups);
      setStatusFilter("all");
      setKeySearch("");
      // names from the text join the environment's list
      const added = Object.values(found.groups).filter((g) => !labels.includes(g));
      if (added.length) editor.setLabels(cleanLabels([...labels, ...added]));
      const grouped = new Set(Object.values(found.groups)).size;
      setStatus(
        `Imported ${Object.keys(env).length} ${Object.keys(env).length === 1 ? "key" : "keys"} from ${format === "json" ? "JSON" : ".env"} (${mode})` +
          `: ${[fresh && `${fresh} new`, changed && `${changed} changed`].filter(Boolean).join(", ") || "no changes"}` +
          (grouped ? `, ${grouped} group${grouped === 1 ? "" : "s"}` : ""),
      );
      setImportOpen(false);
      setImportText("");
    } catch (err) {
      setImportHint(err instanceof Error ? err.message : "Import failed");
    }
  }

  function onExport(format: ImportFormat) {
    const env = rowsToEnv(rows);
    const groups = rowsToGroups(rows);
    const text = format === "json" ? serializeJsonExport(env, groups) : serializeEnvExport(env, groups);
    void navigator.clipboard.writeText(text).then(
      () => setStatus(`Copied as ${format === "json" ? "JSON" : ".env"}`),
      () => {
        setImportOpen(true);
        setImportText(text);
        setImportHint(`Export ready — copy from the box (${format})`);
      },
    );
  }

  /** One settings screen per sidebar item. The sidebar hides what you may not use; a typed address can still ask. */
  function settingsPage() {
    const manager = activeTenant?.role === "owner" || activeTenant?.role === "admin";
    const serverAdmin = session.role === "admin";
    const note = (text: string) => <p className="p-6 text-sm text-muted-foreground">{text}</p>;
    switch (page) {
      case "groups":
        if (!isOrg) return note("Groups belong to an organization workspace. Switch to one from the menu on the left.");
        return <GroupsPage session={session} tenant={activeTenant} id={routeId} onSelect={setRouteId} onAuthFailure={onAuthError} />;
      case "users":
        if (!isOrg) return note("Users belong to an organization workspace. Switch to one from the menu on the left.");
        return <UsersPage session={session} tenant={activeTenant} members={members} onMembersChanged={() => refreshMembers()} id={routeId} onSelect={setRouteId} onAuthFailure={onAuthError} />;
      case "tokens":
        if (!manager || !activeTenant) return note("Only a workspace owner or admin can manage service tokens.");
        return <ServiceTokens key={activeTenant.id} session={session} onAuthFailure={onAuthFailure} />;
      case "activity":
        if (!manager || !activeTenant) return note("Only a workspace owner or admin can see the activity log.");
        return <ActivityLog key={activeTenant.id} session={session} scope="workspace" tenantId={activeTenant.id} title="Workspace activity" />;
      case "sessions":
        return <Sessions session={session} onAuthFailure={onAuthFailure} />;
      case "server-users":
        return serverAdmin ? <ServerUsers session={session} onAuthFailure={onAuthFailure} /> : note("Only a server admin can see this.");
      case "server-invites":
        return serverAdmin ? <ServerInvites session={session} tenants={tenants} onAuthFailure={onAuthFailure} /> : note("Only a server admin can see this.");
      case "server-activity":
        return serverAdmin
          ? <ActivityLog session={session} scope="instance" title="Server activity" description="Sign-ins, access changes, invites and secret reads across the whole server." />
          : note("Only a server admin can see this.");
      case "settings":
        return (
          <GeneralSettings
            session={session}
            activeTenant={activeTenant}
            busy={busy}
            onStatus={setStatus}
            onError={setError}
            onBusy={setBusy}
            onAuthFailure={onAuthFailure}
            onOrgCreated={async (tenantId) => {
              await refreshTenants();
              await onSwitchTenant(tenantId);
            }}
            onOrgDeleted={async () => {
              const list = await refreshTenants();
              const personal = list.find((t) => t.kind === "personal")?.id ?? session.personalTenantId;
              await onSwitchTenant(personal);
              setPage("projects");
            }}
          />
        );
      default:
        return <Page title="Not found">{note("There is no such page.")}</Page>;
    }
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <CommandPalette
        projects={projects}
        envs={projectEnvs.envs}
        isAdmin={session.role === "admin"}
        isOrg={tenants.find((t) => t.id === session.activeTenantId)?.kind === "org"}
        isManager={activeTenant?.role === "owner" || activeTenant?.role === "admin"}
        onOpen={projectEnvs.prefetch}
        onOpenEnv={onOpenEnv}
        onNavigate={(id) => {
          setPage(id);
          setRouteId(null);
          if (id === "users") void refreshMembers();
        }}
      />
      <Sidebar
        key={session.activeTenantId}
        session={session}
        tenants={tenants}
        page={page}
        projects={projects}
        envs={projectEnvs.envs}
        envErrors={projectEnvs.errors}
        envLoading={projectEnvs.loading}
        selectedProject={selected}
        selectedEnv={selectedEnv}
        canCreateProject={canCreateProject}
        busy={busy}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onOpenDrawer={() => setSidebarOpen(true)}
        onHome={() => {
          setPage("projects");
          setProjectPane("env");
          setSidebarOpen(false);
        }}
        onNavigate={(id) => {
          setPage(id);
          setRouteId(null);
          if (id === "users") void refreshMembers();
          if (id !== "settings") setSidebarOpen(false);
        }}
        onSwitchTenant={(id) => void onSwitchTenant(id)}
        onNeedEnvs={projectEnvs.ensureLoaded}
        onSearching={projectEnvs.prefetch}
        onOpenEnv={onOpenEnv}
        onCreateProject={onCreate}
        onChangePassword={() => setPasswordOpen(true)}
        onNewRecoveryKey={() => setRecoveryDialogOpen(true)}
        onResetTrustedKeys={() => void onResetTrustedKeys()}
        onLock={onLock}
        onSignOut={onSignOut}
      />

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex h-14 shrink-0 items-center gap-3 border-b px-4 md:hidden">
          <Button variant="ghost" size="icon" onClick={() => setSidebarOpen(true)}>
            <Menu />
          </Button>
          <Logo className="size-6" />
          <span className="text-sm font-semibold">EnvVault</span>
        </div>


      <InvitesBanner
        invites={invites}
        session={session}
        busy={busy}
        onAccepted={async (id) => {
          await refreshTenants();
          await onSwitchTenant(id);
        }}
        onDeclined={async () => {
          await refreshTenants();
        }}
        onError={setError}
      />

      {error && page !== "projects" && (
        <div className="px-4 pt-4">
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        </div>
      )}

      {page !== "projects" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">{settingsPage()}</div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <section className="flex min-h-0 min-w-0 flex-1 flex-col">
            {error && (
              <div className="px-4 pt-4">
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              </div>
            )}

            {!selected ? (
              <div className="flex flex-1 items-center justify-center p-8 text-center">
                <div className="max-w-xs">
                  <div className="mx-auto grid size-12 place-items-center rounded-xl bg-muted text-muted-foreground">
                    <FolderOpen className="size-6" />
                  </div>
                  <p className="mt-4 text-base font-semibold">Select a project</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Choose a project you have keys for, or create one as owner/admin.
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 px-6 pb-0 pt-5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate text-xl font-semibold tracking-tight">{selected}</h2>
                      <Badge variant="outline">{describeAccess(accessLevel, accessCaps)}</Badge>
                      {projectPane === "env" && <ChangeSummary counts={editor.statuses.counts} dirty={dirty} />}
                      {status && <Badge variant="success">{status}</Badge>}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {updatedAt ? `Updated ${formatDate(updatedAt)}` : "—"}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {projectPane === "env" && (
                      <>
                        {canWrite && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setImportOpen((v) => !v);
                                setImportHint(null);
                              }}
                            >
                              <Upload />
                              Import
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => setGroupsOpen((v) => !v)}>
                              <Tags />
                              Groups
                            </Button>
                            <Button variant="outline" size="sm" onClick={addRow}>
                              <Plus />
                              Add key
                            </Button>
                            <Button size="sm" disabled={busy || !dirty} onClick={() => void onSave()}>
                              Save changes
                            </Button>
                          </>
                        )}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="outline" size="icon" className="size-8" tooltip="More">
                              <Ellipsis />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuItem onClick={() => onExport("env")}>
                              <Copy className="size-4" />
                              Copy as .env
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => onExport("json")}>
                              <Copy className="size-4" />
                              Copy as JSON
                            </DropdownMenuItem>
                            {(canDeleteEnv || projectCanManage) && <DropdownMenuSeparator />}
                            {canDeleteEnv && (
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                disabled={busy}
                                onClick={() => void onDeleteEnvironment()}
                              >
                                <Trash2 className="size-4" />
                                Delete environment
                              </DropdownMenuItem>
                            )}
                            {projectCanManage && (
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                disabled={busy}
                                onClick={() => void onDelete()}
                              >
                                <Trash2 className="size-4" />
                                Delete project
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </>
                    )}
                    {selectedEnv && envDek && (
                      <Button
                        variant={projectPane === "history" ? "secondary" : "outline"}
                        size="icon"
                        className="size-8"
                        tooltip={projectPane === "history" ? "Back to environment" : "Version history"}
                        onClick={() => setProjectPane((p) => (p === "history" ? "env" : "history"))}
                      >
                        <History />
                      </Button>
                    )}
                    {selectedEnv && envDek && canLinkEnv && (
                      <Button
                        variant={projectPane === "kubernetes" ? "secondary" : "outline"}
                        size="icon"
                        className="size-8"
                        tooltip={projectPane === "kubernetes" ? "Back to environment" : "Kubernetes"}
                        onClick={() => setProjectPane((p) => (p === "kubernetes" ? "env" : "kubernetes"))}
                      >
                        <Boxes />
                      </Button>
                    )}
                    {canManageEnv && isOrg && (
                      <Button
                        variant={projectPane === "settings" ? "secondary" : "outline"}
                        size="icon"
                        className="size-8"
                        tooltip={
                          projectPane === "settings"
                            ? "Back to environment"
                            : "Environment access"
                        }
                        onClick={() =>
                          setProjectPane((p) => (p === "settings" ? "env" : "settings"))
                        }
                      >
                        <Settings />
                      </Button>
                    )}
                  </div>
                </div>

                {environments.find((e) => e.name === selectedEnv)?.rotatePending && canRotateEnv && envDek && (
                  <div className="mx-6 mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3">
                    <p className="min-w-0 flex-1 text-sm">
                      <strong>Key rotation pending.</strong> Someone who knew this environment&apos;s key was
                      removed. Rotate it so their copy of the key stops working, then change the secrets they saw.
                    </p>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        setError(null);
                        void rotateEnvironmentNow(session, selected, selectedEnv!, envDek)
                          .then(async ({ droppedVersions }) => {
                            await refreshEnvironments(selected, selectedEnv ?? undefined);
                            setStatus(
                              droppedVersions
                                ? `Key rotated. ${droppedVersions} older saved version${droppedVersions === 1 ? "" : "s"} couldn't be carried over and ${droppedVersions === 1 ? "was" : "were"} dropped.`
                                : "Key rotated",
                            );
                          })
                          .catch((err) => setError(err instanceof Error ? err.message : "Rotation failed"))
                          .finally(() => setBusy(false));
                      }}
                    >
                      Rotate key now
                    </Button>
                  </div>
                )}

                <div className="mt-4 flex items-center gap-3 border-b px-6 pb-3">
                  <span className="text-[13px] font-medium text-muted-foreground">Environment</span>
                  <EnvironmentCombobox
                    environments={environments}
                    value={selectedEnv}
                    disabled={busy}
                    onChange={(name) => {
                      setSelectedEnv(name);
                      setProjectPane("env");
                    }}
                    onCreate={
                      projectCanManage
                        ? (suggested) => {
                            setNewEnvName(suggested);
                            setEnvDialogOpen(true);
                          }
                        : undefined
                    }
                  />
                </div>

                <div className="flex-1 overflow-y-auto p-6">
                  {projectPane === "history" && envDek && selectedEnv ? (
                    <EnvHistory
                      session={session}
                      projectName={selected}
                      environmentName={selectedEnv}
                      envDek={envDek}
                      savedEnv={savedEnv}
                      reloadKey={updatedAt}
                      canWrite={canWrite}
                      canDelete={canRemoveFromEnv}
                      onRestore={onRestoreVersion}
                      onStatus={setStatus}
                      onError={setError}
                      onAuthFailure={onAuthFailure}
                    />
                  ) : projectPane === "kubernetes" && canLinkEnv && envDek && selectedEnv ? (
                    <KubernetesLinks
                      session={session}
                      projectName={selected}
                      environmentName={selectedEnv}
                      envDek={envDek}
                      keyVersion={environments.find((e) => e.name === selectedEnv)?.keyVersion ?? 0}
                      canLink={canLinkEnv}
                      canWrite={levelAtLeast(accessLevel, "write")}
                      isManager={activeTenant?.role === "owner" || activeTenant?.role === "admin"}
                      onStatus={setStatus}
                      onAuthFailure={onAuthFailure}
                    />
                  ) : projectPane === "settings" && canManageEnv && isOrg && envDek && selectedEnv ? (
                    <ProjectVisibility
                      session={session}
                      projectName={selected}
                      environmentName={selectedEnv}
                      envDek={envDek}
                      keyVersion={environments.find((e) => e.name === selectedEnv)?.keyVersion ?? 0}
                      members={members}
                      accessList={accessList}
                      myLevel={accessLevel}
                      myCaps={accessCaps}
                      ownerUsername={activeTenant?.ownerUsername}
                      busy={busy}
                      onAccessListChange={setAccessList}
                      onStatus={setStatus}
                      onError={setError}
                      onBusy={setBusy}
                      onAuthFailure={onAuthFailure}
                      onRotated={() => refreshEnvironments(selected, selectedEnv ?? undefined)}
                    />
                  ) : environments.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center py-16 text-center">
                      <p className="text-sm text-muted-foreground">
                        No environments available for this project.
                      </p>
                    </div>
                  ) : (
                    <>
                      {canWrite && importOpen && (
                        <ImportPanel
                          text={importText}
                          onText={setImportText}
                          hint={importHint}
                          onMerge={() => applyImport("merge")}
                          onReplace={() => applyImport("replace")}
                        />
                      )}

                      {groupsOpen && (
                        <GroupRegistry labels={labels} inUse={groupsInUse} canWrite={canWrite} onChange={(next) => { editor.setLabels(next); setStatus(null); }} />
                      )}
                      {groupTabs.length > 1 && (
                        <div className="mb-3 flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Show keys in a group">
                          {[{ group: "", keys: rows.length }, ...groupTabs].map((t) => (
                            <button
                              key={t.group || "all"}
                              type="button"
                              role="tab"
                              aria-selected={activeFilter === t.group}
                              onClick={() => setGroupFilter(t.group)}
                              className={cn(
                                "rounded-full border px-3 py-1 font-mono text-xs transition-colors",
                                activeFilter === t.group
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "bg-card text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {t.group || "all"} <span className="opacity-70">{t.keys}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      <KeyToolbar search={keySearch} onSearch={setKeySearch} status={statusFilter} onStatus={setStatusFilter} counts={editor.statuses.counts} />
                      <KeyTable
                        rows={rows}
                        statuses={editor.statuses}
                        group={activeFilter}
                        search={keySearch}
                        status={statusFilter}
                        canWrite={canWrite}
                        groupChoices={groupChoices}
                        focusId={focusId}
                        onFocused={() => setFocusId(null)}
                        onChange={updateRow}
                        onRemove={removeRow}
                        onRevert={(id) => { editor.revert(id); setStatus(null); }}
                        onRestore={(key) => { editor.restore(key); setStatus(null); }}
                        onCopy={(value) => void navigator.clipboard?.writeText(value).then(() => setStatus("Copied to clipboard"))}
                      />
                    </>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      </main>

      <Dialog open={envDialogOpen} onOpenChange={setEnvDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New environment</DialogTitle>
            <DialogDescription>
              Creates a new environment with its own encryption key. Keys are wrapped for
              organization admins and the owner (same as new projects).
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-2">
            <Label htmlFor="new-env-name">Name</Label>
            <Input
              id="new-env-name"
              value={newEnvName}
              onChange={(e) => setNewEnvName(e.target.value)}
              placeholder="staging"
              onKeyDown={(e) => {
                if (e.key === "Enter") void onCreateEnvironment();
              }}
            />
          </div>
          <DialogFooter className="mt-6">
            <Button
              disabled={busy || !newEnvName.trim()}
              onClick={() => void onCreateEnvironment()}
            >
              {busy ? "Creating…" : "Create environment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={newRecoveryKey !== null} onOpenChange={(o) => !o && setNewRecoveryKey(null)}>
        <DialogContent>
          {newRecoveryKey && (
            <RecoveryKeyPanel
              recoveryKey={newRecoveryKey}
              username={session.username}
              title="Your new recovery key"
              actionLabel="Done"
              onDone={() => setNewRecoveryKey(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      <RecoveryKeyDialog
        open={recoveryDialogOpen}
        onOpenChange={setRecoveryDialogOpen}
        session={session}
        onCreated={setNewRecoveryKey}
        onAuthFailure={onAuthFailure}
      />

      <PasswordDialog
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
        session={session}
        busy={busy}
        setBusy={setBusy}
        onChanged={(next) => {
          onSessionUpdate(next);
          setStatus("Password updated");
        }}
        onAuthFailure={onAuthFailure}
      />
    </div>
  );
}
