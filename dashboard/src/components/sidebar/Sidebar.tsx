import { useEffect, useMemo, useState } from "react";
import { ChevronRight, ChevronsUpDown, FoldVertical, UnfoldVertical, Lock, LogOut, Settings } from "lucide-react";
import type { EnvMeta, ProjectMeta, Session, TenantMeta } from "@/api";
import { Button } from "@/components/ui/button";
import { Fingerprint } from "@/components/Fingerprint";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResizableWidth } from "@/hooks/useResizableWidth";
import type { AppPage } from "@/lib/route";
import { settingsMenu } from "@/lib/settings-menu";
import { filterTree } from "@/lib/tree-filter";
import { cn } from "@/lib/utils";
import { NewProjectDialog } from "./NewProjectDialog";
import { ProjectTree } from "./ProjectTree";
import { SettingsNav } from "./SettingsNav";
import { SidebarFilter } from "./SidebarFilter";
import { SidebarResizeHandle } from "./SidebarResizeHandle";

type Props = {
  session: Session;
  tenants: TenantMeta[];
  page: AppPage;
  projects: ProjectMeta[];
  envs: ReadonlyMap<string, EnvMeta[]>;
  envErrors: ReadonlyMap<string, string>;
  envLoading: ReadonlySet<string>;
  selectedProject: string | null;
  selectedEnv: string | null;
  canCreateProject: boolean;
  busy: boolean;
  /** The mobile drawer. From the `md` breakpoint up the sidebar is always shown. */
  open: boolean;
  onClose: () => void;
  onOpenDrawer: () => void;
  onHome: () => void;
  onNavigate: (page: AppPage) => void;
  onSwitchTenant: (tenantId: string) => void;
  /** Called for every expanded project that has no environments yet; safe to call repeatedly. */
  onNeedEnvs: (project: string) => void;
  /** Called while the filter has text, with every project, so environment names can be searched. */
  onSearching: (projects: string[]) => void;
  onOpenEnv: (project: string, env: string) => void;
  onCreateProject: (name: string) => Promise<void>;
  onChangePassword: () => void;
  onNewRecoveryKey: () => void;
  onResetTrustedKeys: () => void;
  onLock: () => void;
  onSignOut: () => void;
};

// Per workspace: project names mean different things in each.
const expandedKey = (tenantId: string) => `envvault.sidebarExpanded.${tenantId}`;

