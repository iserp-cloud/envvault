import { Surface } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import type { Group } from "@/lib/group-access";

const reachOf = (g: Group) => {
  const projects = Object.keys(g.permissions).length;
  const envs = Object.values(g.permissions).reduce((n, p) => n + Object.keys(p).length, 0);
  return `${envs} environment${envs === 1 ? "" : "s"} in ${projects} project${projects === 1 ? "" : "s"}`;
};

type Props = {
  groups: Group[] | null;
  username: string;
  /** Ids ticked while editing, or null when only viewing. */
  picked: Set<string> | null;
  canEdit: boolean;
  busy: boolean;
  onToggle: (id: string, on: boolean) => void;
};

/** The groups a person is in. Editing happens in place: the same card lists every group with a checkbox. */
export function UserGroups({ groups, username, picked, canEdit, busy, onToggle }: Props) {
  const rows = (groups ?? []).filter((g) => picked !== null || g.members.includes(username));
  const text = (g: Group) => (
    <span className="grid min-w-0 gap-0.5">
      <span className="truncate font-medium">{g.name}</span>
      <span className="text-xs text-muted-foreground">{reachOf(g)}</span>
    </span>
  );
  return (
    <Surface className="overflow-hidden">
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <h2 className="text-sm font-semibold">Groups</h2>
        <span className="text-xs text-muted-foreground">
          {picked ? `${picked.size} selected` : groups ? rows.length : ""}
        </span>
      </div>
      {groups === null ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">
          {picked ? "There are no groups yet. Create one on the Groups page." : `In no groups.${canEdit ? " Press Edit to add one." : ""}`}
        </p>
      ) : (
        <ul className="divide-y text-sm">
          {rows.map((g) => (
            <li key={g.id}>
              {picked ? (
                <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-muted/50">
                  <Checkbox checked={picked.has(g.id)} disabled={busy} onCheckedChange={(on) => onToggle(g.id, on === true)} />
                  {text(g)}
                </label>
              ) : (
                <div className="px-4 py-2.5">{text(g)}</div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Surface>
  );
}
