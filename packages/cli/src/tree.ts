import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { parse as parseToml } from "smol-toml";
import { globDirectories, hasGlob } from "./glob.js";
import { satisfies, validRange } from "./semver.js";
import { rel } from "./ui.js";
import { CLI_VERSION } from "./version.js";

/** Config file names searched in the current directory (exactly one may exist). */
export const TREE_FILE_NAMES = ["envvault.json", "envvault.toml"] as const;

/** Settings that cascade from the root down through every node. */
export type TreeSettings = {
  tenant?: string;
  project?: string;
  env?: string;
  /** Env file, relative to the node's directory (default: ".env"). */
  file?: string;
  /** Pull only: merge into the existing file instead of overwriting. */
  merge?: boolean;
  /** Push only: create the project / environment on the hub when it doesn't exist yet. */
  create?: boolean;
};

export type TreeNode = TreeSettings & {
  /** Directory relative to the parent node (default: the node's key). */
  path?: string;
  /** `false` makes this node a pure grouping directory (not synced itself). */
  sync?: boolean;
  children?: Record<string, TreeNode>;
};

/** One `[env.<name>]` table of a project config: a single environment of that project. */
export type EnvEntry = TreeSettings & {
  /** `false` leaves this environment out of every sync. */
  sync?: boolean;
};

export type TreeConfig = TreeSettings & {
  /** Root only. */
  remote?: string;
  /** Root only: the CLI versions this config works with (a semver range, e.g. ">=0.4.0"). */
  requires?: string;
  /** Root only: directories (globs allowed) that hold their own envvault.toml / envvault.json. */
  include?: string[];
  /** A project config: `false` leaves the whole project out of every sync. */
  sync?: boolean;
  /** A project config: one target per environment, from `[env.<name>]` tables. */
  envs?: Record<string, EnvEntry>;
  tree?: Record<string, TreeNode>;
};

export type TreeFile = {
  path: string;
  dir: string;
  config: TreeConfig;
};

/** Where a target was defined: the config file and the key in it (e.g. `tree.web.children.api`). */
export type TargetSource = {
  file: string;
  key: string;
};

/** One resolved sync target: a directory/file bound to project + env. */
export type TreeTarget = {
  /** Slash-joined node keys, e.g. "apps/web". */
  name: string;
  dir: string;
  file: string;
  project: string;
  env: string;
  tenant?: string;
  merge: boolean;
  create: boolean;
  /** The config file and key this target came from (used in validation messages and `tree list`). */
  source: TargetSource;
};

const SETTING_KEYS = ["tenant", "project", "env", "file"] as const;

export function findTreeFile(dir: string): string | null {
  const found = TREE_FILE_NAMES.map((n) => join(dir, n)).filter(existsSync);
  if (found.length > 1) {
    throw new Error(
      `Multiple config files found (${found.join(", ")}). Keep only one.`,
    );
  }
  return found[0] ?? null;
}

/** The nearest config file in `start` or any parent directory (like git finds `.git`). */
export function findTreeFileUp(start: string): string | null {
  let dir = resolve(start);
  for (;;) {
    const found = findTreeFile(dir);
    if (found) return found;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function expectString(
  value: unknown,
  where: string,
  key: string,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${where}: "${key}" must be a non-empty string`);
  }
  return value.trim();
}

function validateNode(raw: unknown, where: string): TreeNode {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${where}: expected a table/object`);
  }
  const r = raw as Record<string, unknown>;
  const node: TreeNode = {};
  for (const key of [...SETTING_KEYS, "path"] as const) {
    const v = expectString(r[key], where, key);
    if (v !== undefined) node[key] = v;
  }
  // "workspace" is the name people use; the hub calls it a tenant. Accept either, never both.
  const workspace = expectString(r.workspace, where, "workspace");
  if (workspace !== undefined) {
    if (node.tenant !== undefined) throw new Error(`${where}: set "workspace" or "tenant", not both`);
    node.tenant = workspace;
  }
  for (const key of ["merge", "create", "sync"] as const) {
    if (r[key] === undefined) continue;
    if (typeof r[key] !== "boolean") {
      throw new Error(`${where}: "${key}" must be true or false`);
    }
    node[key] = r[key] as boolean;
  }
  if (r.children !== undefined) {
    node.children = validateNodes(r.children, `${where}.children`);
  }
  return node;
}

