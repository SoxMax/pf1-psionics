# Augments Section Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the per-conditional augment panel with an Augments section at the top of the action sheet's Conditionals tab, where an augment's name is its `@augments.<key>`.

**Architecture:** The existing `renderActionSheet` hook (`scripts/action/action-sheet.mjs`) removes PF1's rows for augment conditionals and inserts a section rendered from a new template. Effect rows reuse PF1's input names and `data-action`s so PF1's form and handlers save them. The augment key is no longer stored: `getAugments` derives it from the conditional name. Content drops the stored `tag`.

**Tech Stack:** FoundryVTT v14 AppV2, PF1 v12 ActionSheet, Handlebars, Vitest, Quench.

**Spec:** `docs/superpowers/specs/2026-12-20-augments-section-design.md`

## Global Constraints

- Key = `pf1.utils.createTag(conditional.name)` (runtime) / `createTag` in `tools/convert/transforms.mjs` (tools, tests). Never stored.
- No libWrapper registration added; wrapper list stays at eleven.
- No code path for `default: true` augments. `setAugmentCount`'s fill from `conditional.default` stays (ordinary conditionals).
- Formulas elsewhere are never rewritten on rename.
- Hidden PP effect: the first `charges` modifier, hidden only when its formula equals `chargesFormula(cost, key)` whitespace aside.
- All user-facing strings via `game.i18n` (`PF1-Psionics.Augments.*`); `npm run i18n:audit` clean.
- Branch `ux/augments-section` from `v1.0`. Stage files explicitly.
- Stop Foundry before `npm run packs:compile`; start it again for Quench (commands in `CLAUDE.md`).

## Review Focus

