# Dashboard navigation and key editing: design

Status: draft for approval, 2026-12-03. Scope: `dashboard/` only (plus root `test/` and `.gitignore`).
No CLI, hub or `api.ts` changes.

## Intent and why

The owner finds the dashboard hard to use at scale:

- The left sidebar is a flat list of projects with no search, and the "New project" box permanently takes its top.
  Environments are not visible until a project is open, so finding `module-accounting / dev` means scroll, click,
  then pick the environment in the header.
- In an environment, a specific key is hard to find: there is no key search, only group chips.
- After Import (or Add key), nothing says which keys were just added or changed. `applyImport` rebuilds all rows
  sorted alphabetically with new ids, so new keys disappear into the old ones until you save.

The sidebar should work like DataGrip's navigator: a tree, project then its environments, that can be resized.

## Goals

1. Sidebar is a tree: projects, each expanding to its environments. One click on an environment opens it.
2. Sidebar is resizable by dragging its edge; the width is remembered.
3. Projects and environments can be filtered from a filter box (⌘/Ctrl+K focuses it).
4. "New project" moves to a dialog opened by a ＋ button beside the filter.
5. Key search in the environment table (by key name), with All / New / Changed / Removed chips.
6. Unsaved state is visible per key: added (green), changed (amber), removed (red, struck through, restorable),
   plus a summary badge ("Unsaved · 3 added · 1 changed · 2 removed"). Applies to Import (merge and replace),
   Add key, editing and removing. Saving clears it.
7. Code quality: the new work lives in focused components, hooks and pure functions instead of growing
   `VaultApp.tsx` (1,479 lines today), and the parts of `VaultApp.tsx` this touches are extracted.

## Non-goals

- Folder grouping from project-name prefixes (`module-*`). The owner chose project then environments.
- Drag-and-drop, reordering, pinning or favourites.
- Searching values. Values are secrets; search matches key names only.
- Undo history beyond one step per key (Revert goes back to the saved version, not through intermediate edits).
- Changing Settings, Admin, Activity, History, Kubernetes, auth or lock screens, or the environment header
  controls (environment combobox, Groups panel, access).
- New npm dependencies.

## Anti-goals (a failure even if it works)

- Fetching every project's environments on first load (slow for large vaults).
- Showing unsaved state by colour alone (the tag text and left bar must carry it too).
- Putting secret values into DOM `title`s, `aria-label`s, status text or search matching, or showing an old value while its row is masked.
- Changing deep links (`#/projects/<project>/<env>/<pane>`), polling behaviour (a poll must never reset the open
  editor) or who may create projects (`canCreateProject`) / write (`canWrite`).
- A sidebar width that breaks the mobile drawer.

## Constraints

- Stack: React 19, Radix primitives, Tailwind 4, lucide icons, existing `ui/*` components. Light and dark themes
  through the tokens in `src/index.css`.
- `localStorage` can throw or be empty; every read and write is wrapped and the UI works without it.
- The dashboard has no test runner. Pure logic is tested from the root `test/` folder with `tsx --test`
  (`test/env-import.test.ts` already imports `dashboard/src/env-import.ts` this way). Gates: `pnpm test`,
  `pnpm --filter dashboard lint`, `pnpm --filter dashboard build`.

## Approaches considered

1. **Hand-built in the current stack (chosen by the owner's go-ahead on the recommendation).** Custom tree
   component, drag handle, pure functions for filtering and key status. No lockfile change; matches existing
   styling; most code to write.
2. Add a tree/resizable-panel library. Less code, but new dependencies and styling to bend; rejected.
3. Split all of `VaultApp.tsx` first, then build. Cleanest end state but a much bigger change than asked;
   replaced by extracting only what this work touches (see Code structure).

## Decisions

### Sidebar

- Top: logo, workspace select (unchanged), then one row: filter input (placeholder "Filter projects…",
  ⌘/Ctrl+K hint) and a ＋ icon button. The ＋ shows only when `canCreateProject`. Below, a "Projects · N" label,
  the tree, then the account menu (unchanged). Page links (Projects / Settings / Administration) stay as today.
- Tree: `role="tree"` / `treeitem`. Project row: chevron, folder icon, name, truncated. Environment row: small dot
  icon, name; a small marker when `rotatePending`. The old "level · date" subtitle is dropped for density and moved
  to the row's `title` (e.g. "write · updated 2 Dec"). Selected environment is highlighted; its project stays
  expanded. The open project is expanded on load.
- Click a project row: toggle expand. Click an environment: select that project and environment, pane `env`
  (same as picking it in the header combobox today), close the mobile drawer.
- Keyboard: ↑ ↓ move, → expands / enters, ← collapses / goes to parent, Enter opens, Esc in the filter clears it.
- Lazy environments: a project's environments are fetched (`listEnvironments`) the first time it is expanded and
  cached by project name. The cache is the single source for the open project's list too (replacing the
  separate `environments` fetch path where practical). Invalidate on environment create/delete, project create and
  delete, tenant switch, and when the poll sees the project list change.