function validateNodes(raw: unknown, where: string): Record<string, TreeNode> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${where}: expected a table/object of nodes`);
  }
  const out: Record<string, TreeNode> = {};
  for (const [key, value] of Object.entries(raw)) {
    out[key] = validateNode(value, `${where}.${key}`);
  }
  return out;
}

/** The `env` tables of a project config: each is one environment, named by its key unless it sets `env`. */
function validateEnvTable(raw: unknown, where: string): Record<string, EnvEntry> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${where}: expected a table/object of environments`);
  }
  const out: Record<string, EnvEntry> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (!name.trim()) throw new Error(`${where}: an environment name can't be empty`);
    const { path, children, ...entry } = validateNode(value, `${where}.${name}`);
    if (path !== undefined || children !== undefined) {
      throw new Error(
        `${where}.${name}: "${path !== undefined ? "path" : "children"}" isn't allowed in an environment table ` +
          "(its file is relative to this config's directory; use [tree.*] nodes for nested directories)",
      );
    }
    out[name] = entry;
  }
  return out;
}

function validateInclude(raw: unknown): string[] {
  if (!Array.isArray(raw) || !raw.every((e) => typeof e === "string" && e.trim())) {
    throw new Error('config: "include" must be a list of directory names, e.g. include = ["backend/cli", "module/*"]');
  }
  if (!raw.length) throw new Error('config: "include" is empty; list at least one directory, or remove it');
  return raw.map((e: string) => e.trim());
}

