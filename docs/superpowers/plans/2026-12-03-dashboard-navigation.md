# Dashboard Navigation and Key Editing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A resizable project → environments tree sidebar with filter and a New-project dialog, plus key search and per-key unsaved-state marking (new / changed / renamed / removed, with old → new and revert) in the dashboard.

**Architecture:** Pure logic (key status, tree filtering, sidebar width) lives in `dashboard/src/lib/` and is unit-tested from the root `test/` folder. Behaviour lives in three hooks. UI lives in `components/sidebar/` and `components/keys/`. `VaultApp.tsx` remains the orchestrator and is slimmed by moving the sidebar and the key table out of it.

**Tech Stack:** React 19, Radix, Tailwind 4, lucide-react, `tsx --test` (root), oxlint, `tsc -b` + vite. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-dashboard-navigation-design.md`

**Commits:** the owner has not asked for commits. Steps end with a gate run, not a commit. Do not commit or push.

## Global Constraints

- No new npm dependencies; no `pnpm-lock.yaml` change.
- `dashboard/src/lib/*.ts` files that root tests import use extensionless **relative** imports only (no `@/` alias), like `lib/route.ts`.
- `localStorage` reads and writes are wrapped in try/catch; everything works without storage.
- Old values are never put in `title`, `aria-label` or status text, and never shown while the row is masked.
- Colour is never the only signal: tag text plus a 3px left bar.
- Deep links `#/projects/<project>/<env>/<pane>`, `canCreateProject`, `canWrite`, polling that must not reset the editor (`skipEnvReload`), `loadedEnvKey` and `MASK_WITH_CSS` behave exactly as today.
- Sidebar width: default 256, min 200, max 480, never more than 50% of the viewport; `md` and up only; the mobile drawer stays 288px with no handle. Storage key `envvault.sidebarWidth`.
- Gates (run from repo root): `pnpm test`, `pnpm --filter dashboard lint`, `pnpm --filter dashboard build`.

## Review Focus

- A filter containing regex characters (`a.b`, `(`, `[`) matches literally (substring), never throws. Pinned in Task 3.
- Duplicate keys, an empty key, and a key renamed to another row's key behave per the spec rules, never double-count. Pinned in Task 1.
- `localStorage` throwing on read and on write leaves width at the default without an error. Pinned in Task 2.
- One project whose environments fail to load does not blank the tree; that project shows an inline error and the rest work. Pinned in Task 5.
- Re-adding a removed key by hand turns its ghost into a normal row (no stale ghost, no duplicate). Pinned in Task 1.

---

## File Structure

| File | Responsibility |
|---|---|
| `dashboard/src/lib/env-rows.ts` (modify) | `EnvRow.savedKey`; `toRows` can mark rows as loaded-from-saved |
| `dashboard/src/lib/key-status.ts` (new) | pure key status, ghost merging, revert, summary text |
| `dashboard/src/lib/tree-filter.ts` (new) | pure sidebar filtering |
| `dashboard/src/lib/sidebar-width.ts` (new) | pure width clamp + storage helpers |
| `dashboard/src/index.css` (modify) | `--status-added/changed/removed` tokens |
| `dashboard/src/hooks/useResizableWidth.ts` (new) | drag, keyboard, double-click, persistence |
| `dashboard/src/hooks/useProjectEnvironments.ts` (new) | lazy per-project environment cache |
| `dashboard/src/hooks/useEnvEditor.ts` (new) | rows/baseline/groups/labels/dirty/statuses state |
| `dashboard/src/components/sidebar/*` (new) | `Sidebar`, `ProjectTree`, `SidebarFilter`, `NewProjectDialog`, `SidebarResizeHandle` |
| `dashboard/src/components/keys/*` (new) | `KeyToolbar`, `KeyTable`, `KeyRow`, `ChangeSummary`, `ImportPanel` |
| `dashboard/src/VaultApp.tsx` (modify) | compose the above; remove what moved |
| `test/key-status.test.ts`, `test/tree-filter.test.ts`, `test/sidebar-width.test.ts` (new) | unit tests |
| `.gitignore` (modified already) | `.superpowers/` |

---

### Task 1: Key status logic

**Files:**
- Modify: `dashboard/src/lib/env-rows.ts`
- Create: `dashboard/src/lib/key-status.ts`
- Test: `test/key-status.test.ts`

**Interfaces:**
- Produces (`env-rows.ts`): `EnvRow` gains `savedKey?: string`. `toRows(env, groups = {}, opts: { saved?: boolean } = {}): EnvRow[]` sets `savedKey = key` on every row when `opts.saved` is true.
- Produces (`key-status.ts`):
  - `type KeyStatus = "new" | "changed" | "renamed" | "unchanged" | "neutral"`
  - `type RowStatus = { status: KeyStatus; keyChanged: boolean; valueChanged: boolean; groupChanged: boolean; was?: { key: string; value: string; group: string } }`
  - `type RemovedKey = { key: string; value: string; group: string }`
  - `type ChangeCounts = { new: number; changed: number; renamed: number; removed: number }`
  - `type KeyStatuses = { byId: Map<string, RowStatus>; removed: RemovedKey[]; counts: ChangeCounts }`
  - `keyStatuses(rows: EnvRow[], saved: Record<string, string>, savedGroups: Record<string, string>): KeyStatuses`
  - `type DisplayItem = { kind: "row"; row: EnvRow } | { kind: "removed"; removed: RemovedKey }`
  - `displayItems(rows: EnvRow[], removed: RemovedKey[]): DisplayItem[]` (each removed key goes before the first live row whose key sorts after it by `localeCompare`, else at the end)
  - `revertRow(row: EnvRow, saved: Record<string, string>, savedGroups: Record<string, string>): EnvRow` (restores key = `savedKey ?? row.key`, its saved value and group)
  - `restoreRow(removed: RemovedKey): EnvRow` (a new row with `savedKey` = its key)
  - `summarizeChanges(counts: ChangeCounts): string` — e.g. `"3 added · 1 changed · 1 renamed · 2 removed"`, zero parts omitted, `""` when all zero.

- [ ] **Step 1: Write the failing tests** in `test/key-status.test.ts` (import `../dashboard/src/lib/key-status.js` and `../dashboard/src/lib/env-rows.js`). Tests, each with exact assertions:
  - `"a key not in the saved env is new; an unchanged key is unchanged"`
  - `"changed value and changed group are changed, with was.value / was.group and the right flags"`
  - `"editing the key name of a loaded row is renamed with was.key; renaming back is unchanged"`
  - `"renamed and value-changed row reports renamed with valueChanged true"`
  - `"a rename onto another row's key is not a rename: new + removed"`
  - `"keys in saved but not in rows are removed, counted once"`
  - `"re-adding a removed key by hand clears its ghost (no removed entry, row is unchanged or changed)"`
  - `"an empty key is neutral and not counted"`
  - `"duplicate keys: the last row wins and is classified; the earlier duplicate is neutral"`
  - `"displayItems puts a ghost before the first row that sorts after it, else at the end"`
  - `"revertRow restores key, value and group; restoreRow makes a loaded row"`
  - `"summarizeChanges omits zero parts and is empty when nothing changed"`
  - `"toRows with saved:true sets savedKey; without it leaves savedKey undefined"`
- [ ] **Step 2: Run** `pnpm exec tsx --test test/key-status.test.ts` → FAIL (module not found).
- [ ] **Step 3: Implement** both files. Classification uses `rowsToEnv` semantics (trimmed key, last duplicate wins) and normalises groups like `rowsToGroups` (trim, lowercase, `"default"` → none). Rename = `row.savedKey` set, `savedKey !== key.trim()`, `savedKey in saved`, and no other current row has `key === savedKey`.
- [ ] **Step 4: Run** the same command → PASS.

---

### Task 2: Sidebar width logic

**Files:** Create `dashboard/src/lib/sidebar-width.ts`; Test `test/sidebar-width.test.ts`.

**Interfaces — Produces:**
- `SIDEBAR_WIDTH = { default: 256, min: 200, max: 480, key: "envvault.sidebarWidth", keyboardStep: 16 }`
- `clampWidth(px: number, viewport: number): number` — never below `min`, never above `min(max, floor(viewport / 2))`, except `min` wins when half the viewport is smaller than `min`; non-finite input returns `default`.
- `readWidth(storage: Pick<Storage, "getItem"> | null, viewport: number): number`
- `writeWidth(storage: Pick<Storage, "setItem"> | null, px: number): void` — swallows errors.

- [ ] **Step 1: Failing tests:** clamps below min / above max / above half viewport (viewport 600 → 300) / tiny viewport (viewport 300 → 200); `NaN` → 256; `readWidth` returns the stored value clamped, the default for missing / garbage / a throwing `getItem` / `null` storage; `writeWidth` does not throw when `setItem` throws and writes `String(px)` otherwise.
- [ ] **Step 2: Run** `pnpm exec tsx --test test/sidebar-width.test.ts` → FAIL.
- [ ] **Step 3: Implement** the three functions.
- [ ] **Step 4: Run** → PASS.

---

### Task 3: Tree filter logic

**Files:** Create `dashboard/src/lib/tree-filter.ts`; Test `test/tree-filter.test.ts`.

**Interfaces — Produces:**
- `type TreeRow<P, E> = { project: P; envs: readonly E[] | null; forcedOpen: boolean }`
- `filterTree<P extends { name: string }, E extends { name: string }>(projects: readonly P[], envsByProject: ReadonlyMap<string, readonly E[]>, query: string): TreeRow<P, E>[]` — empty/blank query: every project, `envs` from the map or `null` when not loaded, `forcedOpen` false. With a query (trimmed, case-insensitive **substring**, never a regex): project-name match → `envs` = all loaded (or `null`), `forcedOpen` false; project-name no match but ≥1 loaded env matches → only matching envs, `forcedOpen` true; otherwise excluded. Order of `projects` preserved.

- [ ] **Step 1: Failing tests:** blank query returns all with `null` for unloaded; project match keeps all envs and does not force open; env-only match filters envs and forces open; no match excluded; case-insensitive; `"a.b"` / `"("` / `"["` match literally and do not throw; unloaded project matches only by its name; order preserved.
- [ ] **Step 2: Run** `pnpm exec tsx --test test/tree-filter.test.ts` → FAIL.
- [ ] **Step 3: Implement** `filterTree`.
- [ ] **Step 4: Run** → PASS.

---

### Task 4: Status colour tokens

**Files:** Modify `dashboard/src/index.css`.

**Interfaces — Produces:** Tailwind colours `status-added`, `status-changed`, `status-removed` (usable as `bg-status-added/15`, `border-status-added`, `text-status-added`).

- [ ] **Step 1:** Next to `--success` (light block ~line 54, dark block ~line 78) add `--status-added` (green, near `--success`), `--status-changed` (amber), `--status-removed` (near `--destructive`) with readable light and dark values, and map them in the `@theme inline` block as `--color-status-added` etc. like `--color-success`.
- [ ] **Step 2:** Run `pnpm --filter dashboard build` → success.

---

### Task 5: Hooks — resizable width and project environments

**Files:** Create `dashboard/src/hooks/useResizableWidth.ts`, `dashboard/src/hooks/useProjectEnvironments.ts`.

**Interfaces:**
- Consumes: `SIDEBAR_WIDTH`, `clampWidth`, `readWidth`, `writeWidth` (Task 2); `EnvMeta` and `listEnvironments(session, project)` from `@/api`.
- Produces:
  - `useResizableWidth(): { width: number; dragging: boolean; handleProps: { onPointerDown: (e: React.PointerEvent) => void; onKeyDown: (e: React.KeyboardEvent) => void; onDoubleClick: () => void } }` — pointer drag changes the width live, writes on release; ←/→ step by `keyboardStep`; double-click resets to default and writes; re-clamps on window resize.
  - `useProjectEnvironments(opts: { session: Session; tenantId: string; onAuthFailure: () => void }): { envs: ReadonlyMap<string, EnvMeta[]>; errors: ReadonlyMap<string, string>; loading: ReadonlySet<string>; ensureLoaded: (project: string) => void; prefetch: (projects: string[]) => void; store: (project: string, list: EnvMeta[]) => void; invalidate: (project?: string) => void }` — `ensureLoaded` fetches once per project (no duplicate in-flight calls); `prefetch` fetches missing ones with concurrency 4; a failed project records its message in `errors` and does not affect others (an unauthorized error calls `onAuthFailure`); changing `tenantId` clears everything; `invalidate()` with no argument clears all.

- [ ] **Step 1:** Implement `useResizableWidth` (uses `window.localStorage` inside try/catch via the Task 2 helpers).
- [ ] **Step 2:** Implement `useProjectEnvironments` (state in a `Map` copied on change so React re-renders; in-flight set in a ref).
- [ ] **Step 3:** Run `pnpm --filter dashboard build` → success (the hooks are unused yet; `noUnusedLocals` does not flag unused exports).

---

### Task 6: Sidebar components and wiring

**Files:** Create `dashboard/src/components/sidebar/{Sidebar,ProjectTree,SidebarFilter,NewProjectDialog,SidebarResizeHandle}.tsx`; Modify `dashboard/src/VaultApp.tsx`.

**Interfaces:**
- Consumes: Tasks 3 and 5 outputs; `ProjectMeta`, `EnvMeta`, `TenantMeta`, `Session` types from `@/api`; `Dialog` pieces from `@/components/ui/dialog`.
- Produces:
  - `NewProjectDialog({ open, onOpenChange, onCreate, busy }: { open: boolean; onOpenChange: (o: boolean) => void; onCreate: (name: string) => Promise<void>; busy: boolean })` — autofocused name input, Enter submits, shows the thrown error message inside the dialog, closes on success.
  - `SidebarFilter({ value, onChange, onCreate? }: { value: string; onChange: (v: string) => void; onCreate?: () => void })` — input with search icon, ⌘/Ctrl+K focuses it, Esc clears; ＋ button (tooltip "New project") only when `onCreate` is given.
  - `ProjectTree({ rows, selectedProject, selectedEnv, expanded, onToggle, onOpenEnv, errors, loading }: …)` — `role="tree"`, rows from `filterTree`; project row (chevron, folder, name), environment row (dot, name, rotate-pending marker); row `title` is `"<level> · updated <date>"` for environments; ↑ ↓ → ← Enter keyboard; no-match state "No projects match “q”" with a Clear button; empty state "No projects yet. Create one or ask for access."; a project in `errors` shows its message under it; `loading` shows a muted "Loading…".
  - `SidebarResizeHandle(props: ReturnType<typeof useResizableWidth>["handleProps"] & { dragging: boolean })` — `role="separator"`, `aria-orientation="vertical"`, focusable, 6px hit area at the right edge, hidden below `md`.
  - `Sidebar` takes the pieces `VaultApp` already has for the `<aside>` (session, tenants, page, project list, selection, drawer open/close, account-menu callbacks, `onSwitchTenant`, `onNavigate(page)`, `onOpenEnv(project, env)`, `onCreateProject(name)`, `canCreateProject`, `busy`) and renders logo, workspace select, nav links, filter, tree, account menu. Width comes from `useResizableWidth` applied as an inline style from `md` up.
- VaultApp wiring: replace the `<aside>…</aside>` block with `<Sidebar …/>`; call `useProjectEnvironments`; `refreshEnvironments` also calls `store(project, list)`; `onCreate` (project) uses the dialog, selects the new project and expands it; on environment create/delete and project delete call `invalidate(project)`; the open project starts expanded; selecting an environment sets `selected`, `selectedEnv`, `projectPane = "env"` and closes the drawer (same as the header combobox).

- [ ] **Step 1:** Create the five components (move the account menu and nav markup from the old `<aside>` verbatim into `Sidebar`; keep class names for unchanged parts).
- [ ] **Step 2:** Wire `VaultApp.tsx`; delete the old aside, `newName` state and inline create box; keep `onCreate` logic adapted to take a name.
- [ ] **Step 3:** Run `pnpm --filter dashboard lint` and `pnpm --filter dashboard build` → both pass.
- [ ] **Step 4:** Run `pnpm test` → all pass.

---

### Task 7: Editor state hook

**Files:** Create `dashboard/src/hooks/useEnvEditor.ts`; Modify `dashboard/src/VaultApp.tsx`.

**Interfaces:**
- Consumes: `keyStatuses`, `revertRow`, `restoreRow`, `KeyStatuses` (Task 1); `rowsToEnv`, `rowsToGroups`, `toRows`, `EnvRow`; `cleanLabels`, `knownGroups`, `groupCounts` from `@envvault/shared`.
- Produces: `useEnvEditor(): EnvEditor` where `EnvEditor` exposes `rows`, `labels`, `setLabels`, `dirty: boolean`, `savedEnv: Record<string,string>`, `savedGroups: Record<string,string>`, `statuses: KeyStatuses`, `groupChoices: string[]`, `groupsInUse: Record<string, number>`, `groupTabs: {group: string; keys: number}[]`, and actions `load(env, groups, labels)` (sets rows with `{saved:true}` and moves the baseline), `markSaved(saved)` (same after a save), `loadDraft(env, groups, labels)` (rows without `savedKey`, baseline unchanged), `applyEnv(env, groups)` (Import: rows without `savedKey`), `addRow(group)`, `updateRow(id, patch)`, `removeRow(id)`, `revert(id)`, `restore(key)`, `clear()`.
- VaultApp wiring: replace the matching `useState`/`useMemo`s and the `loadEnv` / `onSave` / `onRestoreVersion` / `applyImport` / `addRow` / `removeRow` / `updateRow` row-state calls with the hook. Saving still calls `saveEnv` first; only the state moves.

- [ ] **Step 1:** Implement the hook by moving the existing state and memos (`baseline`, `baselineGroups`, `baselineLabels`, `dirty`, `savedEnv`, `groupChoices`, `groupsInUse`, `groupTabs`) unchanged in behaviour.
- [ ] **Step 2:** Replace usages in `VaultApp.tsx`.
- [ ] **Step 3:** Gates: lint, build, `pnpm test` → pass. Behaviour check: `dirty` is false right after load and after save, true after an edit.

---

### Task 8: Key table components and wiring

**Files:** Create `dashboard/src/components/keys/{KeyToolbar,KeyTable,KeyRow,ChangeSummary,ImportPanel}.tsx`; Modify `dashboard/src/VaultApp.tsx`.

**Interfaces:**
- Consumes: `EnvEditor` (Task 7), `displayItems`, `summarizeChanges`, `RowStatus` (Task 1), status colour tokens (Task 4).
- Produces:
  - `ChangeSummary({ counts, labelsChanged }: { counts: ChangeCounts; labelsChanged: boolean })` → the header badge: `"Unsaved · " + summarizeChanges(counts)`, or `"Unsaved changes"` when only labels differ; renders nothing when clean.
  - `KeyToolbar({ search, onSearch, status, onStatus, counts, total, shown }: …)` — search input (`/` focuses when no input is focused, Esc clears) and chips `All · New n · Changed n · Renamed n · Removed n` (a chip shows only when its count > 0).
  - `KeyRow({ row, status, canWrite, groupChoices, onChange, onRemove, onRevert, onCopy }: …)` — today's row markup (masked value trick kept), plus: left bar + tag by status, `OLD_KEY → NEW_KEY` for renamed rows, a second muted line (`was ••••••••` masked / real old value when `row.revealed`; `group: old → new`), and a Revert button on changed/renamed rows.
  - `KeyTable(props)` — header with `"N total"` or `"N of M"`, rows via `displayItems`, removed ghosts (red, struck-through key, Restore button), empty/no-match states, and the group chips that exist today. Filters combine: group AND search (key name, case-insensitive substring) AND status chip (`removed` chip shows only ghosts).
  - `ImportPanel(…)` — today's paste panel moved verbatim (auto-detect badge, Merge / Replace all, hint).
- VaultApp wiring: replace the badge in the header with `ChangeSummary`; replace the import panel, group chips and table markup with the components; the status line after import reads `Imported N keys from .env (merge): X new, Y changed` (counts from `keyStatuses` after applying; omit zero parts).

- [ ] **Step 1:** Create the five components by moving markup out of `VaultApp.tsx` and adding the new parts above.
- [ ] **Step 2:** Wire `VaultApp.tsx`; delete the moved markup and dead state (`importOpen`/`importText`/`importHint` may stay in `VaultApp` and be passed down).
- [ ] **Step 3:** Gates: lint, build, `pnpm test` → pass.

---

### Task 9: Final verification

- [ ] **Step 1:** `pnpm test`, `pnpm --filter dashboard lint`, `pnpm --filter dashboard build` → all pass.
- [ ] **Step 2:** Check no new file exceeds roughly 300 lines (`wc -l`), and `VaultApp.tsx` is smaller than 1,479 lines.
- [ ] **Step 3:** Run the dashboard against a local hub (`pnpm serve` plus `pnpm dev:dashboard`) and check in a browser at desktop and phone width, light and dark: tree expand and open, filter and ⌘K, resize/reset/keyboard, New project dialog, key search, import marking (merge and replace), edit, rename, revert, restore, save clears marks. If a hub cannot be run, report that the UI was not exercised in a browser.
- [ ] **Step 4:** Report what was and was not verified; do not commit.
