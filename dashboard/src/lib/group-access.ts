import { covers, grantFor, hasCap, mergeGrants, normalizeGrant, type AclCap, type AclLevel, type Grant, type GroupPermissions, type Permission } from "@envvault/shared";

export type { Grant };

export type Group = { id: string; name: string; permissions: GroupPermissions; members: string[] };

/** An environment the caller may share or re-key, with who has what (from `access.overview`). */
export type OverviewEnv = {
  project: string;
  name: string;
  keyVersion: number;
  rotatePending: boolean;
  callerLevel: AclLevel;
  callerCaps: AclCap[];
  /** `direct` is the part not given by a group: null when groups gave all of it. */
  acl: Array<{ username: string; level: AclLevel; caps: AclCap[]; direct: Grant | null }>;
};

export type Operation = {
  kind: "grant" | "change" | "remove";
  project: string;
  name: string;
  keyVersion: number;
  grant?: Grant;
};

export const envKey = (project: string, name: string) => `${project}\0${name}`;

/** What someone should hold on each environment: the most generous grant across their groups (null: none). */
export function wantedFor(username: string, groups: readonly Group[], envs: readonly { project: string; name: string }[]): Map<string, Grant | null> {
  const mine = groups.filter((g) => g.members.includes(username));
  return new Map(envs.map((e) => [envKey(e.project, e.name), mergeGrants(mine.map((g) => grantFor(g.permissions[e.project]?.[e.name] ?? [])))]));
}

const sameGrant = (a: Grant | null, b: Grant | null) => JSON.stringify(a) === JSON.stringify(b);

export type Change = { was: Grant | null; now: Grant | null };
export type Staged = Map<string, Map<string, Change>>;

/** For everyone a change of groups touches: only the environments whose wanted grant differs. */
export function groupChanges(before: readonly Group[], after: readonly Group[], envs: readonly { project: string; name: string }[]): Staged {
  const people = new Set([...before, ...after].flatMap((g) => g.members));
  const out: Staged = new Map();
  for (const person of people) {
    const was = wantedFor(person, before, envs);
    const now = wantedFor(person, after, envs);
    const diff = new Map<string, Change>();
    for (const [k, grant] of now) {
      const had = was.get(k) ?? null;
      if (!sameGrant(had, grant)) diff.set(k, { was: had, now: grant });
    }
    if (diff.size) out.set(person, diff);
  }
  return out;
}

export type Skipped = { person: string; project: string; name: string; what: "give access" | "change access" | "remove access" };

const whatOf = (from: Grant | null, to: Grant | null): Skipped["what"] => (to === null ? "remove access" : from === null ? "give access" : "change access");

/**
 * What it takes to make real access match the groups: everyone should hold their direct grant plus what their
 * groups give. It is worked out from stored state alone, so anything not applied (a failure, a cancelled prompt,
 * a closed page) is still here for any admin the next time. Per person, removals (which re-key) come last.
 * `skipped` is what the caller is not allowed to do.
 */
export function planAccess(groups: readonly Group[], envs: readonly OverviewEnv[], owner: string): { plan: Map<string, Operation[]>; skipped: Skipped[] } {
  const people = new Set([...groups.flatMap((g) => g.members), ...envs.flatMap((e) => e.acl.map((a) => a.username))]);
  people.delete(owner); // the owner holds every environment already
  const plan = new Map<string, Operation[]>();
  const skipped: Skipped[] = [];
  for (const person of [...people].sort()) {
    const wanted = wantedFor(person, groups, envs);
    const sets: Operation[] = [];
    const removals: Operation[] = [];
    for (const e of envs) {
      const entry = e.acl.find((a) => a.username === person);
      const current = entry ? normalizeGrant(entry.level, entry.caps) : null;
      const merged = mergeGrants([entry?.direct ?? null, wanted.get(envKey(e.project, e.name)) ?? null]);
      const want = merged && normalizeGrant(merged.level, merged.caps);
      if (sameGrant(current, want)) continue;
      const at = { project: e.project, name: e.name, keyVersion: e.keyVersion };
      const mine = { level: e.callerLevel, caps: e.callerCaps };
      // Revoking re-keys, which needs rotate; giving needs share. Neither may exceed the caller's own access.
      if (want === null && current && hasCap(e.callerLevel, e.callerCaps, "rotate") && covers(mine, current)) removals.push({ kind: "remove", ...at });
      else if (want && hasCap(e.callerLevel, e.callerCaps, "share") && covers(mine, want) && (!current || covers(mine, current))) sets.push({ kind: current ? "change" : "grant", ...at, grant: want });
      else skipped.push({ person, project: e.project, name: e.name, what: whatOf(current, want) });
    }
    if (sets.length || removals.length) plan.set(person, [...sets, ...removals]);
  }
  return { plan, skipped };
}

