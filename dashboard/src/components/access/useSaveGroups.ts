import { useState } from "react";
import { deleteAccessGroup, saveAccessGroup, type AccessOverviewDto, type Session } from "@/api";
import { useConfirm } from "@/components/ConfirmDialog";
import { planAccess, summarizePlan, unseenChanges, type Group, type Operation, type Skipped } from "@/lib/group-access";
import { commitSave } from "@/lib/save-groups";
import { applyForPeople, type ApplyResult, type Failure } from "./applyOps";

const same = (a: Group | undefined, b: Group | undefined) => JSON.stringify(a) === JSON.stringify(b);

const lines = (items: readonly string[]) => {
  const first = items.slice(0, 8).map((i) => `• ${i}`);
  return [...first, ...(items.length > 8 ? [`• and ${items.length - 8} more`] : [])].join("\n");
};
const describeSkipped = (s: Skipped) => `${s.what}: ${s.person} on ${s.project}/${s.name}`;
const describeOps = (plan: Map<string, Operation[]>) =>
  [...plan].flatMap(([person, ops]) => ops.map((o) => `${o.kind === "remove" ? "remove access" : o.kind === "grant" ? "give access" : "change access"}: ${person} on ${o.project}/${o.name}`));

/**
 * Saving groups changes real access, so it does both: stores the groups, then brings everyone's access in line with
 * them from this browser, which holds the keys. Pass the groups as they were and as they should be.
 */
export function useSaveGroups(session: Session, overview: AccessOverviewDto | null, ownerUsername: string, reload: () => Promise<unknown>, onAuthFailure: (e: unknown) => boolean | void) {
  const confirm = useConfirm();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failures, setFailures] = useState<Failure[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Skipped[]>([]);

  const clear = () => {
    setFailures([]);
    setNotice(null);
    setBlocked(null);
    setSkipped([]);
  };

  /** Returns true when the groups were stored (even if some access is still to apply: see `waiting` and `skipped`). */
  async function save(before: Group[], after: Group[]): Promise<boolean> {
    if (!overview) {
      setBlocked("Nothing was changed: access information isn't loaded yet. Try again in a moment, or reload the page.");
      return false;
    }
    clear();
    const planned = planAccess(after, overview, ownerUsername);
    const cannot = [...unseenChanges(before, after, overview).filter((s) => s.person !== ownerUsername), ...planned.skipped];
    const ops = [...planned.plan.values()].flat();
    const rekeyed = new Set(ops.filter((o) => o.kind === "remove").map((o) => `${o.project}\0${o.name}`)).size;
    if (ops.length || cannot.length) {
      const ok = await confirm({
        title: ops.length ? "Apply these access changes?" : "Save without changing access?",
        description: [
          ops.length ? `${planned.plan.size} ${planned.plan.size === 1 ? "person" : "people"}: ${summarizePlan(ops)}.\n${lines(describeOps(planned.plan))}` : "",
          rekeyed ? `Removing access re-keys ${rekeyed} environment${rekeyed === 1 ? "" : "s"}, which takes a moment and drops their older versions.` : "",
          cannot.length ? `You don't have permission for these, so they will NOT happen:\n${lines(cannot.map(describeSkipped))}` : "",
        ].filter(Boolean).join("\n\n"),
        confirmLabel: ops.length ? "Save and apply" : "Save anyway",
        destructive: rekeyed > 0 || cannot.length > 0,
      });
      if (!ok) return false;
    }
    const writes = [
      ...before.filter((g) => !after.some((a) => a.id === g.id)).map((g) => () => deleteAccessGroup(session, g.id)),
      ...after.filter((g) => !same(before.find((x) => x.id === g.id), g)).map((g) => () => saveAccessGroup(session, g)),
    ];
    setProgress({ done: 0, total: ops.length });
    let result: ApplyResult;
    try {
      result = await commitSave(writes, () =>
        applyForPeople(session, planned.plan, confirm, (done, total) => setProgress({ done, total }), (e) => !!onAuthFailure(e)),
      );
    } catch (e) {
      if (!onAuthFailure(e)) setFailures([{ where: "Saving", message: e instanceof Error ? e.message : "Failed" }]);
      await reload();
      return false;
    } finally {
      setProgress(null);
    }
    setFailures(result.failures);
    setSkipped(cannot);
    const applied = result.done - result.failures.length;
    const saved = after.length < before.length ? "Group deleted" : "Saved";
    setNotice(applied < ops.length ? `${saved}. ${applied} of ${ops.length} access changes applied.` : cannot.length ? `${saved}, but some access did not change.` : `${saved}.`);
    await reload();
    return true;
  }

  /** How many changes it would take, from here, to make access match the stored groups. */
  const waiting = (groups: Group[] | null) =>
    groups && overview ? [...planAccess(groups, overview, ownerUsername).plan.values()].reduce((n, ops) => n + ops.length, 0) : 0;

  return { save, progress, busy: progress !== null, failures, notice, blocked, skipped, waiting, clear };
}