export function parseTreeConfig(text: string, format: "json" | "toml"): TreeConfig {
  let raw: unknown;
  try {
    raw = format === "json" ? JSON.parse(text) : parseToml(text);
  } catch (err) {
    // TOML cannot hold `env = "dev"` and `[env.admin]` together; say so in envvault's terms.
    if (format === "toml" && /^\s*env\s*=/m.test(text) && /^\s*\[env\./m.test(text)) {
      throw new Error(
        'config: "env" is set as a name (env = "...") and as tables ([env.<name>]) in the same file. ' +
          'Use one form: a single env = "dev", or one [env.<name>] table per environment.',
      );
    }
    throw err;
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Config root must be an object");
  }
  const r = raw as Record<string, unknown>;
  // `env` is a name ("dev") or, in a project config, a table of environments ([env.dev], [env.prod]).
  const envTable = r.env !== undefined && r.env !== null && typeof r.env === "object";
  const root = validateNode({ ...r, tree: undefined, children: undefined, env: envTable ? undefined : r.env }, "config");
  const config: TreeConfig = { ...root };
  delete (config as TreeNode).path;
  const remote = expectString(r.remote, "config", "remote");
  if (remote) config.remote = remote.replace(/\/$/, "");
  const requires = expectString(r.requires, "config", "requires");
  if (requires !== undefined) {
    if (!validRange(requires)) {
      throw new Error(`config: "requires" must be a version range such as ">=0.4.0" or "^0.4.0", got "${requires}"`);
    }
    config.requires = requires;
  }
  if (r.include !== undefined) config.include = validateInclude(r.include);
  if (r.tree !== undefined) config.tree = validateNodes(r.tree, "tree");
  if (envTable) {
    if (config.include) {
      throw new Error(
        'config: "include" and [env.*] tables can\'t share a file. A root config lists projects with "include" and keeps ' +
          'a single default "env" name; each project\'s own config holds its [env.*] tables.',
      );
    }
    if (config.tree) throw new Error("config: use either [env.*] tables or [tree.*] nodes in one file, not both");
    if (config.file !== undefined) {
      throw new Error('config: a top-level "file" can\'t be combined with [env.*] tables; set "file" on each environment');
    }
    config.envs = validateEnvTable(r.env, "env");
  }
  return config;
}

/**
 * Load the config from an explicit `file`, else the nearest envvault.json / envvault.toml in
 * `dir` or a parent. Null if there is none.
 */
export function loadTreeFile(dir: string, file?: string): TreeFile | null {
  const path = file ? resolve(dir, file) : findTreeFileUp(dir);
  if (!path) return null;
  if (!existsSync(path)) throw new Error(`Config file not found: ${path}`);
  const format = path.endsWith(".toml") ? "toml" : "json";
  try {
    const config = parseTreeConfig(readFileSync(path, "utf8"), format);
    return { path, dir: resolve(path, ".."), config };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid ${relative(dir, path) || path}: ${msg}`);
  }
}

/** The settings a node starts from: what the root (or the including root) says, minus `file`. */
function sharedSettings(config: TreeSettings): TreeSettings {
  const out: TreeSettings = {};
  for (const k of ["tenant", "project", "env"] as const) if (config[k] !== undefined) out[k] = config[k];
  if (config.merge !== undefined) out.merge = config.merge;
  if (config.create !== undefined) out.create = config.create;
  return out;
}

function makeTarget(
  file: TreeFile,
  name: string,
  nodeDir: string,
  s: TreeSettings,
  key: string,
  fallbackProject?: string,
): TreeTarget {
  const project = s.project ?? fallbackProject;
  if (!project) {
    throw new Error(`Target "${name}": no project. Set "project" on it or at the config root.`);
  }
  const envFile = s.file ?? ".env";
  return {
    name,
    dir: nodeDir,
    file: isAbsolute(envFile) ? envFile : join(nodeDir, envFile),
    project,
    env: (s.env ?? "default").toLowerCase(),
    tenant: s.tenant,
    merge: s.merge ?? false,
    create: s.create ?? false,
    source: { file: file.path, key },
  };
}

/** Walk `[tree.*]` nodes depth-first; settings cascade parent → child and a node's path is joined onto its parent's. */
function walkNodes(
  file: TreeFile,
  nodes: Record<string, TreeNode>,
  parentDir: string,
  parentName: string,
  inherited: TreeSettings,
  parentKey: string,
  out: TreeTarget[],
): void {
  for (const [key, node] of Object.entries(nodes)) {
    const nodeDir = resolve(parentDir, node.path ?? key);
    const name = parentName ? `${parentName}/${key}` : key;
    const sourceKey = parentKey ? `${parentKey}.children.${key}` : `tree.${key}`;
    const settings: TreeSettings = { ...inherited };
    for (const k of SETTING_KEYS) if (node[k] !== undefined) settings[k] = node[k];
    if (node.merge !== undefined) settings.merge = node.merge;
    if (node.create !== undefined) settings.create = node.create;

    if (node.sync !== false) {
      // Nodes without an explicit project fall back to inheritance, then the key.
      out.push(makeTarget(file, name, nodeDir, settings, sourceKey, settings.project ?? key));
    }
    if (node.children) walkNodes(file, node.children, nodeDir, name, settings, sourceKey, out);
  }
}

/**
 * Resolve one project config (an included file, or a standalone one with `[env.*]` tables).
 *
 * Settings inherit root → project file → environment table, the nearest one winning per key. A root's `file` is not
 * inherited: every environment names its own. Targets are named `<project>/<env table key>`; a project with a single
 * `env` (and no tree) is one target named `<project>/<env>`, like the table form.
 */
export function resolveProjectTargets(file: TreeFile, inherited: TreeSettings, included: boolean): TreeTarget[] {
  const { config, dir } = file;
  const base: TreeSettings = { ...sharedSettings(inherited), ...sharedSettings(config) };

  if (config.envs) {
    const out: TreeTarget[] = [];
    for (const [key, entry] of Object.entries(config.envs)) {
      const s: TreeSettings = { ...base, ...sharedSettings(entry), env: (entry.env ?? key).trim() };
      if ((entry.sync ?? config.sync ?? true) === false) continue;
      if (!s.project) {
        throw new Error(
          `${rel(file.path)}: [env.${key}] has no project. Set "project" in this file (or in the root config).`,
        );
      }
      out.push(makeTarget(file, `${s.project}/${key}`, dir, { ...s, file: entry.file }, `env.${key}`));
    }
    return out;
  }

  const withFile: TreeSettings = config.file !== undefined ? { ...base, file: config.file } : base;
  if (config.tree) {
    const out: TreeTarget[] = [];
    walkNodes(file, config.tree, dir, "", withFile, "", out);
    return out;
  }
  if (config.sync === false) return [];
  if (!included) return [makeTarget(file, ".", dir, withFile, "(config root)")];
  const project = base.project ?? rel(dir);
  const env = (withFile.env ?? "default").toLowerCase();
  return [makeTarget(file, `${project}/${env}`, dir, { ...withFile, project }, "(config root)")];
}

/**
 * Resolve one config on its own: the root's `[tree.*]` nodes (or the root itself as one target), or a standalone
 * project's `[env.*]` tables. A root with `include` and no tree is only shared settings, so it has no target of its
 * own; its included projects are resolved by `resolveRoot`.
 */
export function resolveTargets(treeFile: TreeFile): TreeTarget[] {
  const { config, dir } = treeFile;
  if (config.envs) return resolveProjectTargets(treeFile, {}, false);

  const targets: TreeTarget[] = [];
  const rootSettings: TreeSettings = {};
  for (const k of SETTING_KEYS) if (config[k] !== undefined) rootSettings[k] = config[k];
  if (config.merge !== undefined) rootSettings.merge = config.merge;
  if (config.create !== undefined) rootSettings.create = config.create;

  if (config.tree) {
    walkNodes(treeFile, config.tree, dir, "", rootSettings, "", targets);
  } else if (!config.include) {
    targets.push(makeTarget(treeFile, ".", dir, rootSettings, "(config root)"));
  }
  return targets;
}

/** An included directory and the config file found in it. */
export type IncludedDir = { dir: string; configPath: string; entry: string };

/**
 * The directories a root config includes, in the order listed (globs in alphabetical order), each with its config
 * file. Nothing is skipped silently: an explicit entry with no config file is an error, and so is a glob that
 * matches no directory with one. Directories a glob matches that have no config are ignored.
 */
export function expandIncludes(root: TreeFile): IncludedDir[] {
  const where = (entry: string) => `${rel(root.path)}: include "${entry}"`;
  const found: IncludedDir[] = [];
  const seen = new Set<string>();
  const add = (dir: string, configPath: string, entry: string) => {
    if (seen.has(configPath)) return; // listed twice (e.g. by a glob and by name): the same file, not two projects
    seen.add(configPath);
    found.push({ dir, configPath, entry });
  };

  for (const entry of root.config.include ?? []) {
    const outside = isAbsolute(entry) || /^\.\.(\/|\\|$)/.test(normalize(entry));
    if (outside) {
      throw new Error(
        `${where(entry)} must be a directory inside ${rel(root.dir)}, so a project's folder can find the root that includes it.`,
      );
    }
    if (hasGlob(entry)) {
      const withConfig = globDirectories(root.dir, entry)
        .filter((dir) => dir !== root.dir)
        .map((dir) => ({ dir, configPath: findTreeFile(dir) }))
        .filter((m): m is { dir: string; configPath: string } => m.configPath !== null);
      if (!withConfig.length) {
        throw new Error(`${where(entry)} matches no directory that has an ${TREE_FILE_NAMES.join(" or ")}.`);
      }
      for (const m of withConfig) add(m.dir, m.configPath, entry);
      continue;
    }
    const dir = resolve(root.dir, entry);
    if (!isDirectory(dir)) throw new Error(`${where(entry)}: no such directory (${rel(dir)}).`);
    const configPath = findTreeFile(dir);
    if (!configPath) throw new Error(`${where(entry)}: ${rel(dir)} has no ${TREE_FILE_NAMES.join(" or ")}.`);
    add(dir, configPath, entry);
  }
  return found;
}

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** Load an included project config and refuse what only a root may say. */
function loadIncluded(inc: IncludedDir, root: TreeFile): TreeFile {
  const file = loadTreeFile(root.dir, inc.configPath)!;
  const rootOnly = (key: string) =>
    new Error(
      `${rel(file.path)}: "${key}" can only be set in the root config (${rel(root.path)}); ` +
        (key === "include" ? "included files can't include more files (one level only)." : "remove it from this file."),
    );
  if (file.config.include) throw rootOnly("include");
  if (file.config.remote !== undefined) throw rootOnly("remote");
  if (file.config.requires !== undefined) throw rootOnly("requires");
  return file;
}