/** Changes on environments the groups name but the caller cannot see: nothing can be planned for those. */
export function unseenChanges(before: readonly Group[], after: readonly Group[], envs: readonly { project: string; name: string }[]): Skipped[] {
  const seen = new Set(envs.map((e) => envKey(e.project, e.name)));
  const named = new Map(
    [...before, ...after].flatMap((g) => Object.entries(g.permissions).flatMap(([project, list]) => Object.keys(list).map((name) => [envKey(project, name), { project, name }] as const))),
  );
  const unseen = [...named].filter(([k]) => !seen.has(k)).map(([, e]) => e);
  return [...groupChanges(before, after, unseen)].flatMap(([person, diff]) =>
    [...diff].map(([k, change]) => ({ person, ...named.get(k)!, what: whatOf(change.was, change.now) })),
  );
}

/** Edit one project's permissions on the environments in view. Entries for any other environment stay as they are. */
export function editProject(value: GroupPermissions, project: string, visible: readonly string[], change: (current: Permission[], env: string) => Permission[]): GroupPermissions {
  const envs = { ...value[project] };
  for (const name of visible) {
    const next = change(envs[name] ?? [], name);
    if (next.length) envs[name] = next;
    else delete envs[name];
  }
  const { [project]: _old, ...rest } = value;
  return Object.keys(envs).length ? { ...rest, [project]: envs } : rest;
}

/** How many environments these groups name that are not among `envs` (the ones the viewer can see). */
export function hiddenEnvironments(groups: readonly Group[], envs: readonly { project: string; name: string }[]): number {
  const seen = new Set(envs.map((e) => envKey(e.project, e.name)));
  const hidden = new Set(
    groups.flatMap((g) => Object.entries(g.permissions).flatMap(([project, list]) => Object.keys(list).map((name) => envKey(project, name)))).filter((k) => !seen.has(k)),
  );
  return hidden.size;
}

export function summarizePlan(ops: readonly Operation[]): string {
  const n = (k: Operation["kind"]) => ops.filter((o) => o.kind === k).length;
  const part = (count: number, word: string) => (count ? `${count} ${word}${count === 1 ? "" : "s"}` : "");
  return [part(n("grant"), "grant"), part(n("change"), "change"), part(n("remove"), "removal")].filter(Boolean).join(", ");
}

export type ProjectAccess = {
  project: string;
  envs: Array<{ name: string; read: boolean; update: boolean; delete: boolean }>;
  /** On how many of `envs` each permission is held. */
  counts: { read: number; update: number; delete: number };
};

/** What a person's groups give them, per project, in the same three permissions a group is made of. */
export function accessByProject(username: string, groups: readonly Group[], envs: readonly { project: string; name: string }[]): ProjectAccess[] {
  const wanted = wantedFor(username, groups, envs);
  const out = new Map<string, ProjectAccess>();
  for (const e of envs) {
    const grant = wanted.get(envKey(e.project, e.name));
    if (!grant) continue;
    let p = out.get(e.project);
    if (!p) out.set(e.project, (p = { project: e.project, envs: [], counts: { read: 0, update: 0, delete: 0 } }));
    const row = { name: e.name, read: true, update: grant.level !== "read", delete: hasCap(grant.level, grant.caps, "delete") };
    p.envs.push(row);
    p.counts.read += 1;
    if (row.update) p.counts.update += 1;
    if (row.delete) p.counts.delete += 1;
  }
  return [...out.values()];
}
