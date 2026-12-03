import { DEFAULT_ENV_NAME } from "@envvault/shared";
import type { EnvVaultConfig } from "./config.js";
import {
  ConfigVersionError,
  loadTree,
  loadTreeSettings,
  targetsForDir,
  type LoadedTree,
  type TreeSettings,
  type TreeTarget,
} from "./tree.js";
import { assertValidTargets } from "./tree-validate.js";
import { resolve } from "node:path";

/** What a command was told on its own command line. */
export type TargetFlags = {
  project?: string;
  env?: string;
  tenant?: string;
  /** `--workspace`: another name for `tenant`. */
  workspace?: string;
  file?: string;
  merge?: boolean;
  create?: boolean;
};

/** Where a command acts: flags first, then the nearest config's node for this directory. */
export type Context = {
  project?: string;
  env: string;
  tenant?: string;
  /** Absolute path of the env file (default `.env` next to the config node, or in cwd). */
  file: string;
  merge: boolean;
  /** Push creates a missing project / environment. */
  create: boolean;
  /** The config file that supplied settings, and which target of it. */
  source?: { path: string; target?: string };
};

/** The config for this directory (or the explicit `configPath`) with its targets, or null when there is none. */
export function loadTreeTargets(cwd = process.cwd(), configPath?: string): LoadedTree | null {
  return loadTree(cwd, configPath);
}

/**
 * Choose among the targets that share the current directory (a project keeps one file per environment there).
 * `-e` / `-p` pick one; with nothing to go on this is an error, because guessing would act on the wrong environment.
 */
function pickTarget(candidates: TreeTarget[], flags: TargetFlags): TreeTarget | undefined {
  if (candidates.length <= 1) return candidates[0];
  const list = candidates.map((t) => `${t.name} (${t.project}/${t.env})`).join(", ");
  const env = flags.env?.trim().toLowerCase();
  if (!env && !flags.project) {
    throw new Error(
      `${candidates.length} targets share this directory: ${list}. ` +
        "Pass -e <environment> to pick one, or run `envvault tree pull` / `tree push` for all of them.",
    );
  }
  const narrowed = candidates.filter(
    (t) => (!flags.project || t.project === flags.project) && (!env || t.env === env),
  );
  if (narrowed.length === 1) return narrowed[0];
  if (narrowed.length > 1) {
    throw new Error(`More than one target here matches: ${narrowed.map((t) => t.name).join(", ")}. Pass -e <environment> or -f <file> to pick one.`);
  }
  if (flags.file) return undefined; // the file was named, so what the flags say is what is used
  const asked = [flags.project, env && `environment "${env}"`].filter(Boolean).join(" ");
  throw new Error(`No target here for ${asked}. This directory has: ${list}. Pass -f <file> to use a file of your own.`);
}

/**
 * Settings for one command. Precedence: command-line flags, then the config node for the
 * current directory (or the config's root settings), then your saved defaults.
 *
 * `strict` (pull / push) also stops on a config that can't be read or whose targets conflict; other commands
 * read a broken config leniently and leave that to the tree commands. A config that needs a newer CLI always stops.
 */
export function resolveContext(
  flags: TargetFlags,
  config: EnvVaultConfig,
  cwd = process.cwd(),
  opts: { strict?: boolean } = {},
): Context {
  let loaded: LoadedTree | null = null;
  let settings: TreeSettings | undefined;
  let treePath: string | undefined;
  let treeDir: string | undefined;
  try {
    loaded = loadTree(cwd);
    if (opts.strict && loaded) assertValidTargets(loaded.allTargets);
  } catch (err) {
    if (opts.strict || err instanceof ConfigVersionError) throw err;
    loaded = null;
    try {
      // a broken tree is reported by the tree commands; other commands fall back to the root's settings
      const light = loadTreeSettings(cwd);
      settings = light?.settings;
      treePath = light?.path;
      treeDir = light?.dir;
    } catch (inner) {
      if (inner instanceof ConfigVersionError) throw inner;
    }
  }
  if (loaded) {
    settings = loaded.settings;
    treePath = loaded.treeFile.path;
    treeDir = loaded.treeFile.dir;
  }

  // A config with only top-level settings is one target the root settings already describe, so saved defaults
  // still fill what it leaves out. Trees, project env tables and includes name real targets.
  const cfg = loaded?.treeFile.config;
  const named = Boolean(cfg?.tree || cfg?.envs || cfg?.include || loaded?.rootFile);
  const node = loaded && named ? pickTarget(targetsForDir(loaded.targets, cwd), flags) : undefined;
  const root = settings;

  const project = flags.project ?? node?.project ?? root?.project ?? config.defaultProject;
  const env = (flags.env ?? node?.env ?? root?.env ?? config.defaultEnv ?? DEFAULT_ENV_NAME)
    .trim()
    .toLowerCase();
  const tenant = flags.tenant ?? flags.workspace ?? node?.tenant ?? root?.tenant;
  const file = flags.file
    ? resolve(cwd, flags.file)
    : node?.file ?? resolve(treeDir ?? cwd, root?.file ?? ".env");
  const merge = flags.merge ?? node?.merge ?? root?.merge ?? false;
  const create = flags.create ?? node?.create ?? root?.create ?? false;

  return {
    project,
    env,
    tenant,
    file,
    merge,
    create,
    source: treePath ? { path: treePath, target: node?.name } : undefined,
  };
}

/** The project to act on, or an error that says how to set one. */
export function requireProject(ctx: Context): string {
  if (ctx.project) return ctx.project;
  throw new Error(
    "No project chosen. Pass -p <name>, run inside a directory with an envvault.toml / " +
      "envvault.json that sets one, or save a default with `envvault init -d <name>`.",
  );
}