/** Every target of a root config: its own `[tree.*]` nodes, then each included project's. */
export function resolveRoot(root: TreeFile): TreeTarget[] {
  const targets = resolveTargets(root);
  const inherited = sharedSettings(root.config);
  for (const inc of expandIncludes(root)) {
    targets.push(...resolveProjectTargets(loadIncluded(inc, root), inherited, true));
  }
  return targets;
}

/** The config needs a newer CLI than the one running. Never swallowed: an old CLI would otherwise skip what it can't read. */
export class ConfigVersionError extends Error {}

function checkRequires(file: TreeFile, version: string): void {
  const range = file.config.requires;
  if (range && !satisfies(version, range)) {
    throw new ConfigVersionError(
      `${rel(file.path)} requires envvault ${range}, but this is ${version}. Upgrade with: npm i -g @iserp/envvault`,
    );
  }
}

/** The root config that includes `project`'s directory, found by walking up; null when none does. */
function findIncluder(project: TreeFile): TreeFile | null {
  const includers: TreeFile[] = [];
  for (let dir = dirname(project.dir); ; dir = dirname(dir)) {
    const path = findTreeFile(dir);
    if (path) {
      const candidate = loadTreeFile(dir, path)!;
      if (candidate.config.include && expandIncludes(candidate).some((inc) => inc.dir === project.dir)) {
        includers.push(candidate);
      }
    }
    if (dirname(dir) === dir) break;
  }
  if (includers.length > 1) {
    throw new Error(
      `${rel(project.path)} is included by more than one root config: ${includers.map((r) => rel(r.path)).join(", ")}. ` +
        "Keep it in one, so its settings have a single source.",
    );
  }
  return includers[0] ?? null;
}

