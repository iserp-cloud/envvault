import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { Command } from "commander";
import { registerTree } from "../packages/cli/src/commands/tree.js";
import { wantsWholeTree } from "../packages/cli/src/commands/sync.js";
import { resolveContext } from "../packages/cli/src/context.js";
import { globDirectories } from "../packages/cli/src/glob.js";
import { satisfies, validRange } from "../packages/cli/src/semver.js";
import {
  ConfigVersionError,
  filterTargets,
  loadTree,
  loadTreeFile,
  monorepoTemplates,
  parseTreeConfig,
  resolveTargets,
} from "../packages/cli/src/tree.js";
import { validateTargets } from "../packages/cli/src/tree-validate.js";
import { CLI_VERSION } from "../packages/cli/src/version.js";

const made: string[] = [];
/** A scratch repo from `{ "path/in/repo": "contents" }`. */
function repo(files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "envvault-inc-")));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** The settings of a target, without where the repo lives, for comparing shapes. */
const shape = (dir: string, t: ReturnType<typeof resolveTargets>[number]) => ({
  name: t.name,
  project: t.project,
  env: t.env,
  tenant: t.tenant,
  create: t.create,
  merge: t.merge,
  file: relative(dir, t.file),
});

const ROOT = `workspace = 'iserp-v2'
create = true
env = 'dev'
include = ['backend/cli', 'module/*']
`;

const MONOREPO = {
  "envvault.toml": ROOT,
  "backend/cli/envvault.toml": `project = 'backend-cli'\n\n[env.admin]\nfile = '.env.admin'\n\n[env.dev]\nfile = '.env.dev'\n`,
  "module/accounting/envvault.toml": `project = 'module-accounting'\nenv = 'admin'\nfile = '.env.admin'\n`,
  "module/billing/envvault.json": JSON.stringify({
    project: "module-billing",
    env: { dev: { file: ".env.dev" }, prod: { file: ".env.prod", create: false } },
  }),
  "module/docs/README.md": "no config in this one\n",
};

describe("a config without include resolves exactly as before", () => {
  const TOML = `remote = "http://hub.test"
project = "shop"
env = "dev"

[tree.root]
path = "."

[tree.web]
path = "apps/web"
env = "staging"

[tree.web.children.api]
path = "../api"
project = "shop-api"
tenant = "acme"
file = ".env.local"
`;

  it("gives the same targets, names, files and settings (snapshot)", () => {
    const dir = repo({ "envvault.toml": TOML });
    const file = loadTreeFile(dir)!;
    const source = (key: string) => ({ file: join(dir, "envvault.toml"), key });
    assert.deepEqual(resolveTargets(file), [
      { name: "root", dir, file: join(dir, ".env"), project: "shop", env: "dev", tenant: undefined, merge: false, create: false, source: source("tree.root") },
      { name: "web", dir: join(dir, "apps/web"), file: join(dir, "apps/web/.env"), project: "shop", env: "staging", tenant: undefined, merge: false, create: false, source: source("tree.web") },
      { name: "web/api", dir: join(dir, "apps/api"), file: join(dir, "apps/api/.env.local"), project: "shop-api", env: "staging", tenant: "acme", merge: false, create: false, source: source("tree.web.children.api") },
    ]);
    const loaded = loadTree(dir)!;
    assert.deepEqual(loaded.targets, resolveTargets(file));
    assert.deepEqual(loaded.allTargets, loaded.targets);
    assert.equal(loaded.rootFile, undefined);
    assert.equal(loaded.remote, "http://hub.test");
  });

  it("a config with no tree is still one target for the root, named '.'", () => {
    const dir = repo({ "envvault.toml": `project = "p"\nenv = "qa"\nfile = ".env.qa"\n` });
    assert.deepEqual(loadTree(dir)!.targets.map((t) => [t.name, t.project, t.env, relative(dir, t.file)]), [[".", "p", "qa", ".env.qa"]]);
  });

  it("a root-level sync, path or unknown key changes nothing, as before", () => {
    const cfg = parseTreeConfig(`project = "p"\nsync = false\npath = "x"\nwhatever = 1\n[tree.a]\n`, "toml");
    assert.deepEqual(
      resolveTargets({ path: "/r/e.toml", dir: "/r", config: cfg }).map((t) => [t.name, t.dir]),
      [["a", "/r/a"]],
    );
  });
});