- Filter: case-insensitive substring. A project matches by its name (all its environments then show) or by any
  loaded environment name (only matching environments show, project auto-expanded). Clearing the filter restores
  the user's own expansion. **My call:** while a filter is non-empty, environments of projects not yet loaded are
  fetched in the background (concurrency 4, once per project) so environment names are searchable. If this proves
  costly the builder may fall back to matching project names plus already-loaded environments, and says so.
- No-match state: "No projects match "x"" with a Clear action. Empty vault state keeps today's text.
- Width: default 256px (`w-64`), min 200, max 480 and never more than 50% of the viewport. Drag the right edge;
  the edge is a focusable `role="separator"` with ←/→ (16px steps) and double-click to reset. Saved under
  `envvault.sidebarWidth` in `localStorage`. Applies from the `md` breakpoint up; below it the sidebar stays the
  existing 288px slide-over drawer with no handle.

### New project dialog

- ＋ opens a dialog (existing `ui/dialog`): title "New project", name input (autofocus), Create / Cancel.
  Enter submits; busy disables the button; the server's error shows inside the dialog instead of the page banner.
  On success: close, refresh projects, select and expand the new project (it starts with the `default`
  environment, which opens). Same `createProject` call and permission as today.

### Key table

- Toolbar row above the table: search input ("Search keys…", `/` focuses when no input is focused, Esc clears) and
  status chips `All · New n · Changed n · Renamed n · Removed n` (a chip only shows when its count is above zero). The group
  chips stay and combine with search and status filters (all must match). The header count reads "N of M" when any
  filter is active.
- Row status, computed against the saved environment (`baseline` / `baselineGroups`, which `VaultApp` already
  keeps):
  - new: key not in the saved env;
  - changed: key in the saved env but value or group differs;
  - unchanged: otherwise;
  - removed: key in the saved env and not in the rows. Shown as a ghost row at its alphabetical position:
    red tint, key struck through, value masked, a "Restore" action that puts back the saved value and group.
  - renamed: a row loaded from the saved environment whose key name was edited, where the old name exists in
    the saved env and is not used by another current row. It is one row, `OLD_KEY → NEW_KEY`, tagged "RENAMED"
    (plus "CHANGED" if value or group also differ), and the old name does not also show as a removed ghost. This
    needs each loaded row to remember its saved key (`savedKey` on `EnvRow`, set when rows are loaded from the
    hub). Rows created by Import or Add key have no `savedKey`, so a rename is only detected by editing a name in
    the table; Import shows new / changed / removed. Renaming back to the original name returns the row to
    unchanged; renaming onto another existing key is not a rename (new + removed).
  - A row with an empty key is neutral (it is ignored on save), no tag.
  - Duplicate keys follow `rowsToEnv` (the last wins); the earlier duplicate is neutral.
- Old → new on changed rows: a second small line under the row, in muted text.
  - Value: `was ••••••••` while the row is masked; when the row is revealed (the existing eye toggle), it shows the
    real saved value, so you can compare it with the new one. The old value is never put in `title`, `aria-label`
    or status text, and never shown while the row is masked.
  - Group: `group: old → new` when the group changed.
  - Key name: shown inline as `OLD_KEY → NEW_KEY` for renamed rows.
- Revert: changed and renamed rows get a Revert button (undo icon) that restores the saved key, value and group in
  one click. New rows keep the existing remove (trash). Removed ghost rows have Restore. Revert is per row, to
  the saved version.
- Visuals: new = green tint, 3px left bar, "NEW" tag; changed = amber, "CHANGED"; renamed = amber, "RENAMED";
  removed = red, "REMOVED". Add three tokens (`--status-added`, `--status-changed`, `--status-removed`) with
  light and dark values in `index.css`, exposed as Tailwind colours. Tag text plus bar means colour is never the
  only signal.