type Located = { nearest: TreeFile; includer?: TreeFile };

/**
 * The config a command runs under: the nearest one (or the explicit `file`), plus the root that includes it when it
 * is an included project's own config. Checks `requires` on the config that carries it.
 */
function locateTree(cwd: string, file: string | undefined, version: string): Located | null {
  const nearest = loadTreeFile(cwd, file);
  if (!nearest) return null;
  const includer = nearest.config.include ? null : findIncluder(nearest);
  checkRequires(includer ?? nearest, version);
  return includer ? { nearest, includer } : { nearest };
}

/** Everything a command needs from the config: where it was run, which targets it covers, and the shared settings. */
export type LoadedTree = {
  /** The nearest config (or the explicit one): where the command was run from. */
  treeFile: TreeFile;
  /** When `treeFile` is an included project's config: the root that includes it. */
  rootFile?: TreeFile;
  /** What this command acts on: the whole config from a root, one project from inside its folder. */
  targets: TreeTarget[];
  /** Every target of the config, which is what validation checks even when `targets` is one project. */
  allTargets: TreeTarget[];
  remote?: string;
  /** The top-level settings in effect here (the project's own over the root's). */
  settings: TreeSettings;
};

function effectiveSettings({ nearest, includer }: Located): TreeSettings {
  const own: TreeSettings = { ...sharedSettings(nearest.config) };
  if (nearest.config.file !== undefined) own.file = nearest.config.file;
  return includer ? { ...sharedSettings(includer.config), ...own } : own;
}

/** Just the remote and default settings in effect here, without resolving every target. */
export function loadTreeSettings(
  cwd: string,
  version = CLI_VERSION,
): { path: string; dir: string; remote?: string; settings: TreeSettings } | null {
  const loc = locateTree(cwd, undefined, version);
  if (!loc) return null;
  const owner = loc.includer ?? loc.nearest;
  return { path: owner.path, dir: loc.nearest.dir, remote: owner.config.remote, settings: effectiveSettings(loc) };
}

/**
 * Load the config for a command. From a root, every target. From inside an included project's folder, that
 * project's targets with the root's settings applied (and every target still checked by validation). A project
 * that no root includes is standalone, as before.
 */
export function loadTree(cwd: string, file?: string, version = CLI_VERSION): LoadedTree | null {
  const loc = locateTree(cwd, file, version);
  if (!loc) return null;
  const { nearest, includer } = loc;
  const root = includer ?? nearest;
  const allTargets = root.config.include ? resolveRoot(root) : resolveTargets(nearest);
  return {
    treeFile: nearest,
    rootFile: includer,
    targets: includer ? allTargets.filter((t) => t.source.file === nearest.path) : allTargets,
    allTargets,
    remote: root.config.remote,
    settings: effectiveSettings(loc),
  };
}

