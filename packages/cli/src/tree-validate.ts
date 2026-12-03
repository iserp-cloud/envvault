import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { TargetSource, TreeTarget } from "./tree.js";
import { rel } from "./ui.js";

/**
 * Checks on a resolved target list. A push replaces a whole environment, so two targets that would write the same
 * file or the same hub environment are an error, never a guess; things that might be fine are warnings.
 */

export type TreeIssueCode = "duplicate-file" | "duplicate-environment" | "duplicate-name" | "missing-file";

export type TreeIssue = {
  code: TreeIssueCode;
  /** What is wrong, which targets and config keys are involved, and a one-line fix. */
  message: string;
  /** The names of the targets involved. */
  targets: string[];
  /** Where each of those targets was defined. */
  sources: TargetSource[];
};

export type TreeValidation = {
  errors: TreeIssue[];
  warnings: TreeIssue[];
};

/** `backend-cli/admin (backend/cli/envvault.toml, env.admin)` */
const describe = (t: TreeTarget) => `${t.name} (${rel(t.source.file)}, ${t.source.key})`;

/** Targets that share a key, in the order they were defined; only groups of two or more. */
function collisions(targets: TreeTarget[], keyOf: (t: TreeTarget) => string): TreeTarget[][] {
  const groups = new Map<string, TreeTarget[]>();
  for (const t of targets) {
    const key = keyOf(t);
    const group = groups.get(key);
    if (group) group.push(t);
    else groups.set(key, [t]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

function issue(code: TreeIssueCode, group: TreeTarget[], headline: string, fix: string): TreeIssue {
  return {
    code,
    message: `${headline}\n${group.map((t) => `  - ${describe(t)}`).join("\n")}\n  Fix: ${fix}`,
    targets: group.map((t) => t.name),
    sources: group.map((t) => t.source),
  };
}

/**
 * Errors: two targets on the same file, on the same (workspace, project, environment), or with the same name.
 * Warnings (only with `push`): a target whose file does not exist yet, which a push skips.
 *
 * Workspaces are compared as written: a target with `workspace = "a"` and one with none (your active workspace) are
 * not known to collide, so they are not reported.
 */
export function validateTargets(targets: TreeTarget[], opts: { push?: boolean } = {}): TreeValidation {
  const errors: TreeIssue[] = [];
  const warnings: TreeIssue[] = [];

  for (const group of collisions(targets, (t) => resolve(t.file))) {
    errors.push(
      issue(
        "duplicate-file",
        group,
        `${group.length} targets use the same file ${rel(group[0]!.file)}:`,
        "give each target its own file, or remove one of the definitions.",
      ),
    );
  }

  for (const group of collisions(targets, (t) => `${t.tenant ?? ""}\0${t.project}\0${t.env}`)) {
    const first = group[0]!;
    const where = `${first.project}/${first.env}${first.tenant ? ` in workspace ${first.tenant}` : ""}`;
    errors.push(
      issue(
        "duplicate-environment",
        group,
        `${group.length} targets sync the same environment ${where}, so a push would overwrite one with the other:`,
        "point them at different environments, or remove one of the definitions.",
      ),
    );
  }

  for (const group of collisions(targets, (t) => t.name)) {
    errors.push(
      issue(
        "duplicate-name",
        group,
        `The target name "${group[0]!.name}" is defined ${group.length} times:`,
        "rename one of them (change its key), or remove the duplicate.",
      ),
    );
  }

  if (opts.push) {
    for (const t of targets) {
      if (existsSync(t.file)) continue;
      warnings.push({
        code: "missing-file",
        message: `${t.name}: ${rel(t.file)} does not exist, so a push skips this target (${rel(t.source.file)}, ${t.source.key}).`,
        targets: [t.name],
        sources: [t.source],
      });
    }
  }

  return { errors, warnings };
}

/** Throw one error that lists every problem, or return when there are none. */
export function assertValidTargets(targets: TreeTarget[]): void {
  const { errors } = validateTargets(targets);
  if (!errors.length) return;
  const head = `The config has ${errors.length === 1 ? "an error" : `${errors.length} errors`}; nothing was changed.`;
  throw new Error(`${head}\n\n${errors.map((e) => e.message).join("\n\n")}`);
}
