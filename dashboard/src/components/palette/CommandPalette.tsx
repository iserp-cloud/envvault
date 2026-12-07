import { useEffect, useMemo, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { CornerDownLeft, Folder, Layers, Search, Settings, ShieldCheck } from "lucide-react";
import type { EnvMeta, ProjectMeta } from "@/api";
import type { AppPage } from "@/lib/route";
import { searchPalette, type PaletteItem } from "@/lib/palette-search";
import { cn } from "@/lib/utils";
import { settingsMenu } from "@/lib/settings-menu";

type Props = {
  projects: ProjectMeta[];
  envs: ReadonlyMap<string, EnvMeta[]>;
  isAdmin: boolean;
  /** Groups and Users exist only in an organization. */
  isOrg: boolean;
  /** Owner or admin of the workspace: tokens and the activity log. */
  isManager: boolean;
  /** Called when the palette opens, so every project's environments can be searched. */
  onOpen: (projects: string[]) => void;
  onOpenEnv: (project: string, env: string) => void;
  onNavigate: (page: AppPage) => void;
};

const ICON = { page: Settings, project: Folder, env: Layers } as const;

/** ⌘/Ctrl+P: jump to any project, environment or page by typing part of its name. */
export function CommandPalette({ projects, envs, isAdmin, isOrg, isManager, onOpen, onOpenEnv, onNavigate }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "p") {
        e.preventDefault(); // not the browser's print dialog
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      onOpen(projects.map((p) => p.name));
    }
    // opening is the only trigger; the project list is read at that moment
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const all: PaletteItem[] = [{ id: "page:projects", kind: "page", label: "Projects", page: "projects" }];
    for (const { title, items } of settingsMenu({ isOrg, isManager, isServerAdmin: isAdmin })) {
      for (const i of items) all.push({ id: `page:${i.page}`, kind: "page", label: title === "Server" ? `Server ${i.label.toLowerCase()}` : i.label, page: i.page });
    }
    for (const p of projects) {
      all.push({ id: `project:${p.name}`, kind: "project", label: p.name, project: p.name });
      for (const e of envs.get(p.name) ?? []) {
        all.push({ id: `env:${p.name}/${e.name}`, kind: "env", label: `${p.name} / ${e.name}`, project: p.name, env: e.name });
      }
    }
    return all;
  }, [projects, envs, isAdmin, isOrg, isManager]);

  const results = useMemo(() => searchPalette(items, query), [items, query]);
  const current = Math.min(active, Math.max(results.length - 1, 0));

  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current, results]);

  function choose(item: PaletteItem | undefined) {
    if (!item) return;
    setOpen(false);
    if (item.kind === "page") onNavigate(item.page as AppPage);
    else if (item.kind === "env") onOpenEnv(item.project!, item.env!);
    else {
      // a project opens on its default environment, or its first one while those are not loaded yet
      const known = envs.get(item.project!);
      onOpenEnv(item.project!, known?.find((e) => e.name === "default")?.name ?? known?.[0]?.name ?? "default");
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[15vh] z-50 w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl"
        >
          <DialogPrimitive.Title className="sr-only">Go to</DialogPrimitive.Title>
          <div className="flex items-center gap-2 border-b px-3">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              role="combobox"
              aria-expanded
              aria-controls="palette-results"
              aria-activedescendant={results[current] ? `palette-${results[current]!.id}` : undefined}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") setActive(Math.min(current + 1, results.length - 1));
                else if (e.key === "ArrowUp") setActive(Math.max(current - 1, 0));
                else if (e.key === "Enter") choose(results[current]);
                else return;
                e.preventDefault();
              }}
              placeholder="Go to project, environment or page…"
              className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              spellCheck={false}
              autoComplete="off"
            />
          </div>
          <ul id="palette-results" ref={list} role="listbox" className="max-h-80 overflow-y-auto p-1.5">
            {results.length === 0 ? (
              <li role="none" className="px-3 py-8 text-center text-sm text-muted-foreground">
                Nothing matches “{query.trim()}”.
              </li>
            ) : (
              results.map((item, i) => {
                const Icon = item.page?.startsWith("server-") ? ShieldCheck : ICON[item.kind];
                return (
                  <li
                    key={item.id}
                    id={`palette-${item.id}`}
                    role="option"
                    aria-selected={i === current}
                    onMouseMove={() => setActive(i)}
                    onClick={() => choose(item)}
                    className={cn(
                      "flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm",
                      i === current ? "bg-accent text-accent-foreground" : "text-foreground",
                    )}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    <span className="text-[11px] capitalize text-muted-foreground">{item.kind === "env" ? "environment" : item.kind}</span>
                    {i === current && <CornerDownLeft className="size-3.5 text-muted-foreground" />}
                  </li>
                );
              })
            )}
          </ul>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