describe("include: which projects a root pulls in", () => {
  it("resolves explicit directories and globs into one target list, named <project>/<env>", () => {
    const dir = repo(MONOREPO);
    const { targets } = loadTree(dir)!;
    assert.deepEqual(
      targets.map((t) => shape(dir, t)),
      [
        { name: "backend-cli/admin", project: "backend-cli", env: "admin", tenant: "iserp-v2", create: true, merge: false, file: "backend/cli/.env.admin" },
        { name: "backend-cli/dev", project: "backend-cli", env: "dev", tenant: "iserp-v2", create: true, merge: false, file: "backend/cli/.env.dev" },
        { name: "module-accounting/admin", project: "module-accounting", env: "admin", tenant: "iserp-v2", create: true, merge: false, file: "module/accounting/.env.admin" },
        { name: "module-billing/dev", project: "module-billing", env: "dev", tenant: "iserp-v2", create: true, merge: false, file: "module/billing/.env.dev" },
        { name: "module-billing/prod", project: "module-billing", env: "prod", tenant: "iserp-v2", create: false, merge: false, file: "module/billing/.env.prod" },
      ],
    );
    assert.equal(validateTargets(targets).errors.length, 0);
  });

  it("each target remembers its source file and key", () => {
    const dir = repo(MONOREPO);
    const byName = Object.fromEntries(loadTree(dir)!.targets.map((t) => [t.name, t.source]));
    assert.deepEqual(byName["backend-cli/admin"], { file: join(dir, "backend/cli/envvault.toml"), key: "env.admin" });
    assert.deepEqual(byName["module-accounting/admin"], { file: join(dir, "module/accounting/envvault.toml"), key: "(config root)" });
    assert.deepEqual(byName["module-billing/prod"], { file: join(dir, "module/billing/envvault.json"), key: "env.prod" });
  });

  it("a glob ignores directories without a config as long as it matches one", () => {
    const dir = repo(MONOREPO);
    assert.ok(existsSync(join(dir, "module/docs")));
    assert.ok(!loadTree(dir)!.targets.some((t) => t.dir.endsWith("docs")));
  });

  it("an explicit entry with no config file, or no directory, is an error", () => {
    const noConfig = repo({ "envvault.toml": "include = ['svc']\n", "svc/readme": "x" });
    assert.throws(() => loadTree(noConfig), /envvault\.toml: include "svc": .*svc has no envvault\.json or envvault\.toml/);
    const noDir = repo({ "envvault.toml": "include = ['nope']\n" });
    assert.throws(() => loadTree(noDir), /include "nope": no such directory/);
  });

  it("a glob that matches no directory with a config is an error, even if it matches directories", () => {
    const none = repo({ "envvault.toml": "include = ['module/*']\n" });
    assert.throws(() => loadTree(none), /include "module\/\*" matches no directory that has an envvault\.json or envvault\.toml/);
    const bare = repo({ "envvault.toml": "include = ['module/*']\n", "module/a/readme": "x", "module/b/readme": "x" });
    assert.throws(() => loadTree(bare), /include "module\/\*" matches no directory/);
  });

  it("an entry outside the root's directory, an empty list and a duplicate listing are handled", () => {
    const outside = repo({ "envvault.toml": "include = ['../elsewhere']\n" });
    assert.throws(() => loadTree(outside), /include "\.\.\/elsewhere" must be a directory inside/);
    const empty = repo({ "envvault.toml": "include = []\n" });
    assert.throws(() => loadTree(empty), /"include" is empty/);
    const wrongType = repo({ "envvault.toml": "include = 'a'\n" });
    assert.throws(() => loadTree(wrongType), /"include" must be a list of directory names/);
    // The same project named twice (by glob and by name) is one project, not a conflict.
    const twice = repo({
      "envvault.toml": "include = ['a/*', 'a/one']\n",
      "a/one/envvault.toml": `project = 'one'\nenv = 'dev'\n`,
    });
    assert.deepEqual(loadTree(twice)!.targets.map((t) => t.name), ["one/dev"]);
  });

  it("** matches nested directories; a directory with both config files is refused", () => {
    const deep = repo({
      "envvault.toml": "include = ['services/**']\n",
      "services/api/envvault.toml": `project = 'api'\n[env.dev]\n`,
      "services/team/worker/envvault.toml": `project = 'worker'\n[env.dev]\n`,
      "services/node_modules/pkg/envvault.toml": `project = 'ignored'\n`,
    });
    assert.deepEqual(loadTree(deep)!.targets.map((t) => t.name), ["api/dev", "worker/dev"]);
    const both = repo({
      "envvault.toml": "include = ['a']\n",
      "a/envvault.toml": "project = 'a'\n",
      "a/envvault.json": '{"project":"a"}',
    });
    assert.throws(() => loadTree(both), /Multiple config files/);
  });

  it("a root can keep a normal tree next to include", () => {
    const dir = repo({
      "envvault.toml": `project = 'site'\ninclude = ['svc']\n[tree.web]\npath = 'web'\nenv = 'prod'\n`,
      "svc/envvault.toml": `project = 'svc'\n[env.dev]\n`,
    });
    assert.deepEqual(loadTree(dir)!.targets.map((t) => [t.name, t.source.key]), [["web", "tree.web"], ["svc/dev", "env.dev"]]);
  });

  it("a root that only includes has no target of its own", () => {
    const dir = repo({ "envvault.toml": "include = ['svc']\n", "svc/envvault.toml": `project = 'svc'\nenv = 'dev'\n` });
    assert.deepEqual(loadTree(dir)!.targets.map((t) => t.name), ["svc/dev"]);
  });
});

