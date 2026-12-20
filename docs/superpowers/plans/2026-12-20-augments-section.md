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
