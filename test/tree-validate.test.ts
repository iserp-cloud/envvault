import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { Command } from "commander";
import { registerTree } from "../packages/cli/src/commands/tree.js";
import { syncTree } from "../packages/cli/src/commands/sync.js";
import { resolveContext } from "../packages/cli/src/context.js";
import { parseTreeConfig, resolveTargets, type TreeTarget } from "../packages/cli/src/tree.js";
import { assertValidTargets, validateTargets } from "../packages/cli/src/tree-validate.js";

const targetsOf = (toml: string, dir = "/repo") =>
  resolveTargets({ path: `${dir}/envvault.toml`, dir, config: parseTreeConfig(toml, "toml") });

/** The first real case: a parent and a child that both map `.env.admin` to the `admin` environment. */
const SAME_FILE = `
project = "backend-cli"
workspace = "iserp-v2"

[tree.backend-cli]
path = 'backend/cli'
file = '.env.admin'
env = 'admin'

[tree.backend-cli.children.admin]
path = '.'
file = '.env.admin'
env = 'admin'
`;

/** The second: a parent mapping plain `.env` to dev, and a child mapping `.env.dev` to dev on the same project. */
const SAME_ENV = `
project = "module-accounting"

[tree.module-accounting]
path = 'module/accounting'
env = 'dev'

[tree.module-accounting.children.dev]
path = '.'
file = '.env.dev'
env = 'dev'

[tree.module-accounting.children.admin]
path = '.'
file = '.env.admin'
env = 'admin'
`;

describe("tree validation: conflicts are errors, never guesses", () => {
  it("every target records the config file and key it came from", () => {
    const targets = targetsOf(SAME_FILE);
    assert.deepEqual(
      targets.map((t) => [t.name, t.source.key]),
      [
        ["backend-cli", "tree.backend-cli"],
        ["backend-cli/admin", "tree.backend-cli.children.admin"],
      ],
    );
    assert.equal(targets[0]!.source.file, "/repo/envvault.toml");
    assert.equal(resolveTargets({ path: "/r/e.toml", dir: "/r", config: { project: "p" } })[0]!.source.key, "(config root)");
  });

  it("the same file twice is an error, and so is the same environment (case 1)", () => {
    const { errors, warnings } = validateTargets(targetsOf(SAME_FILE));
    assert.deepEqual(errors.map((e) => e.code).sort(), ["duplicate-environment", "duplicate-file"]);
    assert.deepEqual(warnings, []);
    const file = errors.find((e) => e.code === "duplicate-file")!;
    assert.deepEqual(file.targets, ["backend-cli", "backend-cli/admin"]);
  });

  it("the same (workspace, project, env) twice is an error even when the files differ (case 2)", () => {
    const { errors } = validateTargets(targetsOf(SAME_ENV));
    assert.deepEqual(errors.map((e) => e.code), ["duplicate-environment"]);
    assert.deepEqual(errors[0]!.targets, ["module-accounting", "module-accounting/dev"]);
  });

  it("error messages name the targets, the source file and key of each, and a fix", () => {
    const [fileError, envError] = [
      validateTargets(targetsOf(SAME_FILE)).errors.find((e) => e.code === "duplicate-file")!,
      validateTargets(targetsOf(SAME_ENV)).errors[0]!,
    ];
    assert.match(fileError.message, /backend-cli \(.*envvault\.toml, tree\.backend-cli\)/);
    assert.match(fileError.message, /backend-cli\/admin \(.*envvault\.toml, tree\.backend-cli\.children\.admin\)/);
    assert.match(fileError.message, /Fix: give each target its own file, or remove one of the definitions\./);
    assert.match(envError.message, /module-accounting\/dev in workspace|module-accounting\/dev/);
    assert.match(envError.message, /overwrite one with the other/);
    assert.match(envError.message, /Fix: point them at different environments/);
    assert.deepEqual(fileError.sources.map((s) => s.key), ["tree.backend-cli", "tree.backend-cli.children.admin"]);
  });

  it("different workspaces, projects or environments do not collide", () => {
    const ok = targetsOf(`
project = "app"
[tree.a]
env = "dev"
[tree.b]
env = "prod"
[tree.c]
env = "dev"
project = "other"
[tree.d]
env = "dev"
workspace = "acme"
`);
    // a/c/d share an env name but not a project or a workspace; b is its own environment.
    assert.deepEqual(validateTargets(ok).errors.map((e) => e.code), []);
  });

  it("reports duplicate target names (what includes can produce)", () => {
    const [a, b] = targetsOf(`project = "p"\n[tree.a]\nenv = "x"\n[tree.b]\nenv = "y"\n`) as [TreeTarget, TreeTarget];
    const clash = { ...b, name: a.name, source: { file: "/repo/other/envvault.toml", key: "tree.a" } };
    const { errors } = validateTargets([a, clash]);
    assert.deepEqual(errors.map((e) => e.code), ["duplicate-name"]);
    assert.match(errors[0]!.message, /target name "a" is defined 2 times/);
    assert.match(errors[0]!.message, /other\/envvault\.toml, tree\.a/);
    assert.match(errors[0]!.message, /Fix: rename one/);
  });

  it("assertValidTargets throws one error listing every problem, and is silent for a good config", () => {
    assert.throws(() => assertValidTargets(targetsOf(SAME_FILE)), (e: Error) => {
      assert.match(e.message, /2 errors; nothing was changed/);
      assert.match(e.message, /same file/);
      assert.match(e.message, /same environment/);
      return true;
    });
    assert.doesNotThrow(() => assertValidTargets(targetsOf(`project = "p"\n[tree.a]\nenv = "x"\n[tree.b]\nenv = "y"\n`)));
  });
});