function readExpanded(tenantId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(expandedKey(tenantId)) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

export function Sidebar(props: Props) {
  const { session, tenants, page, projects, envs, selectedProject, selectedEnv, open } = props;
  const { width, max, dragging, handleProps } = useResizableWidth();
  const [wantFilterFocus, setWantFilterFocus] = useState(false);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set([...readExpanded(session.activeTenantId), ...(selectedProject ? [selectedProject] : [])]));
  const [creating, setCreating] = useState(false);
  const { onNeedEnvs, onSearching, onNavigate, onOpenDrawer } = props;

  // ⌘/Ctrl+K from anywhere: go to Projects, open the drawer on a phone, and focus the filter.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        if (document.querySelector('[role="dialog"][data-state="open"]')) return; // a modal is open: leave it be
        e.preventDefault();
        if (page !== "projects") onNavigate("projects");
        if (!window.matchMedia("(min-width: 768px)").matches) onOpenDrawer();
        setWantFilterFocus(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, onNavigate, onOpenDrawer]);

  // The open project is always expanded, so what you are looking at is visible in the tree.
  useEffect(() => {
    if (selectedProject) setExpanded((prev) => (prev.has(selectedProject) ? prev : new Set(prev).add(selectedProject)));
  }, [selectedProject]);

  useEffect(() => {
    // Only projects that exist are kept, so the saved list cannot grow without bound.
    const names = new Set(projects.map((p) => p.name));
    const keep = names.size > 0 ? [...expanded].filter((n) => names.has(n)) : [...expanded];
    try {
      localStorage.setItem(expandedKey(session.activeTenantId), JSON.stringify(keep));
    } catch {
      /* storage blocked: the tree just starts collapsed next time */
    }
  }, [expanded, projects, session.activeTenantId]);

  const rows = useMemo(() => filterTree(projects, envs, query), [projects, envs, query]);

  // Every project shown open needs its environments; the fetch is skipped when they are already here.
  useEffect(() => {
    for (const { project, forcedOpen } of rows) {
      if (forcedOpen || expanded.has(project.name)) onNeedEnvs(project.name); // the hook skips fresh lists
    }
  }, [rows, expanded, envs, onNeedEnvs]);

  const searching = query.trim() !== "";
  useEffect(() => {
    if (searching) onSearching(projects.map((p) => p.name));
  }, [searching, projects, onSearching]);

  function expandAll() {
    setExpanded(new Set(projects.map((p) => p.name)));
    onSearching(projects.map((p) => p.name)); // loads their environments a few at a time
  }

  function toggle(project: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(project)) next.add(project);
      return next;
    });
  }

  // Projects is the daily work. Everything that manages the workspace, the server or your account has its own
  // sidebar, so the two never share one list.
  const activeTenant = tenants.find((t) => t.id === session.activeTenantId);
  const sections = settingsMenu({
    isOrg: activeTenant?.kind === "org",
    isManager: activeTenant?.role === "owner" || activeTenant?.role === "admin",
    isServerAdmin: session.role === "admin",
  });
  const inSettings = page !== "projects";

  return (
    <aside
      style={{ ["--sidebar-w" as string]: `${width}px` }}
      className={cn(
        "fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r bg-sidebar transition-transform md:relative md:inset-auto md:w-[var(--sidebar-w)] md:translate-x-0 md:transition-none",
        open ? "translate-x-0" : "-translate-x-full",
        dragging && "select-none",
      )}
    >
      <div className="flex h-14 shrink-0 items-center gap-2.5 px-4">
        <button type="button" className="flex items-center gap-2.5" onClick={props.onHome}>
          <Logo className="size-7" />
          <span className="text-[15px] font-semibold tracking-tight">EnvVault</span>
        </button>
        <div className="ml-auto">
          <ThemeToggle />
        </div>
      </div>

      <div className="px-3 pb-3">
        <Select value={session.activeTenantId} onValueChange={props.onSwitchTenant}>
          <SelectTrigger className="h-9 w-full bg-card">
            <SelectValue placeholder="Vault" />
          </SelectTrigger>
          <SelectContent>
            {tenants.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.kind === "personal" ? "Personal" : t.slug || t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {inSettings ? (
        <SettingsNav sections={sections} page={page} onNavigate={props.onNavigate} />
      ) : (
        <>
      <div className="mt-2 flex min-h-0 flex-1 flex-col">
        <div className="flex items-center justify-between px-5 pb-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Projects</h2>
          <div className="flex items-center gap-0.5">
            <span className="mr-1 text-[11px] tabular-nums text-muted-foreground">{projects.length}</span>
            <Button variant="ghost" size="icon" className="size-6" tooltip="Expand all" onClick={expandAll} disabled={projects.length === 0}>
              <UnfoldVertical className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon" className="size-6" tooltip="Collapse all" onClick={() => setExpanded(new Set())} disabled={projects.length === 0}>
              <FoldVertical className="size-3.5" />
            </Button>
          </div>
        </div>
        <SidebarFilter value={query} onChange={setQuery} wantFocus={wantFilterFocus} onFocused={() => setWantFilterFocus(false)} onCreate={props.canCreateProject ? () => setCreating(true) : undefined} />
        <div className="flex-1 overflow-y-auto px-3 pb-3">
          <ProjectTree
            rows={rows}
            query={query}
            totalProjects={projects.length}
            selectedProject={selectedProject}
            selectedEnv={selectedEnv}
            expanded={expanded}
            loading={props.envLoading}
            errors={props.envErrors}
            onToggle={toggle}
            onOpenEnv={props.onOpenEnv}
            onClearFilter={() => setQuery("")}
          />
        </div>
      </div>

          <div className="shrink-0 border-t p-3">
            <button type="button" onClick={() => props.onNavigate("settings")} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
              <Settings className="size-4" />
              Workspace settings
              <ChevronRight className="ml-auto size-4" />
            </button>
          </div>
        </>
      )}

      <div className="shrink-0 border-t p-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted"
            >
              <span className="grid size-8 place-items-center rounded-full bg-primary/15 text-xs font-semibold uppercase text-primary">
                {session.username.slice(0, 2)}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{session.username}</span>
              <ChevronsUpDown className="size-4 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-56">
            <DropdownMenuLabel>Account</DropdownMenuLabel>
            <div className="px-2 pb-2">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Key fingerprint
              </span>
              <Fingerprint session={session} />
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={props.onChangePassword}>Change password</DropdownMenuItem>
            <DropdownMenuItem onClick={props.onNewRecoveryKey}>New recovery key</DropdownMenuItem>
            <DropdownMenuItem onClick={props.onResetTrustedKeys}>Reset trusted keys</DropdownMenuItem>
            <DropdownMenuItem onClick={props.onLock}>
              <Lock className="size-4" />
              Lock
            </DropdownMenuItem>
            <DropdownMenuItem onClick={props.onSignOut}>
              <LogOut className="size-4" />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <SidebarResizeHandle width={width} max={max} dragging={dragging} {...handleProps} />
      <NewProjectDialog open={creating} onOpenChange={setCreating} onCreate={props.onCreateProject} busy={props.busy} />
    </aside>
  );
}
