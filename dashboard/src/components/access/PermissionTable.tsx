import { PERMISSIONS, setPermission, type GroupPermissions, type Permission } from "@envvault/shared";
import { Check, Minus } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { editProject, type OverviewEnv } from "@/lib/group-access";
import { Surface } from "@/components/ui/card";

const LABEL: Record<Permission, string> = { read: "Read", update: "Update", delete: "Delete" };

/** `true`, `false`, or `"indeterminate"` for some. */
const state = (have: number, of: number): boolean | "indeterminate" => (have === 0 ? false : have === of ? true : "indeterminate");

/**
 * One project's environments with a checkbox per permission. Update and delete come with read. The header row
 * and the project box tick a whole column or the whole project at once.
 */
export function PermissionTable({ project, envs, value, editing, busy, onChange }: {
  project: string;
  envs: OverviewEnv[];
  value: GroupPermissions;
  editing: boolean;
  busy?: boolean;
  onChange: (next: GroupPermissions) => void;
}) {
  const has = (env: string, perm: Permission) => (value[project]?.[env] ?? []).includes(perm);
  const apply = (change: (current: Permission[], env: string) => Permission[]) =>
    onChange(editProject(value, project, envs.map((e) => e.name), change));
  const setOne = (env: string, perm: Permission, on: boolean) => apply((cur, name) => (name === env ? setPermission(cur, perm, on) : cur));
  const setColumn = (perm: Permission, on: boolean) => apply((cur) => setPermission(cur, perm, on));
  const setProject = (on: boolean) => apply((cur) => (on ? PERMISSIONS.reduce((c, p) => setPermission(c, p, true), cur) : []));

  const column = (perm: Permission) => state(envs.filter((e) => has(e.name, perm)).length, envs.length);
  const all = state(envs.reduce((n, e) => n + PERMISSIONS.filter((p) => has(e.name, p)).length, 0), envs.length * PERMISSIONS.length);

  return (
    <Surface className="min-w-0 overflow-hidden">
    <fieldset disabled={busy} className="min-w-0">
      <div className="flex items-center gap-3 border-b bg-muted/50 px-4 py-3">
        {editing && <Checkbox checked={all} aria-label={`Everything on ${project}`} onCheckedChange={(on) => setProject(on === true)} />}
        <span className="font-semibold">{project}</span>
        <span className="ml-auto text-xs text-muted-foreground">{envs.length} environment{envs.length === 1 ? "" : "s"}</span>
      </div>
      <table className="w-full text-sm">
        <thead>
          {/* Each label sits above its box, so the box shares a centre line with the column under it. */}
          <tr className="border-b text-left align-bottom text-xs text-muted-foreground">
            <th className="px-4 py-2 font-medium">Environment</th>
            {PERMISSIONS.map((p) => (
              <th key={p} className="w-28 px-3 py-2 font-medium">
                <span className="flex flex-col items-center gap-1.5">
                  {LABEL[p]}
                  {editing && <Checkbox checked={column(p)} aria-label={`${LABEL[p]} on every environment of ${project}`} onCheckedChange={(on) => setColumn(p, on === true)} />}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {envs.map((e) => (
            <tr key={e.name} className="border-b last:border-0 hover:bg-muted/40">
              <td className="px-4 py-2.5 font-medium">{e.name}</td>
              {PERMISSIONS.map((p) => (
                <td key={p} className="px-3 py-2.5">
                  <span className="flex justify-center">
                    {editing ? (
                      <Checkbox checked={has(e.name, p)} aria-label={`${LABEL[p]} on ${project} ${e.name}`} onCheckedChange={(on) => setOne(e.name, p, on === true)} />
                    ) : has(e.name, p) ? (
                      <Check className="size-4 text-primary" strokeWidth={2.5} aria-label={`${LABEL[p]}: yes`} />
                    ) : (
                      <Minus className="size-4 text-muted-foreground/40" aria-label={`${LABEL[p]}: no`} />
                    )}
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </fieldset>
    </Surface>
  );
}