1. Renaming to a name with no key (`""`, `"!!"`, `"123"`): rename refused, input reset, warning notification; data unchanged.
2. Renaming to another augment's name: saved, duplicate-key warning shown on both cards.
3. Partial re-render of the Conditionals part (changing an effect's target): exactly one Augments section, augment rows still absent from PF1's list.
4. Customized `charges` formula: shown as a normal effect row with the custom-formula warning; rename and PP edits leave it unchanged.
5. Power with both an augment and an ordinary conditional: ordinary one stays in PF1's list and is untouched by augment edits/deletes.

---

### Task 1: Key derived from name; charges helpers; drop default-augment handling

**Files:**
- Modify: `scripts/action/augments.mjs` (typedef `AugmentFlag` loses `tag`; `getAugments`; new pure helpers)
- Modify: `scripts/action/action-dialog.mjs:139-185` (remove `default: true` preview sync)
- Modify: `scripts/action/action-sheet.mjs` (stop writing `tag`; use the new helpers) — interim, Task 3 rewrites the UI
- Test: `test/unit/augments.test.mjs`

**Interfaces:**
- Produces (in `augments.mjs`, no Foundry globals at module top level):
  - `chargesFormula(cost: number, key: string): string` → `"<cost> * @augments.<key>"` (moved from action-sheet.mjs)
  - `isGeneratedCharges(formula: unknown, cost: number, key: string): boolean` — true iff string equal to `chargesFormula(cost, key)` with all whitespace removed on both sides
  - `uniqueAugmentName(base: string, takenKeys: Set<string>, createTag: (s: string) => string): string` → `base`, else `"<base> 2"`, `"<base> 3"`… first whose key is free
  - `getAugments(action)`: `tag` = `pf1.utils.createTag(conditional.name)`; ignores any stored `tag`

- [ ] **Step 1: Write failing unit tests** in `test/unit/augments.test.mjs` (import `createTag` from `tools/convert/transforms.mjs`):
  - `isGeneratedCharges("2 * @augments.damage", 2, "damage")` → true; `"2*@augments.damage"` → true; `"3 * @augments.damage"` with cost 2 → false; `"2 * @augments.damage + 1"` → false; `undefined` → false.
  - `uniqueAugmentName("New Augment", new Set(), createTag)` → `"New Augment"`; with `{"newAugment"}` → `"New Augment 2"`; with `{"newAugment","newAugment2"}` → `"New Augment 3"`.
- [ ] **Step 2:** `npx vitest run test/unit/augments.test.mjs` → FAIL (not exported).
- [ ] **Step 3:** Implement the helpers and change `getAugments`. In `action-sheet.mjs`: import `chargesFormula`/`isGeneratedCharges` from `augments.mjs`; `addAugment` names via `uniqueAugmentName` and writes no `tag`; `onPanelChange` stops pinning `meta.tag`; `chargesUpdate` rewrites only when `isGeneratedCharges` (replace the regex). In `action-dialog.mjs` `injectAugmentCounters`: delete the enabled-sync block, `previewChanged`, and the trailing `_refreshAttackBonuses`/re-render (they exist only for `default: true` augments).
- [ ] **Step 4:** `npx vitest run test/unit/augments.test.mjs` → PASS; `npm run lint` and `npm run typecheck` clean.
- [ ] **Step 5: Commit** `refactor(augments): derive the key from the augment name` (stage the three scripts and the test).

### Task 2: Compendium content and converter without stored keys

**Files:**
- Modify: `packs-source/**/*.yaml` (remove `tag:` under `flags.pf1-psionics.augments.<id>`; *Temporary Awakening* conditional `2nd-Level Power` → `Second Level Power`)
- Modify: `tools/convert/transforms.mjs` (`convertAugments`, the `tags` set in `convertPower` ~line 817, `checkAugmentRefs` if it reads `entry.tag`)
- Test: `test/unit/power-augment-refs.test.mjs`, `test/unit/convert.test.mjs:213-220`

**Interfaces:**
- Consumes: Task 1 rule (key = `createTag(conditional.name)`).

- [ ] **Step 1: Update tests first.** `power-augment-refs.test.mjs`: `definedTags` uses `createTag(conditional.name)` only; add test "no two augments on one action share a key" (collect per action, expect failures `[]`); add test "augment metadata stores no tag" (no augment flag entry has a `tag` property). `convert.test.mjs`: replace "an explicit augment tag wins over the name" with "an explicit 0.x tag that differs from the name warns and the key comes from the name": set `augments[1].tag = "extra"`, expect metadata has no `tag`, charges formula uses `createTag(<that augment's name>)`, and a warning starting `augment-tag-name:`.
- [ ] **Step 2:** `npx vitest run test/unit/power-augment-refs.test.mjs test/unit/convert.test.mjs` → FAIL (stored tags present; converter still stores `tag`).
- [ ] **Step 3:** Converter: `key = createTag(name)` (fallback `augment<N>` with the existing `augment-tag` warning; when the fallback is used, also set the conditional `name` to `"Augment <N>"` so the key still derives); when `augment.tag` is set and differs from `key`, `warn("augment-tag-name", …)`; metadata without `tag`; `convertPower`'s `tags` set and `checkAugmentRefs` derive from conditional names. Content: one-off scratchpad script (not committed) that deletes `tag` from every augment flag entry in `packs-source/` and preserves formatting via the same YAML dump the pack tools use (check `tools/` for the serializer; if none, use `yaml.dump` with the options in `tools/packs*.mjs`); rename the *Temporary Awakening* conditional by hand. Diff must show only removed `tag:` lines plus the one rename.
- [ ] **Step 4:** `npx vitest run` → all PASS. Stop Foundry, `npm run packs:compile` → no errors.
- [ ] **Step 5: Commit** `content(augments): drop stored augment keys; key comes from the name` (stage `packs-source/`, `tools/convert/transforms.mjs`, the two tests).

### Task 3: Augments section in the Conditionals tab

**Files:**
- Create: `templates/action/augment-section.hbs`
- Delete: `templates/action/augment-panel.hbs`
- Modify: `scripts/action/action-sheet.mjs` (replace `injectNewAugmentButton`/`injectPanels`/panel handlers)
- Modify: `styles/augment-editor.css` (rewrite for the section), `lang/en.json` (`PF1-Psionics.Augments.*`)
- Modify: `docs/superpowers/specs/2026-12-19-v1-rework-design.md` (Augments: "Editing" bullet → points to the new spec; metadata bullet drops `tag`, "`tag` = createTag(name)" without "unless overridden")
- Test: `test/quench/augment-sheet.test.mjs` (rewrite)

**Interfaces:**
- Consumes: `getAugments`, `chargesFormula`, `isGeneratedCharges`, `uniqueAugmentName` (Task 1); `pruneOrphans`, `addAugment` (existing).
- Produces DOM contract (tests and CSS rely on it):
  - `section.tab[data-tab="conditionals"] .psionics-augments` — the section, inserted before PF1's `ol.conditionals`, followed by an `<h3 class="psionics-conditionals-heading">` over PF1's list.
  - `.psionics-augment[data-conditional="<id>"]` — one card per augment; contains `[data-field="name"|"cost"|"maxUses"|"requiresFocus"|"effectNotes"|"footerNotes"]` (no `name` attribute), `.psionics-augment-key` (text `@augments.<key>`), `[data-action="removeConditional"]`.
  - Effect rows: `li.conditional-modifier[data-conditional][data-modifier]` with PF1 input names `conditionals.<id>.modifiers.<mid>.{formula,target,subTarget,type,critical}`, damage-type button `data-action="selectDamageType"` + `data-name`, delete `data-action="removeConditionalModifier"`; add row `data-action="addConditionalModifier"`. Same markup and `__delete` hidden inputs as PF1's `action-conditionals.hbs` modifier row.
  - `[data-action="psionicsAddAugment"]` — New augment button (own click listener).
  - Warnings: `.psionics-augment-warning.psionics-augment-duplicate`, `.psionics-augment-warning.psionics-augment-formula-warning`.

- [ ] **Step 1: Rewrite the Quench batch** `pf1-psionics.augment-sheet` (keep helpers; selectors per the DOM contract). Tests:
  - "New augment creates a conditional named New Augment with metadata and a hidden charges modifier": cost 1, metadata has no `tag`, charges formula `1 * @augments.newAugment`, card exists, no `li.conditional-modifier` for that charges id in the card.
  - "two new augments get different keys": names `New Augment`, `New Augment 2`; key texts `@augments.newAugment`, `@augments.newAugment2`.
  - "augment rows are absent from PF1's list; an ordinary conditional stays" (create one ordinary conditional via `pf1.models.components.Conditional.create([{ name: "Plain" }], { parent: action })`): no `ol.conditionals > li.conditional[data-conditional=<augId>]`, PF1 row for Plain present.
  - "renaming changes the key and re-points the hidden charges formula": edit name → `Extra Dice`; conditional name saved; key text `@augments.extraDice`; charges `1 * @augments.extraDice`.
  - "renaming to a name without a key is refused" (`"!!"`): name and charges unchanged; input value restored.
  - "renaming to another augment's name shows the duplicate warning".
  - "PP each updates metadata and the generated charges formula" (3 → `3 * @augments.newAugment`).
  - "a customized charges formula is shown as an effect row with a warning and left alone by PP and rename edits".
  - "saves max uses, focus and notes" (as today, new selectors).
  - "effects added in the card persist and keep the section single after re-render": click add effect → one modifier besides charges; set its target via the `select` + `change` → saved; exactly one `.psionics-augments`.
  - "deleting an augment removes the conditional and its metadata; the ordinary conditional stays" (call `conditional.delete()` as today; prompt-free).
  - "no section or button on a non-power item".
- [ ] **Step 2:** Start Foundry; `npm run test:quench -- "augment-sheet"` → FAIL (old panel).
- [ ] **Step 3: Implement.**
  - `onRenderActionSheet`: power + editable → `pruneOrphans`, then `injectAugmentSection(app, element)` (async, errors logged). Guard: skip when the Conditionals section already has `.psionics-augments`; re-check after the async render (concurrent render). Remove PF1 rows for augment ids from `ol.conditionals`.
  - Context per augment: `id, name, key, cost, maxUses, requiresFocus, effectNotes, footerNotes (joined by "\n"), duplicate, formulaWarning, modifiers`. `modifiers` = conditional modifiers minus the first `charges` modifier when `isGeneratedCharges`; each modifier prepared exactly like PF1 `_prepareConditionalsTab` (`_path`, `targetEntry`, `subTargets`, `choices.modifierTypes`, `choices.critical`, `damage` = `new pf1.models.action.DamagePartModel({ types: mod.damageType })`); root `choices.conditionalTargets = action.getConditionalTargets()`. `formulaWarning` = first `charges` modifier exists and is not generated. Render with `foundry.applications.handlebars.renderTemplate`.
  - Change listener on the section: events from `[data-field]` → `stopPropagation()` and own handler; others bubble to PF1's form.
  - Name handler: `key = pf1.utils.createTag(value.trim())`; empty → `ui.notifications.warn(PF1-Psionics.Augments.Warning.NoKey)`, restore input, no update. Else one `action.update`: conditional `name`, plus charges formula `chargesFormula(cost, key)` when the current one `isGeneratedCharges(formula, cost, oldKey)`.
  - Cost handler: metadata `cost` plus charges rewrite only when generated; add a charges modifier when none exists (as today).
  - Remove: `injectNewAugmentButton`, `injectPanels`, `PANEL_TEMPLATE`, the panel's regex `chargesUpdate`. Preload the new template instead.
  - Template layout per spec sketch: header row (name input, key, trash), fields row (PP each, Max uses with "Unlimited" placeholder, Expends focus), "Effects" list + add row, two note textareas ("One note per line" placeholder), warnings; "New augment" button after the cards; `h3` "Augments" before, `h3` "Conditionals" after.
  - Lang: keep keys still used; add `Augments.Section.Title` ("Augments"), `Augments.Section.Conditionals` ("Conditionals"), `Augments.CostEachLabel` ("PP each"), `Augments.Effects` ("Effects"), `Augments.Warning.NoKey` ("An augment name needs at least one letter: it becomes @augments.<name>."), move `Panel.FormulaMismatch`/`Panel.DuplicateTag` under `Augments.Warning.*` (reword "tag" → "name"). Then `npm run i18n:audit -- --prune`.
  - Update the rework spec bullets listed under Files.
- [ ] **Step 4:** `npm run lint`, `npm run typecheck`, `npm run i18n:audit` clean; `npm run test:quench -- "augment-sheet"` → PASS; then `npm run test:quench -- "augments"` and `npm run test:quench -- "smoke"` → PASS.
- [ ] **Step 5: Commit** `ux: augments section in the action sheet's Conditionals tab` (stage only this task's files).

### Task 4: Final check

- [ ] `npx vitest run` → PASS; full `npm run test:quench` once → PASS (several minutes; never two at once).
- [ ] Whole-branch review (fresh reviewer), fix findings, re-run affected checks.
- [ ] Report to the user; merging into `v1.0` is their call.

---

## Addendum (2026-12-20, user review of the UI)

User: augments do not need conditional-style Effects; note boxes should be small like the Usage
tab's Notes. Decision: move the 82 existing augment effects (48 `dc`, 34 `damage`, 54 powers) into
the action's own formulas; authors write `@augments.<key>` in the Details tab, as duration and range
already do. Task 4 (final check) runs after these.

### Task 5: Fold augment effects into action formulas (converter + content)

**Files:**
- Modify: `tools/convert/transforms.mjs` (new exported `foldAugmentEffects(action, warn)`, called at the end of `convertAugments`)
- Modify: `packs-source/powers/**` (54 powers; one-off scratchpad script using `foldAugmentEffects`, dumped with `yaml.dump(doc, { sortKeys: true })` like `tools/convert/run.mjs`)
- Modify: `scripts/models/power-model.mjs` `getDC` unlinked branch: add the action's `save.dc` offset too (a folded DC effect must not vanish on unlinked powers)
- Test: `test/unit/convert.test.mjs`, `test/unit/power-augment-refs.test.mjs`, `test/quench/augments.test.mjs`

**Interfaces:**
- Produces: `foldAugmentEffects(action: object, warn: (kind: string, detail: string) => void): void` — mutates a v12 action source object. For each augment conditional (id in `flags.pf1-psionics.augments`), every modifier except `charges`:
  - `dc` → `action.save.dc` = `F` when empty, else `"<old> + F"`.
  - `damage` → first `action.damage.parts` entry whose `types` set-equals the modifier's `damageType` (or the first part when the modifier has none) gets `"<old> + F"`; else a new part `{ formula: F, types: damageType ?? [] }`.
  - anything else → kept, `warn("augment-effect-unfolded", …)`.
  - folded modifiers are deleted.

- [ ] **Step 1: Failing tests.** Unit `foldAugmentEffects`: dc into empty save.dc → `"1 * @augments.dc"`; dc into `"2"` → `"2 + 1 * @augments.dc"`; damage with matching type → `"2d10 + (@augments.damage)d10"`; damage with other type → new part; `cl` modifier kept with warning; charges modifier and non-augment conditionals untouched. `convert.test.mjs` spasm: augment conditionals carry only `charges`, action damage/save carry the formulas. `power-augment-refs.test.mjs`: new test "augment conditionals carry only the charges modifier". Quench `augments`: Energy Ray fixture moves `(@augments.damage)d6` into the damage part (`1d6 + (@augments.damage)d6`); count-0 assertion becomes "no `([1-9]…)d6`"; new test "a DC augment in the save DC offset raises the card DC per use" (save.dc `1 * @augments.damage`, count 2 → `shared.saveDC` = count-0 DC + 2).
- [ ] **Step 2:** `npx vitest run` → new tests FAIL.
- [ ] **Step 3:** Implement `foldAugmentEffects`, call it in `convertAugments`; content script (parse-compare every touched file: equal to the original apart from folded modifiers / save.dc / damage parts); `getDC` unlinked fix.
- [ ] **Step 4:** `npx vitest run` PASS; stop Foundry, `npm run packs:compile`, start Foundry; `npm run test:quench -- "pf1-psionics.augments"` and `"pf1-psionics.packs"` PASS.
- [ ] **Step 5: Commit** `content(augments): move augment effects into action formulas`.

### Task 6: Card without Effects; notes as single-line lists

**Files:** `templates/action/augment-section.hbs`, `scripts/action/action-sheet.mjs`, `styles/augment-editor.css`, `lang/en.json`, `test/quench/augment-sheet.test.mjs`, `README.md`, spec.

- Card: header (name, key, delete), fields row (PP each, Max uses, Expends focus), then Effect Notes and Footer Notes as PF1 Usage-tab style lists: header line with "+ Add Note", one `input[type=text][data-field="effectNotes"|"footerNotes"][data-index]` per note with a minus control; warnings. No effect rows; `modifierContext`/`conditionalTargets` removed.
- PP each always writes the generated `charges` formula (a customized one can no longer be edited anywhere, so it is replaced); the warning on a customized formula says so and shows it.
- Note handlers: add appends `""`, minus removes that index, change sets that index (empty lines kept while editing, trimmed-empty dropped on save of the list).

- [ ] **Step 1: Failing Quench tests:** "cards show no effect rows" (no `.conditional-modifier` in `.psionics-augments`); "notes: add, edit and delete single-line notes"; "PP each replaces a customized charges formula" (replaces the old keep-and-warn test); drop the effect-row test.
- [ ] **Step 2:** run `pf1-psionics.augment-sheet` → FAIL.
- [ ] **Step 3:** implement; README authoring steps updated (effects go in the action's formulas).
- [ ] **Step 4:** lint, typecheck, i18n audit, `augment-sheet` + `augments` + `smoke` PASS; screenshot check.
- [ ] **Step 5: Commit** `ux(augments): drop effect rows; notes as single-line lists`.
