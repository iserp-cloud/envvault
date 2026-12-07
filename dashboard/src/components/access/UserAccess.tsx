import { Fragment, useState } from "react";
import { Check, ChevronRight, Minus } from "lucide-react";
import { PERMISSIONS } from "@envvault/shared";
import { Badge } from "@/components/ui/badge";
import { Surface } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { ProjectAccess } from "@/lib/group-access";
import { cn } from "@/lib/utils";

const LABEL = { read: "Read", update: "Update", delete: "Delete" } as const;

function Mark({ on, label }: { on: boolean; label: string }) {
  return (
    <span className="flex justify-center" role="img" aria-label={`${label}: ${on ? "yes" : "no"}`}>
      {on ? <Check className="size-4 text-primary" /> : <Minus className="size-4 text-muted-foreground/40" />}
    </span>
  );
}

/** A person's access, one row per project; open a project to see each environment. */
export function UserAccess({ projects, preview, hidden }: { projects: ProjectAccess[]; preview: boolean; hidden: number }) {
  // What the viewer opened or closed. Kept as a choice, so it survives the project count changing in a preview.
  const [chosen, setChosen] = useState<Map<string, boolean>>(new Map());
  const [search, setSearch] = useState("");
  const openByDefault = projects.length <= 2;
  const searchable = projects.length > 6;
  const needle = searchable ? search.trim().toLowerCase() : "";
  const shown = projects.filter((p) => p.project.toLowerCase().includes(needle));
  const total = projects.reduce((n, p) => n + p.envs.length, 0);
  // Few projects are readable at a glance; many start closed.
  const isOpen = (name: string) => chosen.get(name) ?? openByDefault;
  const flip = (name: string) => setChosen((map) => new Map(map).set(name, !isOpen(name)));

  return (
    <Surface className="min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
        <h2 className="text-sm font-semibold">Access from groups</h2>
        {/* A count of zero would be wrong when there is access the viewer just can't see. */}
        {(total > 0 || hidden === 0) && (
          <span className="text-xs text-muted-foreground">
            {total} environment{total === 1 ? "" : "s"} in {projects.length} project{projects.length === 1 ? "" : "s"}
          </span>
        )}
        {preview && <Badge variant="outline">Preview, not saved</Badge>}
        {searchable && (
          <Input aria-label="Search projects" placeholder="Search projects" value={search} onChange={(e) => setSearch(e.target.value)} className="ml-auto h-8 w-52" />
        )}
      </div>
      {hidden > 0 && (
        <p className="border-b px-4 py-2 text-xs text-muted-foreground">
          {hidden}{total > 0 ? " more" : ""} environment{hidden === 1 ? "" : "s"} in these groups {hidden === 1 ? "is" : "are"} not shown: you can't manage {hidden === 1 ? "it" : "them"}, or {hidden === 1 ? "it no longer exists" : "they no longer exist"}.
        </p>
      )}
      {shown.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">
          {projects.length > 0 ? "No project matches that search." : hidden > 0 ? "Nothing here that you can see." : "No access from groups."}
        </p>
      ) : (
        <table className="w-full table-fixed text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2 text-left font-medium">Project</th>
              {PERMISSIONS.map((p) => <th key={p} scope="col" className="w-16 px-1 py-2 font-medium sm:w-24">{LABEL[p]}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => {
              const open = isOpen(p.project);
              return (
                <Fragment key={p.project}>
                  <tr className="cursor-pointer border-t hover:bg-muted/50" onClick={() => flip(p.project)}>
                    <th scope="row" className="px-4 py-2.5 text-left font-medium">
                      <button type="button" aria-expanded={open} className="flex w-full items-center gap-2 text-left">
                        <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground", open && "rotate-90")} />
                        <span className="truncate">{p.project}</span>
                        <span className="shrink-0 text-xs font-normal text-muted-foreground">{p.envs.length}</span>
                      </button>
                    </th>
                    {PERMISSIONS.map((perm) => {
                      const n = p.counts[perm];
                      // All or nothing reads as a mark; a mix says on how many environments.
                      return (
                        <td key={perm} className="px-1 py-2.5 text-center">
                          {n === 0 || n === p.envs.length ? <Mark on={n > 0} label={LABEL[perm]} /> : <span className="text-xs tabular-nums text-muted-foreground">{n} of {p.envs.length}</span>}
                        </td>
                      );
                    })}
                  </tr>
                  {open && p.envs.map((e) => (
                    <tr key={e.name} className="bg-muted/20">
                      <td className="truncate py-1.5 pl-10 pr-4 text-muted-foreground">{e.name}</td>
                      {PERMISSIONS.map((perm) => <td key={perm} className="px-1 py-1.5"><Mark on={e[perm]} label={LABEL[perm]} /></td>)}
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </Surface>
  );
}
