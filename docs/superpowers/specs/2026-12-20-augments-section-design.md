# Augments section in the Conditionals tab — design

Date: 2026-12-20. Size: small change. Replaces the "Editing" bullet of the Augments section in
`2026-12-19-v1-rework-design.md`.

## Why

Augment editing today is a panel bolted onto PF1 conditionals in the Conditionals tab. It confuses:

- Renaming an augment never changes its key: the tag is pinned at creation, so every new augment
  stays `@augments.newAugment` and the UI cannot change it.
- PP cost appears twice: the auto-added `1 * @augments.x` `charges` effect and the panel's
  "Power Point Cost" field (same data; the field rewrites the formula).
- The conditional's "Default" checkbox means nothing for augments (the use dialog replaces it with
  a counter).
- PF1's "name on one line, effects below" layout does not read as "an augment".

The data model is fine (`@augments.<tag>` counts, augments as PF1 conditionals plus metadata in
`action.flags["pf1-psionics"].augments`). Only the editing UI changes.

## Goals

- A dedicated **Augments** section at the top of the Conditionals tab of power actions, with its
  own layout (not PF1's conditional rows).
- An augment has a name, and the name is its key: `tag = pf1.utils.createTag(conditional.name)`,
  always derived, never stored. Renaming changes the key.
- PP cost edited in one place ("PP each"); the `charges` effect that implements it is not shown.
- No Default checkbox for augments, and no code path for augments with `default: true`
  (1.0 is unreleased: clean slate, no legacy data to support).
- Augment conditionals no longer appear in PF1's conditional list; ordinary conditionals on powers
  stay there, below the Augments section.

## Non-goals / anti-goals

- **No rewrite of formulas on rename.** Formulas elsewhere that use the old key break until the
  user fixes them (user decision: too much code for now). The card shows the live key so the change
  is visible.
- No migration (1.0 is unreleased).
- No change to the use dialog, action-use, notes or buff behaviour.
- Anti-goal: a UI that again looks like a conditional with extra fields.

## Approaches

- A. Dedicated Augments tab. Picked first, then dropped: PF1's tab list is static and shared by
  every action sheet, so a power-only tab needs a new libWrapper wrapper to hide it elsewhere.
- **B. Augments section at the top of the Conditionals tab (chosen).** Uses the existing
  `renderActionSheet` hook, no new wrapper, no change to PF1's tab list. Trade-off: augments and
  ordinary conditionals share one tab (separated by headings). Can move to a tab later.
- C. 0.x-style list plus a separate editor window per augment. Most code (new AppV2 app), window
  juggling.

## Design

Conditionals tab of a power action:

```
Augments
[Augment name......]  @augments.extraDice                 🗑
 PP each [1]   Max uses [—]   ☐ Expends focus
 Effects:  (@augments.extraDice)d6 | Damage | Normal       🗑
           + Add effect
 Effect notes [..........]   Footer notes [..........]
 (warnings: duplicate key, custom PP formula)
+ New augment

Conditionals
(PF1's own list, augment conditionals removed)
```

- **Plumbing.** The existing `renderActionSheet` hook in `scripts/action/action-sheet.mjs`, power
  items only, editable sheets only. On each render (including partial renders: check for own
  markup first) it removes PF1's `li.conditional[data-conditional=<augmentId>]` rows and inserts the
  Augments section, rendered from a new template, above PF1's `ol.conditionals`, plus a
  "Conditionals" heading over PF1's list. No libWrapper registration; the wrapper list stays at
  eleven.
- **Effect rows** use PF1's own input names (`conditionals.<id>.modifiers.<mid>.formula|target|
  subTarget|type|damageType|critical`) and PF1's `data-action`s (`addConditionalModifier`,
  `removeConditionalModifier`, `selectDamageType`, `removeConditional` for deleting an augment), so
  PF1's form handler saves them (they sit inside the sheet's form). Context per modifier mirrors PF1's `_prepareConditionalsTab`
  (target entry, sub-targets, modifier types, critical choices, `DamagePartModel`).
- **Hidden PP effect.** The first `charges` modifier is hidden when its formula has the generated
  shape `<n> * @augments.<tag>`. A customized `charges` formula is shown as a normal effect row with
  the existing "custom formula" warning.
- **Key derived from name.** Drop `tag` from the metadata flag (`AugmentFlag`) and from
  `getAugments` (`tag = createTag(conditional.name)`); every reader keeps using `augment.tag`.
- **Name field** has no `name` attribute (PF1's form must not see it) and its own change handler
  that writes, in one `action.update()`: conditional `name` and the hidden `charges` formula
  re-pointed at the new key (only when in generated shape). Other formulas are left alone.
- **No default augments.** Remove the dialog's `default: true` preview refresh
  (`injectAugmentCounters` `previewChanged` block and its comment). `addAugment` never sets
  `default`. `setAugmentCount`'s fill from `conditional.default` stays: it serves ordinary
  conditionals.
- **PP each / Max uses / Expends focus / notes**: own handlers, as the current panel's
  `onPanelChange` (PP each keeps rewriting the hidden `charges` formula).
- **New augment** button in the section: as today's `addAugment` (name "New Augment", made unique
  as "New Augment 2" etc. so the derived key is unique, generated `charges` modifier).
- **Duplicate key warning** kept (no auto-suffix on rename).
- **Removed:** `templates/action/augment-panel.hbs`, the per-conditional panel and the
  "New Augment" row injected into PF1's list. `pruneOrphans` stays.

## Compendium content

Audit of `packs-source/` (2026-12-20): 763 augments; none `default: true`; every one has a generated
`charges` modifier matching its cost; no duplicate keys within an action; every `@augments.<x>`
reference in the 417 powers that use them resolves to an augment on the same item. Only one
augment's name does not derive its stored key:

- *Temporary Awakening*: "2nd-Level Power" (stored `secondLevelPower`, name gives
  `ndlevelPower`). Rename to "Second Level Power".

Content changes: remove `tag:` from every augment flag in `packs-source/` (a one-off script in the
scratchpad, not committed; fix the one name first), then `npm run packs:compile`. The converter
(`tools/convert/transforms.mjs`) stops emitting `tag`; the key comes from the augment name, and a
0.x augment whose explicit tag differs from its name gets an `augment-tag-name` warning (manual
rename). `test/unit/power-augment-refs.test.mjs`
and `test/unit/convert.test.mjs` move to the derived key; the refs test keeps guarding that every
`@augments.<x>` resolves and that no two augments on an action share a key.

## Tests

Quench (`test/quench/augment-sheet.test.mjs`, batch `pf1-psionics.augment-sheet`): section present on
power actions and absent on other items; augment conditionals absent from PF1's conditional
list, ordinary conditionals still present; rename
changes tag and the hidden PP formula; PP each edit updates the formula; add/remove effect via the
section persists; hidden `charges` row not rendered, custom one rendered with warning. Smoke batch still
passes. Vitest only if a pure helper is added (e.g. the generated-shape check).

## Left to the builder

Template/CSS structure, i18n key names (old panel keys pruned with
`npm run i18n:audit -- --prune`).

## Revision (2026-12-20, after UI review)

- **No Effects list on augment cards.** Augment mechanics live in the action's own formulas via
  `@augments.<key>` (damage parts, save DC offset, duration, range, notes). The 82 existing augment
  effects in the compendium (48 DC, 34 damage, 54 powers) are folded into those formulas by the
  converter (`foldAugmentEffects`) and a one-off content rewrite. Augment conditionals keep only
  the generated `charges` modifier.
- **Notes** are PF1 Usage-tab style single-line lists ("+ Add Note", one input per note, minus to
  remove) instead of textareas.
- **PP each** always writes the generated `charges` formula; a customized one (no longer editable
  anywhere) is replaced, and the card warns while it is present.
- Unlinked powers add the action's `save.dc` offset to their fallback DC, so a folded DC effect is
  not lost.
