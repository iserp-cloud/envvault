import type { Command } from "commander";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  filterTargets,
  findTreeFile,
  MONOREPO_PROJECT_DIR,
  monorepoTemplates,
  TREE_FILE_NAMES,
  TREE_TEMPLATES,
} from "../tree.js";
import { loadTreeTargets } from "../context.js";
import { loadTargetAccess, syncTree } from "./sync.js";
import { loadConfig } from "../config.js";
import { describeAccess } from "@envvault/shared";
import { validateTargets } from "../tree-validate.js";
import { c, hint, info, printJson, printTable, rel, success, warn } from "../ui.js";

const CONFIG_OPTION = `Config file (default: the nearest ${TREE_FILE_NAMES.join(" / ")})`;

export function registerTree(program: Command): void {
  const tree = program
    .command("tree")
    .description(`Sync many env files from one ${TREE_FILE_NAMES.join(" / ")} (or one per project, with include)`)
    .addHelpText(
      "after",
      `
Config
  A single config can list [tree.*] nodes. For a monorepo, keep shared settings in a root config and let each
  project own a small config next to its code:

    # root envvault.toml                    # services/api/envvault.toml
    workspace = "my-team"                   project = "api"
    requires = ">=0.4.0"                    [env.dev]
    include = ["services/*"]                file = ".env.dev"

  Targets are named <project>/<env> (here api/dev), so \`envvault tree pull api\` pulls all of a project's
  environments. Run inside a project folder, tree commands act on that project only. Two targets that would write
  the same file or the same hub environment are an error. \`envvault tree init --monorepo\` writes a starter.
`,
    );

  tree
    .command("init")
    .description("Create an example envvault.toml (or .json) in this directory")
    .option("--format <fmt>", "toml or json", "toml")
    .option("--monorepo", `Write a root config with include, plus one sample project config in ${MONOREPO_PROJECT_DIR}/`)
    .option("--force", "Overwrite an existing config")
    .action((opts) => {
      const format = opts.format as string;
      if (format !== "json" && format !== "toml") throw new Error('--format must be "toml" or "json".');
      const existing = findTreeFile(process.cwd());
      if (existing && !opts.force) throw new Error(`${rel(existing)} already exists (use --force to overwrite).`);
      const path = resolve(`envvault.${format}`);
      if (!opts.monorepo) {
        writeFileSync(path, TREE_TEMPLATES[format]);
        success(`Created ${rel(path)}`);
        hint("Edit the project / env / paths, then run `envvault pull` here to sync every target.");
        return;
      }
      const templates = monorepoTemplates()[format];
      const projectDir = resolve(MONOREPO_PROJECT_DIR);
      const projectPath = resolve(projectDir, `envvault.${format}`);
      const taken = findTreeFile(projectDir);
      if (taken && !opts.force) throw new Error(`${rel(taken)} already exists (use --force to overwrite).`);
      mkdirSync(projectDir, { recursive: true });
      writeFileSync(path, templates.root);
      writeFileSync(projectPath, templates.project);
      success(`Created ${rel(path)} and ${rel(projectPath)}`);
      hint("Add a folder with its own config for each project, then run `envvault tree list` to check them.");
    });

  tree
    .command("list")
    .alias("ls")
    .description("Show every target and where it syncs")
    .argument("[targets...]", "Limit to these targets (a prefix selects a subtree)")
    .option("-c, --config <path>", CONFIG_OPTION)
    .option("--offline", "Don't ask the hub what you have access to")
    .option("--json", "Machine-readable output")
    .action(async (names: string[], opts) => {
      const loaded = loadTreeTargets(process.cwd(), opts.config as string | undefined);
      if (!loaded) throw new Error("No envvault.json or envvault.toml here or in a parent directory.");
      const targets = filterTargets(loaded.targets, names);

      // Conflicts anywhere in the config are errors (the exit code says so); a missing file is only a warning,
      // because a push skips that target.
      const checked = validateTargets(loaded.allTargets, { push: true });
      const shown = new Set(targets.map((t) => t.name));
      const errors = checked.errors;
      const warnings = checked.warnings.filter((w) => w.targets.every((n) => shown.has(n)));
      if (errors.length) process.exitCode = 1;

      // What you may do with each target, when logged in and the hub answers.
      const base = loadConfig();
      const config = loaded.remote ? { ...base, remote: loaded.remote } : base;
      const access = opts.offline ? new Map() : await loadTargetAccess(config, targets);
      const known = [...access.values()].some((a) => a !== undefined);
      const describe = (t: (typeof targets)[number]) => {
        const a = access.get(t);
        if (a === undefined) return "";
        if (a !== null) return describeAccess(a.level, a.caps);
        return t.create ? c.green("not found: push creates it") : c.yellow("not found or no access");
      };

      if (opts.json) {
        return printJson({
          config: loaded.treeFile.path,
          targets: targets.map((t) => ({
            ...t,
            access: access.get(t) === undefined ? undefined : access.get(t) === null ? "none" : describe(t),
            create: t.create,
          })),
          errors,
          warnings,
        });
      }
      info(`${c.dim("Config")} ${rel(loaded.treeFile.path)}`);
      printTable(
        known
          ? ["TARGET", "PROJECT/ENV", "WORKSPACE", "FILE", "SOURCE", "ACCESS"]
          : ["TARGET", "PROJECT/ENV", "WORKSPACE", "FILE", "SOURCE"],
        targets.map((t) => [
          t.name, `${t.project}/${t.env}`, t.tenant ?? "", rel(t.file), `(${rel(t.source.file)})`,
          ...(known ? [describe(t)] : []),
        ]),
      );
      for (const e of errors) console.error(`${c.red("error:")} ${e.message}`);
      for (const w of warnings) warn(w.message);
      if (!opts.offline && !known) hint("Log in to see your access to each target.");
      else if (known && [...access.values()].some((a) => a === null)) {
        hint("Targets that aren't found (or hidden from you) fail to sync; add --skip-denied to skip them, or create = true to have push create them.");
      }
    });

  for (const direction of ["pull", "push"] as const) {
    const cmd = tree
      .command(direction)
      .description(
        direction === "pull" ? "Pull every target's environment into its file" : "Push every target's file to its environment",
      )
      .argument("[targets...]", "Limit to these targets (a prefix selects a subtree)")
      .option("-c, --config <path>", CONFIG_OPTION)
      .option("-t, --tenant <idOrSlug>", "Workspace override for all targets")
      .option("-w, --workspace <idOrSlug>", "Same as --tenant")
      .option("-n, --dry-run", "Show what would happen, including targets you have no access to")
      .option("-i, --interactive", `Choose which targets to ${direction} from a list`)
      .option("--skip-denied", "Report targets you have no access to as skipped instead of failing")
      .option(
        "--groups",
        direction === "pull"
          ? "Always write `# @group name` lines (by default only when the environment has groups)"
          : "Always read the file's groups, even with no `# @group` lines",
      )
      .option("--no-groups", direction === "pull" ? "Never write `# @group name` lines" : "Ignore `# @group name` lines in the file");
    if (direction === "push") {
      cmd.option("--create", "Create missing projects and environments first (or set create = true in the config)");
    }
    cmd.action((names: string[], opts) => syncTree(direction, names, opts));
  }
}
