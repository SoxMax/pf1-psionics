# Task 12 report: augment editing in the action sheet

## Panel structure
`renderActionSheet` hook (scripts/action/action-sheet.mjs), power items only, editable sheets only.
- "New Augment" link inserted before PF1's "Add Conditional" row (`data-action="psionicsAddAugment"`).
- For every conditional with a metadata entry, a `.psionics-augment-panel` (templates/action/augment-panel.hbs) is appended to its `li.conditional`: cost, max uses (empty = unlimited), requires focus, effect notes and footer notes (one per line textareas), the `@augments.<tag>` code, a per-use hint, and a duplicate-tag warning.
- Double injection guard: each injection checks for its own markup (button / per-conditional panel) since the hook fires on partial renders.
- Panel inputs have no `name` and the panel stops `change` propagation, so PF1's submitOnChange form handler never sees them. Changes go through `action.update(...)`.

## Sync
- Create: one `action.update` writes conditional (localized "New Augment"), its `charges` modifier `1 * @augments.<tag>` and metadata `{cost:1,maxUses:null,requiresFocus:false,effectNotes:[],footerNotes:[],tag}` (atomic; ids from randomID(16)).
- Edit cost: updates metadata and the first `charges` modifier formula (adds one if missing) in the same update. Other fields only touch metadata. The tag is always re-pinned in metadata on edit.
- Delete: PF1's own delete handler runs; orphan metadata is pruned on the next sheet render (`pruneOrphans`, `ForcedDeletion`). Chosen over libWrapper (none used) and over preUpdateItem parsing. `getAugments` already ignores orphans meanwhile. If the sheet is closed when a conditional is deleted elsewhere, pruning waits for the next open (harmless).

## Tag strategy
Explicit `tag` stored in metadata at creation (camelCase of the name, numeric suffix if already taken), so renaming a conditional never breaks formulas. Tag is shown read-only in the panel. Duplicate tags (hand edits, converted content) show a warning.

## TDD
RED: `npm run test:quench -- pf1-psionics.augment-sheet` failed all tests ("No New Augment button") before implementation. GREEN: 8/8 after. Tests: create, unique tags, cost edit, rename keeps tag, max/focus/notes, delete prunes metadata, duplicate warning, non-power has no panel.

## Files
scripts/action/action-sheet.mjs (new), templates/action/augment-panel.hbs (new), test/quench/augment-sheet.test.mjs (new), test/quench/index.mjs, scripts/psionics.mjs, lang/en.json (Augments.Panel.*), styles/augment-editor.css.

## Concerns
- Per-use hint is in the panel header area, not beside each modifier formula (would alter PF1's flexrow modifier layout). 
- Only conditionals that already have metadata get a panel; existing plain conditionals cannot be converted in the UI (80/20).
- Human visual check of layout/CSS pending; verified only through Quench-driven render and inputs.

## Fix round 1
Changes (scripts/action/action-sheet.mjs, templates/action/augment-panel.hbs, lang/en.json, test/quench/augment-sheet.test.mjs):
- Cost edit only rewrites the charges formula when it still has the generated shape `<number> * @augments.<tag>` (regex replaces just the number). Customized formulas are untouched. The panel shows `.psionics-augment-formula-warning` when the charges formula is not `<meta.cost> * @augments.<tag>` (whitespace-insensitive) or is missing.
- `pruneOrphans` is async with a module-level `Set` of action uuids in flight (removed in `finally`) and try/catch error logging; `isEditable` guard kept.
- Tests: generated formula + cost 3 -> `3 * @augments.<tag>`; customized `2 * @augments.<tag> + 1` stays unchanged and warning shows. Added a `waitFor` poll helper for the new test (other fixed waits left).
Commands: `npm run test:quench -- pf1-psionics.augment-sheet` -> "Quench pf1-psionics.augment-sheet: 10 passed, 0 failed, 0 pending (10 total)"; lint 0 errors; typecheck 0 errors; vitest 24 passed.
