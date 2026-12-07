import { grantEnvironmentAccess, listEnvironments, prepareGrant, revokeEnvironmentAccess, type EnvMeta, type PreparedGrant, type Session } from "@/api";
import type { ConfirmOptions } from "@/components/ConfirmDialog";
import type { Operation } from "@/lib/group-access";

export type Failure = { where: string; message: string };
export type ApplyResult = { failures: Failure[]; cancelled: boolean; done: number };

/**
 * Carry out each person's operations from this browser, which is the only place that holds the environment keys.
 * A person's key is checked (and, if new or changed, confirmed) once. Environments are re-listed after a removal,
 * because re-keying gives them a new key and key version. One failure never stops the rest.
 */
export async function applyForPeople(
  session: Session,
  plan: ReadonlyMap<string, Operation[]>,
  confirm: (o: ConfirmOptions) => Promise<boolean>,
  onProgress: (done: number, total: number) => void,
  isAuthFailure: (e: unknown) => boolean,
): Promise<ApplyResult> {
  const total = [...plan.values()].reduce((n, ops) => n + ops.length, 0);
  const failures: Failure[] = [];
  const cache = new Map<string, EnvMeta[]>();
  let done = 0;
  const envsOf = async (project: string) => {
    let list = cache.get(project);
    if (!list) cache.set(project, (list = await listEnvironments(session, project)));
    return list;
  };

  for (const [person, ops] of plan) {
    let prepared: PreparedGrant | null = null;
    const needsKey = ops.some((o) => o.kind !== "remove");
    if (needsKey) {
      try {
        prepared = await prepareGrant(session, person);
        if (prepared.status !== "match") {
          const changed = prepared.status === "changed";
          const ok = await confirm({
            title: changed ? `${person}'s key has changed` : `First time sharing with ${person}`,
            description: changed
              ? "This may be a legitimate account reset, or the server substituting a key. Only continue if they confirm this exact fingerprint."
              : "Ask them to check it matches (account menu → Key fingerprint).",
            detail: prepared.display,
            confirmLabel: changed ? "Trust new key and share" : "Trust and share",
            destructive: changed,
          });
          if (!ok) return { failures, cancelled: true, done };
        }
      } catch (e) {
        if (isAuthFailure(e)) return { failures, cancelled: true, done };
        for (const o of ops.filter((x) => x.kind !== "remove")) failures.push({ where: `${person} on ${o.project}/${o.name}`, message: e instanceof Error ? e.message : "Could not get their key" });
        done += ops.filter((x) => x.kind !== "remove").length;
        onProgress(done, total);
      }
    }
    for (const op of ops) {
      if (op.kind !== "remove" && !prepared) continue;
      try {
        const meta = (await envsOf(op.project)).find((e) => e.name === op.name);
        if (!meta?.envDek) throw new Error("You no longer hold this environment's key");
        if (op.kind === "remove") {
          await revokeEnvironmentAccess(session, op.project, op.name, person, meta.envDek);
          cache.delete(op.project); // re-keyed: a new key and key version
        } else {
          await grantEnvironmentAccess(session, op.project, op.name, prepared!, op.grant!.level, meta.envDek, meta.keyVersion, op.grant!.caps, true);
        }
      } catch (e) {
        if (isAuthFailure(e)) return { failures, cancelled: true, done };
        failures.push({ where: `${person} on ${op.project}/${op.name}`, message: e instanceof Error ? e.message : "Failed" });
      }
      onProgress(++done, total);
    }
  }
  return { failures, cancelled: false, done };
}
