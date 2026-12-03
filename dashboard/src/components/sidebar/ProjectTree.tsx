import { useRef, useState, type KeyboardEvent } from "react";
import { ChevronRight, Folder } from "lucide-react";
import type { EnvMeta, ProjectMeta } from "@/api";
import { formatDate } from "@/lib/env-rows";
import type { TreeRow } from "@/lib/tree-filter";
import { cn } from "@/lib/utils";

type Props = {
  rows: TreeRow<ProjectMeta, EnvMeta>[];
  query: string;
  totalProjects: number;
  selectedProject: string | null;
  selectedEnv: string | null;
  expanded: ReadonlySet<string>;
  loading: ReadonlySet<string>;
  errors: ReadonlyMap<string, string>;
  onToggle: (project: string) => void;
  onOpenEnv: (project: string, env: string) => void;
  onClearFilter: () => void;
};

const ITEM = "[data-tree-item]";

/** Projects, each expanding to its environments. Arrow keys move, → / ← expand and collapse, Enter opens. */
export function ProjectTree({
  rows,
  query,
  totalProjects,
  selectedProject,
  selectedEnv,
  expanded,
  loading,
  errors,
  onToggle,
  onOpenEnv,
  onClearFilter,
}: Props) {
  const tree = useRef<HTMLUListElement>(null);

  // Roving tabindex: the tree is one tab stop, on the item that last had focus (else the open environment, else the first row).
  const itemKey = (project: string, env?: string) => (env === undefined ? `p:${project}` : `e:${project}/${env}`);
  const [cursor, setCursor] = useState<string | null>(null);
  const fallback = selectedProject && selectedEnv ? itemKey(selectedProject, selectedEnv) : rows[0] ? itemKey(rows[0].project.name) : null;
  const visible = new Set(
    rows.flatMap(({ project, envs, forcedOpen }) => [
      itemKey(project.name),
      ...(forcedOpen || expanded.has(project.name) ? (envs ?? []).map((e) => itemKey(project.name, e.name)) : []),
    ]),
  );
  const stop = cursor && visible.has(cursor) ? cursor : visible.has(fallback ?? "") ? fallback : rows[0] ? itemKey(rows[0].project.name) : null;

  function onKeyDown(e: KeyboardEvent) {
    const items = [...(tree.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const current = items[at]!;
    const isProject = current.dataset.treeItem === "project";
    const open = current.dataset.open === "true";
    const forced = current.dataset.forced === "true";
    const next = items[at + 1];
    const nextIsOwnEnv = next?.dataset.treeItem === "env" && next.dataset.project === current.dataset.project;
    if (e.target !== current) return; // keys inside nested items are handled by those items
    if (e.key === "Enter" || e.key === " ") (current.firstElementChild as HTMLElement | null)?.click();
    else if (e.key === "ArrowDown") items[Math.min(at + 1, items.length - 1)]?.focus();
    else if (e.key === "ArrowUp") items[Math.max(at - 1, 0)]?.focus();
    else if (e.key === "Home") items[0]?.focus();
    else if (e.key === "End") items[items.length - 1]?.focus();
    else if (e.key === "ArrowRight" && isProject) {
      if (!open) onToggle(current.dataset.project!);
      else if (nextIsOwnEnv) next?.focus();
    } else if (e.key === "ArrowLeft") {
      if (isProject) {
        if (open && !forced) onToggle(current.dataset.project!); // a filter-forced project cannot be collapsed
      } else items.slice(0, at).reverse().find((el) => el.dataset.treeItem === "project")?.focus();
    } else return;
    e.preventDefault();
  }

  if (totalProjects === 0) {
    return (
      <p className="px-2 py-3 text-[13px] text-muted-foreground">No projects yet. Create one or ask for access.</p>
    );
  }
  if (rows.length === 0) {
    return (
      <div className="px-2 py-3 text-[13px] text-muted-foreground">
        <p>No projects match “{query.trim()}”.</p>
        <button type="button" className="mt-1 text-foreground underline underline-offset-2" onClick={onClearFilter}>
          Clear filter
        </button>
      </div>
    );
  }

  return (
    <ul ref={tree} role="tree" aria-label="Projects" className="space-y-0.5" onKeyDown={onKeyDown}>
      {rows.map(({ project, envs, forcedOpen }) => {
        const open = forcedOpen || expanded.has(project.name);
        const failed = errors.get(project.name);
        const projectKey = itemKey(project.name);
        return (
          <li
            key={project.name}
            role="treeitem"
            aria-level={1}
            aria-expanded={open}
            aria-selected={selectedProject === project.name && !selectedEnv}
            data-tree-item="project"
            data-project={project.name}
            data-open={open}
            data-forced={forcedOpen}
            tabIndex={stop === projectKey ? 0 : -1}
            onFocus={(e) => e.target === e.currentTarget && setCursor(projectKey)}
            className="rounded-md focus-visible:outline-none"
          >
            <div
              title={`${project.level} · updated ${formatDate(project.updatedAt)}`}
              onClick={() => onToggle(project.name)}
              className={cn(
                "flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left text-[13px] transition-colors hover:bg-muted [li:focus-visible>&]:bg-muted [li:focus-visible>&]:ring-1 [li:focus-visible>&]:ring-ring",
                selectedProject === project.name ? "font-semibold text-foreground" : "font-medium",
              )}
            >
              <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
              <Folder className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{project.name}</span>
            </div>
            {open && (
              <ul role="group" className="ml-[1.15rem] space-y-0.5 border-l pl-2">
                {failed ? (
                  <li role="none" className="px-2 py-1 text-xs text-destructive">
                    {failed}
                  </li>
                ) : envs === null ? (
                  <li role="none" className="px-2 py-1 text-xs text-muted-foreground">
                    {loading.has(project.name) ? "Loading…" : ""}
                  </li>
                ) : envs.length === 0 ? (
                  <li role="none" className="px-2 py-1 text-xs text-muted-foreground">
                    No environments
                  </li>
                ) : (
                  envs.map((env) => {
                    const active = selectedProject === project.name && selectedEnv === env.name;
                    const envKey = itemKey(project.name, env.name);
                    return (
                      <li
                        key={env.name}
                        role="treeitem"
                        aria-level={2}
                        aria-selected={active}
                        data-tree-item="env"
                        data-project={project.name}
                        tabIndex={stop === envKey ? 0 : -1}
                        onFocus={(e) => e.target === e.currentTarget && setCursor(envKey)}
                        className="rounded-md focus-visible:outline-none"
                      >
                        <div
                          title={`${env.level} · updated ${formatDate(env.updatedAt)}`}
                          onClick={() => onOpenEnv(project.name, env.name)}
                          className={cn(
                            "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] transition-colors [li:focus-visible>&]:ring-1 [li:focus-visible>&]:ring-ring",
                            active
                              ? "bg-accent font-medium text-accent-foreground"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground [li:focus-visible>&]:bg-muted",
                          )}
                        >
                          <span className={cn("size-1.5 shrink-0 rounded-full", active ? "bg-primary" : "bg-muted-foreground/50")} />
                          <span className="min-w-0 flex-1 truncate">{env.name}</span>
                          {env.rotatePending && (
                            <>
                              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-destructive" title="Key rotation pending" />
                              <span className="sr-only">(key rotation pending)</span>
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })
                )}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