describe("tree validation: a missing file is a push warning", () => {
  let dir: string;
  before(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "envvault-val-")));
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("warns on push only, and never fails", () => {
    writeFileSync(join(dir, ".env"), "A=1\n");
    const targets = targetsOf(`project = "p"\n[tree.here]\npath = "."\nenv = "here"\n[tree.gone]\npath = "."\nfile = ".env.gone"\nenv = "gone"\n`, dir);
    assert.deepEqual(validateTargets(targets).warnings, [], "no warning for pull or list-less checks");
    const { errors, warnings } = validateTargets(targets, { push: true });
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings.map((w) => [w.code, w.targets]), [["missing-file", ["gone"]]]);
    assert.match(warnings[0]!.message, /\.env\.gone does not exist, so a push skips this target/);
  });
});

describe("tree validation in the commands", () => {
  let dir: string;
  let cwd: string;
  let out: string[];
  let err: string[];
  const realLog = console.log;
  const realError = console.error;
  const realConfigDir = process.env.ENVVAULT_CONFIG_DIR;

  before(() => {
    cwd = process.cwd();
    dir = realpathSync(mkdtempSync(join(tmpdir(), "envvault-valcmd-")));
    mkdirSync(join(dir, "backend/cli"), { recursive: true });
    mkdirSync(join(dir, "cfg"));
    writeFileSync(join(dir, "backend/cli/.env.admin"), "A=1\n");
    writeFileSync(join(dir, "envvault.toml"), SAME_FILE.replace('workspace = "iserp-v2"\n', ""));
  });
  after(() => {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    process.env.ENVVAULT_CONFIG_DIR = join(dir, "cfg");
    process.chdir(dir);
    out = [];
    err = [];
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    console.error = (...a: unknown[]) => void err.push(a.join(" "));
    process.exitCode = undefined;
  });
  afterEach(() => {
    console.log = realLog;
    console.error = realError;
    process.exitCode = undefined;
    if (realConfigDir === undefined) delete process.env.ENVVAULT_CONFIG_DIR;
    else process.env.ENVVAULT_CONFIG_DIR = realConfigDir;
  });

  const list = async (...args: string[]) => {
    const program = new Command().exitOverride();
    registerTree(program);
    await program.parseAsync(["node", "envvault", "tree", "list", "--offline", ...args]);
  };

  it("`tree list --json` carries errors, warnings and each target's source", async () => {
    await list("--json");
    assert.equal(process.exitCode, 1, "conflicts fail the command");
    const json = JSON.parse(out.join("\n"));
    assert.deepEqual(Object.keys(json).sort(), ["config", "errors", "targets", "warnings"]);
    assert.deepEqual(json.errors.map((e: { code: string }) => e.code).sort(), ["duplicate-environment", "duplicate-file"]);
    for (const e of json.errors) {
      assert.deepEqual(Object.keys(e).sort(), ["code", "message", "sources", "targets"]);
    }
    assert.deepEqual(json.warnings, []);
    assert.deepEqual(
      json.targets.map((t: { name: string; source: { file: string; key: string } }) => [t.name, t.source.key]),
      [["backend-cli", "tree.backend-cli"], ["backend-cli/admin", "tree.backend-cli.children.admin"]],
    );
    assert.equal(json.targets[0].source.file, join(dir, "envvault.toml"));
  });

  it("`tree list` (human) shows each target's source and prints the errors", async () => {
    await list();
    assert.equal(process.exitCode, 1);
    // The tree is drawn by folder (backend/cli), not by project name; both targets share it, so each gets a leaf.
    assert.match(out.join("\n"), /└── backend\n\s+└── cli\n\s+├── admin\s+backend-cli\/admin\s+backend\/cli\/\.env\.admin\s+.*\(envvault\.toml\)/);
    assert.match(out.join("\n"), /└── backend-cli\/admin\s+backend-cli\/admin\s+backend\/cli\/\.env\.admin/, "a second target with the same environment is not hidden");
    assert.match(err.join("\n"), /error: 2 targets use the same file/);
    assert.match(err.join("\n"), /Fix: give each target its own file/);
  });

  it("`tree list` warns about a missing file and still succeeds", async () => {
    writeFileSync(
      join(dir, "envvault.toml"),
      `project = "p"\n[tree.a]\npath = "."\nfile = ".env.nope"\nenv = "a"\n[tree.b]\npath = "."\nfile = "b.env"\nenv = "b"\n`,
    );
    writeFileSync(join(dir, "b.env"), "B=1\n");
    try {
      await list("--json");
      assert.deepEqual(JSON.parse(out.join("\n")).warnings, [], "plain list does not check files");
      out.length = 0;
      await list("--json", "--check-files");
      assert.equal(process.exitCode, undefined);
      const json = JSON.parse(out.join("\n"));
      assert.deepEqual(json.errors, []);
      assert.deepEqual(json.warnings.map((w: { code: string; targets: string[] }) => [w.code, w.targets]), [["missing-file", ["a"]]]);
    } finally {
      writeFileSync(join(dir, "envvault.toml"), SAME_FILE.replace('workspace = "iserp-v2"\n', ""));
    }
  });

  it("tree push skips a target whose file is missing, with a clear message, and does not fail", async () => {
    writeFileSync(
      join(dir, "envvault.toml"),
      `project = "p"\n[tree.a]\npath = "."\nfile = ".env.nope"\nenv = "a"\n[tree.b]\npath = "."\nfile = "b.env"\nenv = "b"\n`,
    );
    writeFileSync(join(dir, "b.env"), "B=1\n");
    try {
      // A failure would call process.exit(1), which ends the test run, so returning at all means it did not fail.
      await syncTree("push", [], { dryRun: true });
      const text = out.join("\n");
      assert.match(text, /skipped a .*\.env\.nope does not exist, nothing to push/);
      assert.match(text, /\[dry-run\] push b/);
      assert.doesNotMatch(err.join("\n"), /File not found/);
      // Pulling the same target is not affected by the missing file.
      out.length = 0;
      await syncTree("pull", [], { dryRun: true });
      assert.match(out.join("\n"), /\[dry-run\] pull a/);
    } finally {
      writeFileSync(join(dir, "envvault.toml"), SAME_FILE.replace('workspace = "iserp-v2"\n', ""));
    }
  });

  it("tree push / pull and plain pull / push stop on a conflicting config before doing anything", async () => {
    await assert.rejects(syncTree("push", [], {}), /2 errors; nothing was changed[\s\S]*same file/);
    await assert.rejects(syncTree("pull", ["backend-cli"], {}), /same environment/);
    assert.throws(
      () => resolveContext({}, {}, dir, { strict: true }),
      /backend-cli\/admin \(.*envvault\.toml, tree\.backend-cli\.children\.admin\)/,
    );
    // Other commands (get, set, ...) still read the config leniently, as before.
    assert.doesNotThrow(() => resolveContext({}, {}, dir));
  });
});