/** Match `.`-style names or plain keys; a prefix selects a whole subtree. */
export function filterTargets(targets: TreeTarget[], names: string[]): TreeTarget[] {
  if (!names.length) return targets;
  const picked = targets.filter((t) =>
    names.some((n) => t.name === n || t.name.startsWith(`${n}/`)),
  );
  const missing = names.filter(
    (n) => !targets.some((t) => t.name === n || t.name.startsWith(`${n}/`)),
  );
  if (missing.length) {
    throw new Error(
      `Unknown target(s): ${missing.join(", ")}. Known: ${targets.map((t) => t.name).join(", ")}`,
    );
  }
  return picked;
}

export const TREE_TEMPLATES = {
  json: `{
  "remote": "https://envvault.example.com",
  "workspace": "my-team",
  "project": "my-app",
  "env": "default",
  "create": true,
  "tree": {
    "root": { "path": ".", "file": ".env" },
    "web": {
      "path": "apps/web",
      "env": "staging",
      "children": {
        "api": { "path": "../api", "project": "my-api" }
      }
    }
  }
}
`,
  toml: `remote = "https://envvault.example.com"
workspace = "my-team"   # must already exist on the hub; the CLI never creates workspaces
project = "my-app"      # defaults cascade to every node below
env = "default"
create = true           # push creates a missing project / environment (omit to refuse instead)

[tree.root]
path = "."
file = ".env"

[tree.web]
path = "apps/web"
env = "staging"

[tree.web.children.api]
path = "../api"        # relative to the parent node's directory
project = "my-api"
`,
} as const;

/** The sample project `tree init --monorepo` writes next to the root, so the layout is visible. */
export const MONOREPO_PROJECT_DIR = "services/api";

/** What `tree init --monorepo` writes: a root that includes `services/*`, and one sample project config. */
export function monorepoTemplates(version = CLI_VERSION): Record<"toml" | "json", { root: string; project: string }> {
  const [major, minor] = version.split(".");
  const requires = `>=${major}.${minor}.0`;
  return {
    toml: {
      root: `remote = "https://envvault.example.com"
workspace = "my-team"      # must already exist on the hub; the CLI never creates workspaces
env = "dev"                # default environment for included projects that name none
create = true              # push creates a missing project / environment (omit to refuse instead)
requires = "${requires}"      # an older CLI stops with an upgrade hint
include = ["services/*"]   # directories that hold their own envvault.toml / envvault.json
`,
      project: `# ${MONOREPO_PROJECT_DIR}/envvault.toml: one project, one [env.<name>] table per environment.
project = "api"

[env.dev]
file = ".env.dev"          # relative to this file's directory

[env.prod]
file = ".env.prod"
`,
    },
    json: {
      root: `{
  "remote": "https://envvault.example.com",
  "workspace": "my-team",
  "env": "dev",
  "create": true,
  "requires": "${requires}",
  "include": ["services/*"]
}
`,
      project: `{
  "project": "api",
  "env": {
    "dev": { "file": ".env.dev" },
    "prod": { "file": ".env.prod" }
  }
}
`,
    },
  };
}

const inside = (parent: string, child: string) =>
  child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

/**
 * The targets a directory belongs to: those whose directory is the deepest that still contains `cwd`. Several
 * targets share a directory when a project's environments each keep a file there. Empty when `cwd` is outside every
 * target.
 */
export function targetsForDir(targets: TreeTarget[], cwd: string): TreeTarget[] {
  const here = resolve(cwd);
  const containing = targets.filter((t) => inside(t.dir, here));
  const deepest = Math.max(0, ...containing.map((t) => t.dir.length));
  return containing.filter((t) => t.dir.length === deepest);
}

/** The first target of `targetsForDir`; undefined when `cwd` is outside every target. */
export function targetForDir(targets: TreeTarget[], cwd: string): TreeTarget | undefined {
  return targetsForDir(targets, cwd)[0];
}
