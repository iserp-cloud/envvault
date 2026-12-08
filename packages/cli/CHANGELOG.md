# Changelog

## Unreleased

### Added

- **`access grant --caps kubernetes`**: linking an environment to a cluster is now its own permission, apart from
  `share`. Needs a hub with the same change. An older CLI can't give or remove it; re-granting with one leaves it as
  it was.

## 0.4.3

### Changed

- **`tree list` and `tree pull|push -i` draw the tree by folder**, not by project name: `services/api` sits under
  `services`, and a folder shared by several environments lists them (`dev`, `prod`). The project/env stays in the
  details column. `--json` is unchanged.
- **`tree pull|push --interactive` is a tree picker.** Space on a folder picks everything inside it, ←/→ fold and
  open a folder, typing filters (matches keep their parents), ctrl+a picks all. Long rows are cut to the terminal
  width instead of wrapping.
- **A target in the config's own folder is listed by its target name**, not as `.`.
- **Hubs with this change refuse service tokens** when they ask for the group list, the member list, owner and admin
  public keys or a user's public key. No CLI command that works with `ENVVAULT_TOKEN` uses these; a script that calls
  them directly with a service token now gets "Not available to service accounts".

## 0.4.1

### Changed

- **`tree list` prints a tree** instead of a table: a target's name is its key path, so `web/api` sits under `web`,
  with each target's project/env, file, workspace, source config and (when logged in) your access. Use `--json`
  for scripts; the old tab-separated output is gone.
- **`tree list` no longer warns about missing env files** by default, so a fresh checkout isn't a wall of warnings.
  `tree list --check-files` shows what a push would skip. `tree push` still skips them with a warning.
- **An included project with a single `env = "dev"`** is now named `<project>/<env>` (`web/dev`), like the
  `[env.*]` form, where 0.4.0 named it `web`. A prefix (`web`) still selects it.
- Having `env = "dev"` and `[env.<name>]` tables in one file now gives an envvault error instead of the TOML
  parser's "redefine table" message.

## 0.4.0

### Added

- **`include` (split configs).** A root `envvault.toml` / `envvault.json` can list project folders with
  `include = ['backend/cli', 'module/*']` (directories relative to the root, `*` and `**` allowed). Each folder
  carries its own small config. Fully opt-in: a config without `include` resolves exactly as before.
- **`[env.<name>]` tables in a project config**: one target per environment, named `<project>/<env>`
  (`backend-cli/admin`), so `envvault tree pull backend-cli` selects all of a project's environments. A project config
  may instead keep a single top-level `env`, or use ordinary `[tree.*]` nodes. In JSON, `env` is an object.
- **`requires`** (root only): a semver range for the CLI version, e.g. `requires = '>=0.4.0'`. An older CLI stops with
  the required version, the installed version and `npm i -g @iserp/envvault`.
- Inside an included project's folder the CLI finds the root that includes it and applies the root's `remote` and
  settings (`workspace`, `project`, `env`, `create`, `merge`, `sync`, nearest wins per key). `tree list|pull|push` there
  cover that project only. A project no root includes stays standalone; two roots including one project is an error.
- `envvault tree init --monorepo` writes a root with `include` and one sample project config.
- `tree list` shows each target's source config file; `--json` adds `source` (`{ file, key }`) to every target and
  `errors` / `warnings` lists.

### Validation (new errors)

Every command that loads a tree config (`tree list|pull|push`, plain `pull` / `push`) now stops, before changing
anything, with exit code 1 on:

- two targets using the same file,
- two targets on the same (workspace, project, environment), which a push would use to overwrite each other,
- two targets with the same name.

Each error names the targets, the config file and key each came from, and a fix. Existing configs that define such
conflicts (for example a parent mapping `.env.admin` to `admin` plus a child mapping the same file) now fail instead of
syncing in a way that depends on the order of the targets.

### Changed

- `tree push` skips a target whose file doesn't exist, with a message and without failing the run (it used to count as
  a failure and exit 1). A single `envvault push` still fails with `File not found`. `tree list` reports it as a warning.
- When several targets share one directory (a project keeping `.env.dev` and `.env.prod` side by side), a command that
  needs a single target no longer silently uses the first one: pass `-e <environment>`, which also selects that
  environment's file. From the folder that holds the config, `pull` / `push` still sync all of its targets.
- `envvault pull` / `push` now stop on an unreadable config instead of falling back to flags and saved defaults.

### Compatibility: older CLIs

CLI 0.3.x ignores keys it doesn't know. A project config with `[env.*]` tables fails loudly on it
(`"env" must be a non-empty string`), but a root with `include` or `requires` is read as if those lines were absent:
it reports a missing project, or, when the root names one, syncs only the root's own file. `requires` only protects
versions that know about it, so upgrade everyone to 0.4.0 before adding `include` to a shared repository.