- Header badge: replaces "Unsaved changes" with "Unsaved · 3 added · 1 changed · 1 renamed · 2 removed" (parts
  with zero are omitted; the chips are New, Changed, Renamed and Removed likewise). If the only difference is the group registry, it still reads "Unsaved changes".
- Import: unchanged panel (paste, auto-detect, Merge / Replace all). After applying, rows get status as above and
  the status message becomes e.g. "Imported 12 keys from .env (merge): 3 new, 1 changed". The "New n" chip makes the
  new keys one click away; this is the answer to "can't tell what was just added". After Replace all, keys that
  vanished appear as removed ghosts.
- Add key: appends an empty row as today; it becomes "new" once it has a key name.
- Save clears all statuses (the baseline moves, as it does today).

## Code structure (the refactor)

Extract what this work touches; do not rewrite untouched logic. Move code, keep behaviour, keep the masked-value
input trick (`MASK_WITH_CSS`), the `skipEnvReload` / `loadedEnvKey` semantics and the unauthorized handling.

Pure, unit-tested (`dashboard/src/lib/`):
- `key-status.ts`: `keyStatuses(rows, savedEnv, savedGroups)` returns per-row status plus removed ghosts, and
  `summarizeChanges(...)` for the badge text.
- `tree-filter.ts`: `filterTree(projects, envsByProject, query)` returns what to show and which projects the
  filter forces open.
- `sidebar-width.ts`: `clampWidth`, `readWidth`, `writeWidth` (storage failures swallowed).

Hooks (`dashboard/src/hooks/`):
- `useResizableWidth`: pointer, keyboard and double-click behaviour, persistence.
- `useProjectEnvironments`: the lazy per-project cache, background prefetch for the filter, invalidation.
- `useEnvEditor`: rows, baseline, groups, labels, dirty, derived group tabs and statuses. Takes
  what `VaultApp` keeps today in a dozen `useState`s and `useMemo`s.

Components:
- `components/sidebar/`: `Sidebar`, `ProjectTree`, `SidebarFilter`, `NewProjectDialog`, `SidebarResizeHandle`.
- `components/keys/`: `KeyToolbar`, `KeyTable`, `KeyRow`, `ChangeSummary`, `ImportPanel`.
- `VaultApp.tsx` stays the orchestrator (session, tenants, routing, polling, save / delete / export handlers)
  and renders these. No new file over roughly 300 lines.

Tests (root `test/`): `key-status.test.ts`, `tree-filter.test.ts`, `sidebar-width.test.ts`, covering the cases
listed under Decisions (new, changed, removed, rename and rename-back, revert, duplicates, empty key, filter by project and by
environment, width clamp, storage throwing).

Also: add `.superpowers/` to `.gitignore` (brainstorm mockups).

## Left to the builder

- Exact spacing, icons and animation; the tree's indentation; the chip styling.
- Whether the environment cache replaces the existing `environments` state fully or only feeds the tree, as long
  as polling does not disturb the open editor and the header combobox behaves as today.
- Names of props and file-internal helpers.

## Verification

`pnpm test`, `pnpm --filter dashboard lint` and `pnpm --filter dashboard build` pass. UI behaviour is checked in
a real browser against a local hub (dev server) at desktop and phone widths, in light and dark. If a hub cannot
be run in this environment, the report says the UI was not exercised in a browser.

## Additions after the design was approved

Requested by the user during implementation, so they are part of this change even though the sections above do not describe them:

- **Command palette** (⌘/Ctrl+P): search every project/environment and jump to one (`palette-search.ts`, `components/palette/`). It loads the environments of every project when opened.
- **Scroll and focus**: Add key, Import and Groups bring their input into view and focus it.
- **Sidebar**: expand all / collapse all; ⌘/Ctrl+K works from any page (switches to Projects, opens the drawer on a phone). Expansion is remembered per workspace.
- **CLI** (`packages/cli/src/commands/auth.ts`, an exception to "no CLI changes"): `logout` and `whoami` warn on stderr when `ENVVAULT_TOKEN` is set, since the token overrides the saved login.
- **Unsaved edits**: opening another environment from the tree or palette asks before discarding unsaved edits.

## Rulings that refine the spec

- A row shows its saved ("was") value only when the user has revealed it **and** it was loaded from or saved to the hub. Rows from Import or a restored version, and rows typed by hand, keep it masked even when revealed, so typing an existing key name into a new row never exposes that key's saved value.
- The tree and palette keep only names, levels and flags for each project's environments; the unwrapped keys live only in the open project's editor list.