describe("include: settings inherit root → project file → env table, nearest wins per key", () => {
  it("root env, workspace, create and merge flow down; the project and the table override per key", () => {
    const dir = repo({
      "envvault.toml": `workspace = 'root-ws'\ncreate = true\nmerge = true\nenv = 'dev'\nproject = 'shared'\ninclude = ['p']\n`,
      "p/envvault.toml": `workspace = 'project-ws'\ncreate = false\n\n[env.a]\n\n[env.b]\nworkspace = 'table-ws'\ncreate = true\nproject = 'elsewhere'\nenv = 'bee'\n`,
      "q/envvault.toml": `file = '.env.q'\n`,
    });
    writeFileSync(join(dir, "envvault.toml"), readFileSync(join(dir, "envvault.toml"), "utf8").replace("['p']", "['p', 'q']"));
    const t = Object.fromEntries(loadTree(dir)!.targets.map((x) => [x.name, x]));
    // project file over root; project inherited from the root
    assert.deepEqual([t["shared/a"]!.tenant, t["shared/a"]!.create, t["shared/a"]!.merge, t["shared/a"]!.env, t["shared/a"]!.project], ["project-ws", false, true, "a", "shared"]);
    // table over project file over root, and `env` renames the environment while the key names the target
    assert.deepEqual([t["elsewhere/b"]!.tenant, t["elsewhere/b"]!.create, t["elsewhere/b"]!.env, t["elsewhere/b"]!.project], ["table-ws", true, "bee", "elsewhere"]);
    // a project with only top-level settings is one target using the root's env and project
    assert.deepEqual([t["shared/dev"]!.env, t["shared/dev"]!.tenant, t["shared/dev"]!.create, relative(dir, t["shared/dev"]!.file)], ["dev", "root-ws", true, "q/.env.q"]);
  });

  it("the root's file is not inherited: each environment names its own", () => {
    const dir = repo({
      "envvault.toml": `file = '.env.root'\ninclude = ['p']\n`,
      "p/envvault.toml": `project = 'p'\n[env.dev]\n[env.prod]\nfile = '.env.prod'\n`,
    });
    const files = loadTree(dir)!.targets.map((t) => relative(dir, t.file));
    assert.deepEqual(files, ["p/.env", "p/.env.prod"]);
  });

  it("sync = false on an environment, or on the project, leaves it out", () => {
    const dir = repo({
      "envvault.toml": `include = ['a', 'b']\n`,
      "a/envvault.toml": `project = 'a'\n[env.dev]\n[env.old]\nsync = false\nfile = '.env.old'\n`,
      "b/envvault.toml": `project = 'b'\nsync = false\n[env.dev]\n`,
    });
    assert.deepEqual(loadTree(dir)!.targets.map((t) => t.name), ["a/dev"]);
  });

  it("a project with no project name anywhere is an error that names the file", () => {
    const dir = repo({ "envvault.toml": `include = ['p']\n`, "p/envvault.toml": `[env.dev]\nfile = '.env'\n` });
    assert.throws(() => loadTree(dir), /p\/envvault\.toml: \[env\.dev\] has no project/);
  });

  it("file and path in a project file resolve from that file's directory", () => {
    const dir = repo({
      "envvault.toml": `include = ['svc']\n`,
      "svc/envvault.toml": `project = 'svc'\n[tree.web]\npath = 'apps/web'\nfile = '.env.web'\n[tree.web.children.api]\npath = '../api'\n`,
      "svc2/envvault.toml": `project = 'svc2'\n[env.dev]\nfile = 'conf/dev.env'\n`,
    });
    writeFileSync(join(dir, "envvault.toml"), "include = ['svc', 'svc2']\n");
    const targets = loadTree(dir)!.targets;
    assert.deepEqual(targets.map((t) => [t.name, relative(dir, t.dir), relative(dir, t.file)]), [
      ["web", "svc/apps/web", "svc/apps/web/.env.web"],
      ["web/api", "svc/apps/api", "svc/apps/api/.env.web"],
      ["svc2/dev", "svc2", "svc2/conf/dev.env"],
    ]);
  });
});

describe("a project config: env tables, a single env, or a tree", () => {
  it("[env.*] tables, a top-level string env and [tree.*] each make targets", () => {
    const dir = repo({
      "envvault.toml": `include = ['a', 'b', 'c']\nenv = 'dev'\n`,
      "a/envvault.toml": `project = 'a'\n[env.dev]\n[env.prod]\n`,
      "b/envvault.toml": `project = 'b'\nenv = 'qa'\n`,
      "c/envvault.toml": `project = 'c'\n[tree.web]\n[tree.web.children.api]\nenv = 'prod'\n`,
    });
    assert.deepEqual(loadTree(dir)!.targets.map((t) => [t.name, t.env]), [
      ["a/dev", "dev"],
      ["a/prod", "prod"],
      ["b/qa", "qa"],
      ["web", "dev"],
      ["web/api", "prod"],
    ]);
  });

  it("using both forms of env in one file is an error", () => {
    assert.throws(() => parseTreeConfig(`project = 'p'\nenv = 'dev'\n[env.prod]\nfile = '.env.prod'\n`, "toml"), /set as a name .* and as tables/);
    assert.throws(() => parseTreeConfig(`project = 'p'\n[env.dev]\n[tree.web]\n`, "toml"), /either \[env\.\*\] tables or \[tree\.\*\] nodes/);
    assert.throws(() => parseTreeConfig(`project = 'p'\nfile = '.env'\n[env.dev]\n`, "toml"), /top-level "file" can't be combined with \[env\.\*\] tables/);
    assert.throws(() => parseTreeConfig(`[env.dev]\npath = 'x'\n`, "toml"), /env\.dev: "path" isn't allowed in an environment table/);
    assert.throws(() => parseTreeConfig(`env = ['a']\n`, "toml"), /expected a table\/object of environments/);
  });

  it("an included file is refused when it has include, remote or requires", () => {
    const nested = repo({ "envvault.toml": `include = ['a']\n`, "a/envvault.toml": `project = 'a'\ninclude = ['b']\n` });
    assert.throws(() => loadTree(nested), /a\/envvault\.toml: "include" can only be set in the root config .*one level only/);
    const remote = repo({ "envvault.toml": `include = ['a']\n`, "a/envvault.toml": `project = 'a'\nremote = 'http://x'\n` });
    assert.throws(() => loadTree(remote), /a\/envvault\.toml: "remote" can only be set in the root config/);
    const requires = repo({ "envvault.toml": `include = ['a']\n`, "a/envvault.toml": `project = 'a'\nrequires = '>=1'\n` });
    assert.throws(() => loadTree(requires), /a\/envvault\.toml: "requires" can only be set in the root config/);
  });
});

describe("include: targets are never merged or overridden", () => {
  it("the root's tree and an included file defining the same target is an error naming both files", () => {
    const dir = repo({
      "envvault.toml": `project = 'backend-cli'\ninclude = ['backend/cli']\n[tree.backend-cli]\npath = 'backend/cli'\nsync = false\n[tree.backend-cli.children.dev]\npath = '.'\nfile = '.env.dev'\nenv = 'dev'\n`,
      "backend/cli/envvault.toml": `project = 'backend-cli'\n[env.dev]\nfile = '.env.dev'\n`,
    });
    const { errors } = validateTargets(loadTree(dir)!.allTargets);
    assert.deepEqual(errors.map((e) => e.code).sort(), ["duplicate-environment", "duplicate-file", "duplicate-name"]);
    for (const e of errors) {
      assert.match(e.message, /envvault\.toml, tree\.backend-cli\.children\.dev/);
      assert.match(e.message, /backend\/cli\/envvault\.toml, env\.dev/);
    }
  });

  it("the same target in two included files is an error naming both files", () => {
    const dir = repo({
      "envvault.toml": `include = ['a', 'b']\n`,
      "a/envvault.toml": `project = 'shared'\n[env.dev]\n`,
      "b/envvault.toml": `project = 'shared'\n[env.dev]\n`,
    });
    const { errors } = validateTargets(loadTree(dir)!.allTargets);
    assert.deepEqual(errors.map((e) => e.code).sort(), ["duplicate-environment", "duplicate-name"]);
    for (const e of errors) {
      assert.match(e.message, /a\/envvault\.toml, env\.dev/);
      assert.match(e.message, /b\/envvault\.toml, env\.dev/);
    }
    assert.ok(errors.every((e) => /Fix:/.test(e.message)));
  });

  it("two environments of one project mapped to the same file is an error", () => {
    const dir = repo({ "envvault.toml": `include = ['a']\n`, "a/envvault.toml": `project = 'a'\n[env.dev]\nfile = '.env'\n[env.prod]\nfile = '.env'\n` });
    assert.deepEqual(validateTargets(loadTree(dir)!.allTargets).errors.map((e) => e.code), ["duplicate-file"]);
  });
});

describe("running inside a project folder", () => {
  let root: string;
  beforeEach(() => {
    root = repo({ ...MONOREPO, "backend/cli/src/index.ts": "", "envvault.toml": `remote = 'http://hub.test/'\n${ROOT}` });
  });

  it("inherits the root and covers that project only, while validation still sees every target", () => {
    for (const here of [join(root, "backend/cli"), join(root, "backend/cli/src")]) {
      const loaded = loadTree(here)!;
      assert.equal(loaded.treeFile.path, join(root, "backend/cli/envvault.toml"));
      assert.equal(loaded.rootFile!.path, join(root, "envvault.toml"));
      assert.deepEqual(loaded.targets.map((t) => t.name), ["backend-cli/admin", "backend-cli/dev"]);
      assert.equal(loaded.allTargets.length, 5);
      assert.equal(loaded.remote, "http://hub.test", "the hub comes from the root");
      assert.equal(loaded.settings.tenant, "iserp-v2");
      assert.equal(loaded.settings.env, "dev");
      assert.equal(loaded.targets[0]!.tenant, "iserp-v2");
    }
  });

  it("a project that no root includes is standalone, as before", () => {
    const alone = repo({ "svc/envvault.toml": `project = 'svc'\n[env.dev]\nfile = '.env.dev'\n`, "envvault.toml": `project = 'unrelated'\n` });
    const loaded = loadTree(join(alone, "svc"))!;
    assert.equal(loaded.rootFile, undefined);
    assert.deepEqual(loaded.targets.map((t) => t.name), ["svc/dev"]);
    assert.equal(loaded.targets[0]!.tenant, undefined);
    const single = repo({ "svc/envvault.toml": `project = 'svc'\n` });
    assert.deepEqual(loadTree(join(single, "svc"))!.targets.map((t) => t.name), ["."]);
  });

  it("an included project with a single env is named <project>/<env>, like the table form", () => {
    const dir = repo({
      "envvault.toml": `include = ['web']\n`,
      "web/envvault.toml": `project = 'web'\nenv = 'dev'\n`,
    });
    assert.deepEqual(loadTree(dir)!.targets.map((t) => t.name), ["web/dev"]);
  });

  it("two roots including the same directory is an error", () => {
    const dir = repo({
      "envvault.toml": `include = ['pkgs/app']\n`,
      "pkgs/envvault.toml": `include = ['app']\n`,
      "pkgs/app/envvault.toml": `project = 'app'\nenv = 'dev'\n`,
    });
    assert.throws(() => loadTree(join(dir, "pkgs/app")), /pkgs\/app\/envvault\.toml is included by more than one root config: .*pkgs\/envvault\.toml.*envvault\.toml/);
  });

  it("-c at a project file scopes to it; -c at the root covers everything", () => {
    assert.deepEqual(loadTree(root, "backend/cli/envvault.toml")!.targets.map((t) => t.name), ["backend-cli/admin", "backend-cli/dev"]);
    assert.equal(loadTree(join(root, "backend/cli"), join(root, "envvault.toml"))!.targets.length, 5, "from inside, -c names the root");
  });

  it("tree list shows only the project's targets from its folder, with each source", async () => {
    const cwd = process.cwd();
    const realLog = console.log;
    const realConfigDir = process.env.ENVVAULT_CONFIG_DIR;
    const out: string[] = [];
    process.env.ENVVAULT_CONFIG_DIR = join(root, ".cfg");
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    try {
      const list = async (where: string, ...flags: string[]) => {
        process.chdir(where);
        out.length = 0;
        const program = new Command().exitOverride();
        registerTree(program);
        await program.parseAsync(["node", "envvault", "tree", "list", "--offline", "--json", ...flags]);
        return JSON.parse(out.join("\n"));
      };
      const project = await list(join(root, "backend/cli"));
      assert.deepEqual(project.targets.map((t: { name: string }) => t.name), ["backend-cli/admin", "backend-cli/dev"]);
      assert.deepEqual(project.errors, []);
      assert.equal(project.targets[0].source.key, "env.admin");
      assert.equal(project.targets[0].source.file, join(root, "backend/cli/envvault.toml"));
      const all = await list(root);
      assert.equal(all.targets.length, 5);
      assert.deepEqual(all.warnings, [], "missing files are a push concern: plain list stays quiet");
      const checked = await list(root, "--check-files");
      assert.ok(checked.warnings.length > 0, "--check-files previews what a push would skip");
      // Prefix selection: `tree list backend-cli` and `tree pull backend-cli` pick every environment of a project.
      assert.deepEqual(filterTargets(loadTree(root)!.targets, ["module-billing"]).map((t) => t.name), ["module-billing/dev", "module-billing/prod"]);
    } finally {
      console.log = realLog;
      process.chdir(cwd);
      if (realConfigDir === undefined) delete process.env.ENVVAULT_CONFIG_DIR;
      else process.env.ENVVAULT_CONFIG_DIR = realConfigDir;
    }
  });
});

describe("plain pull / push inside a project with several environments", () => {
  let root: string;
  const cwd = process.cwd();
  beforeEach(() => {
    root = repo(MONOREPO);
  });
  afterEach(() => process.chdir(cwd));
  const defaults = { defaultProject: "saved", defaultEnv: "saved-env" };

  it("-e picks the environment and its file; nothing to go on is an error that lists them", () => {
    const here = join(root, "backend/cli");
    const dev = resolveContext({ env: "dev" }, defaults, here);
    assert.deepEqual([dev.project, dev.env, dev.tenant, dev.create, dev.file], ["backend-cli", "dev", "iserp-v2", true, join(here, ".env.dev")]);
    assert.equal(dev.source?.target, "backend-cli/dev");
    assert.throws(
      () => resolveContext({}, defaults, here),
      /2 targets share this directory: backend-cli\/admin \(backend-cli\/admin\), backend-cli\/dev \(backend-cli\/dev\)\. Pass -e <environment>/,
    );
    assert.throws(() => resolveContext({ env: "prod" }, defaults, here), /No target here for environment "prod"\. This directory has: backend-cli\/admin/);
    const own = resolveContext({ env: "prod", file: "x.env" }, defaults, here);
    assert.deepEqual([own.env, own.file], ["prod", join(here, "x.env")]);
  });

  it("a project with one environment needs no flag", () => {
    const ctx = resolveContext({}, defaults, join(root, "module/accounting"));
    assert.deepEqual([ctx.project, ctx.env, ctx.file], ["module-accounting", "admin", join(root, "module/accounting/.env.admin")]);
  });

  it("from the root's own folder it falls back to the root's settings, then saved defaults", () => {
    const ctx = resolveContext({}, defaults, root);
    assert.deepEqual([ctx.project, ctx.env, ctx.tenant, ctx.file], ["saved", "dev", "iserp-v2", join(root, ".env")]);
  });

  it("whole-tree sync follows the existing rule: from the folder holding the config, with several targets", () => {
    process.chdir(join(root, "backend/cli"));
    assert.equal(wantsWholeTree(false, false), true, "a project's folder syncs all of its environments");
    assert.equal(wantsWholeTree(true, false), false, "-e / -f narrow it");
    process.chdir(join(root, "backend/cli"));
    mkdirSync(join(root, "backend/cli/src"), { recursive: true });
    process.chdir(join(root, "backend/cli/src"));
    assert.equal(wantsWholeTree(false, false), false, "below it: not the whole project");
    assert.equal(wantsWholeTree(false, true), true, "--all from below");
    process.chdir(join(root, "module/accounting"));
    assert.equal(wantsWholeTree(false, false), false, "one target: just that target");
    process.chdir(root);
    assert.equal(wantsWholeTree(false, false), true, "the root with include syncs every project");
  });
});

describe("requires: the version guard", () => {
  it("fails with the required version, the installed one and the upgrade command", () => {
    const dir = repo({ ...MONOREPO, "envvault.toml": `requires = '>=0.5.0'\n${ROOT}` });
    assert.throws(
      () => loadTree(dir, undefined, "0.4.0"),
      (e: unknown) => {
        assert.ok(e instanceof ConfigVersionError);
        assert.match((e as Error).message, /envvault\.toml requires envvault >=0\.5\.0, but this is 0\.4\.0\. Upgrade with: npm i -g @iserp\/envvault/);
        return true;
      },
    );
    assert.ok(loadTree(dir, undefined, "0.5.0"), "satisfied");
    // from a project folder, the root's requirement still applies
    assert.throws(() => loadTree(join(dir, "backend/cli"), undefined, "0.4.0"), ConfigVersionError);
  });

  it("is never swallowed by commands that read the config leniently", () => {
    const dir = repo({ "envvault.toml": `requires = '>=99.0.0'\nproject = 'p'\n` });
    assert.throws(() => resolveContext({}, {}, dir), /requires envvault >=99\.0\.0, but this is /);
    assert.match(String(CLI_VERSION), /^\d+\.\d+\.\d+/);
  });

  it("must be a valid range", () => {
    assert.throws(() => parseTreeConfig(`requires = 'newer'\n`, "toml"), /"requires" must be a version range/);
    assert.equal(parseTreeConfig(`requires = '>=0.4.0'\n`, "toml").requires, ">=0.4.0");
  });

  it("the semver matcher handles the range forms people write", () => {
    const yes = [
      ["0.4.0", ">=0.4.0"], ["0.4.1", ">=0.4.0"], ["1.0.0", ">=0.4.0"], ["0.4.0", ">= 0.4.0"],
      ["0.4.9", "^0.4.0"], ["1.2.9", "^1.2.3"], ["1.9.0", "^1.2.3"], ["0.0.3", "^0.0.3"],
      ["1.2.9", "~1.2.3"], ["1.4.0", "1.x"], ["1.2.7", "1.2.x"], ["9.9.9", "*"], ["1.2.3", "1.2.3"], ["1.2.3", "=1.2.3"],
      ["0.4.5", ">=0.4.0 <0.5.0"], ["2.0.0", "0.4.x || >=2"], ["0.4.0", "0.4"], ["0.4.0", "v0.4.0"],
    ] as const;
    const no = [
      ["0.3.4", ">=0.4.0"], ["0.5.0", "^0.4.0"], ["2.0.0", "^1.2.3"], ["0.0.4", "^0.0.3"], ["1.3.0", "~1.2.3"],
      ["2.0.0", "1.x"], ["1.2.4", "1.2.3"], ["0.5.0", ">=0.4.0 <0.5.0"], ["1.0.0", "0.4.x || >=2"],
      ["0.4.0-beta.1", ">=0.4.0"], ["0.4.0", ">0.4.0"], ["0.4.1", "<0.4.1"],
    ] as const;
    for (const [v, r] of yes) assert.equal(satisfies(v, r), true, `${v} should satisfy ${r}`);
    for (const [v, r] of no) assert.equal(satisfies(v, r), false, `${v} should not satisfy ${r}`);
    assert.equal(satisfies("0.4.0-beta.2", ">=0.4.0-beta.1"), true, "a pre-release of the named version counts");
    assert.equal(satisfies("1.0.0", ">0.4.0"), true);
    assert.equal(satisfies("0.4.0", "<=0.4.0"), true);
    for (const bad of ["newer", "1.2.3 - 2.0.0", ">=a.b", "1.x.3"]) assert.equal(validRange(bad), false, bad);
    assert.equal(satisfies("not-a-version", ">=0.1.0"), false);
  });
});

describe("TOML and JSON configs behave the same", () => {
  const toml = {
    "envvault.toml": `workspace = 'w'\ncreate = true\nenv = 'dev'\nrequires = '>=0.4.0'\ninclude = ['a', 'b']\n`,
    "a/envvault.toml": `project = 'a'\n[env.dev]\nfile = '.env.dev'\n[env.prod]\nfile = '.env.prod'\ncreate = false\n`,
    "b/envvault.toml": `project = 'b'\nenv = 'qa'\nfile = '.env.qa'\n`,
  };
  const json = {
    "envvault.json": JSON.stringify({ workspace: "w", create: true, env: "dev", requires: ">=0.4.0", include: ["a", "b"] }),
    "a/envvault.json": JSON.stringify({ project: "a", env: { dev: { file: ".env.dev" }, prod: { file: ".env.prod", create: false } } }),
    "b/envvault.json": JSON.stringify({ project: "b", env: "qa", file: ".env.qa" }),
  };

  it("give the same targets", () => {
    const a = repo(toml);
    const b = repo(json);
    assert.deepEqual(loadTree(a)!.targets.map((t) => shape(a, t)), loadTree(b)!.targets.map((t) => shape(b, t)));
    assert.deepEqual(
      loadTree(join(b, "a"))!.targets.map((t) => shape(b, t)),
      loadTree(join(a, "a"))!.targets.map((t) => shape(a, t)),
    );
  });

  it("a root and its projects may mix formats, and the same errors apply to both", () => {
    const mixed = repo({ "envvault.json": json["envvault.json"], "a/envvault.toml": toml["a/envvault.toml"], "b/envvault.json": json["b/envvault.json"] });
    assert.equal(loadTree(mixed)!.targets.length, 3);
    const bad = repo({ "envvault.json": '{"include":["a"]}', "a/envvault.json": '{"project":"a","include":["b"]}' });
    assert.throws(() => loadTree(bad), /"include" can only be set in the root config/);
    assert.throws(() => parseTreeConfig('{"env":{"dev":{"path":"x"}}}', "json"), /isn't allowed in an environment table/);
  });
});

describe("glob matching", () => {
  it("matches within one name or across levels, skips hidden directories and node_modules, and is sorted", () => {
    const dir = repo({
      "m/b/x": "", "m/a/x": "", "m/.hidden/x": "", "m/node_modules/x": "", "m/a/deep/er/x": "", "file.txt": "",
    });
    const names = (pattern: string) => globDirectories(dir, pattern).map((p) => relative(dir, p));
    assert.deepEqual(names("m/*"), ["m/a", "m/b"]);
    assert.deepEqual(names("m/**"), ["m", "m/a", "m/a/deep", "m/a/deep/er", "m/b"]);
    assert.deepEqual(names("m/.*"), ["m/.hidden"]);
    assert.deepEqual(names("m/?"), ["m/a", "m/b"]);
    assert.deepEqual(names("*/a/deep"), ["m/a/deep"]);
    assert.deepEqual(names("nothing/*"), []);
    assert.deepEqual(names("file.txt/*"), []);
  });
});

describe("tree init --monorepo", () => {
  const cwd = process.cwd();
  const realLog = console.log;
  afterEach(() => {
    process.chdir(cwd);
    console.log = realLog;
  });
  const init = async (dir: string, ...args: string[]) => {
    process.chdir(dir);
    console.log = () => {};
    const program = new Command().exitOverride();
    registerTree(program);
    await program.parseAsync(["node", "envvault", "tree", "init", ...args]);
  };

  it("writes a root with include and one sample project that load, validate and select by project", async () => {
    for (const format of ["toml", "json"] as const) {
      const dir = repo({});
      await init(dir, "--monorepo", "--format", format);
      assert.ok(existsSync(join(dir, `envvault.${format}`)));
      assert.ok(existsSync(join(dir, `services/api/envvault.${format}`)));
      const loaded = loadTree(dir)!;
      assert.deepEqual(loaded.targets.map((t) => t.name), ["api/dev", "api/prod"]);
      assert.deepEqual(validateTargets(loaded.allTargets).errors, []);
      assert.equal(loaded.settings.tenant, "my-team");
      // the starter requires the version that introduced it
      assert.ok(satisfies(CLI_VERSION, loadTreeFile(dir)!.config.requires!));
      await assert.rejects(init(dir, "--monorepo", "--format", format), /already exists \(use --force to overwrite\)/);
      await init(dir, "--monorepo", "--format", format, "--force");
    }
  });

  it("does not overwrite an existing project config without --force, and writes nothing", async () => {
    const dir = repo({ "services/api/envvault.toml": "project = 'mine'\n" });
    await assert.rejects(init(dir, "--monorepo"), /services\/api\/envvault\.toml already exists/);
    assert.ok(!existsSync(join(dir, "envvault.toml")));
    assert.equal(readFileSync(join(dir, "services/api/envvault.toml"), "utf8"), "project = 'mine'\n");
  });

  it("the starter's requires follows the running version", () => {
    assert.equal(parseTreeConfig(monorepoTemplates("1.7.3").toml.root, "toml").requires, ">=1.7.0");
    assert.deepEqual(parseTreeConfig(monorepoTemplates("1.7.3").json.root, "json").include, ["services/*"]);
  });

  it("the plain template is unchanged by the flag's absence", async () => {
    const dir = repo({});
    await init(dir);
    assert.match(readFileSync(join(dir, "envvault.toml"), "utf8"), /^remote = "https:\/\/envvault\.example\.com"\nworkspace = "my-team"/);
    assert.ok(!existsSync(join(dir, "services")));
  });
});
