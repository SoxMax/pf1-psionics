# pf1-psionics 1.0 Rework — Design

Date: 2026-12-19
Branch: `rework/v1.0-pf1-v12`
Status: Draft — awaiting user approval (builder check done)

## Intent

PF1 v12 (Foundry v14) rebuilt the system around data models, ApplicationV2 sheets, records instead of
arrays, spellcasting-as-items, skills-as-items and new hook IDs. The 0.x module was written while
learning Foundry and PF1 v11, and copies many v11 patterns (actor flags as pseudo-spellbooks,
document subclasses, libWrapper-heavy sheet surgery, jQuery DOM injection). It does not load on v12.

1.0 is a **breaking rewrite that targets PF1 v12 only**, built the way v12 itself builds things. The
goal is less code, fewer hacks, and far less libWrapper — leaning on v12's extension points
(data models, `PARTS`/`TABS`, item supplements, change-target hooks, `pf1.*` hooks) instead of
patching PF1 internals.

## Goals

- Module loads and works on **PF1 ≥ 12.0, Foundry ≥ 14.370**.
- Psionic **powers** as a first-class item type built on PF1's `ActionItemModel`.
- Psionic **manifesters** as their own item type (one per manifesting class), mirroring how v12 models
  spellcasting profiles, so manifesting behaviour is isolated and inspectable.
- Shared actor **power point pool** and **psionic focus**, recharged on rest.
- **Augments** on power actions, chosen in the action dialog, affecting PP cost, damage, DC, CL,
  duration, notes, and focus requirement (same feature set as 0.x), and **carried into buffs**
  applied from the power's chat card (level, duration, dictionary flags).
- **Psionics–Magic Transparency**: power resistance = spell resistance; existing PF1 items granting
  CL / concentration / DC / SR bonuses apply to manifesters with no edits.
- A **Psionics tab** on character/NPC sheets with one sub-tab per manifester.
- All compendium content (powers, feats, classes, races, buffs, macros, rules) converted to v12 data
  shapes; scrapers emit v12 shapes.
- Psionic skills (Knowledge (Psionics), Autohypnosis) as PF1 v12 `skill` items.
- Compendium browser for powers; `@Browse`/`@Apply`/`@Condition`-style enrichers still working.
- Public API (`game.modules.get("pf1-psionics").api`, `actor.psionics.*`) kept, adapted to new data.

## Non-goals

- **No migration of 0.x worlds.** 1.0 is a fresh start; the 0.x migration system and its tests are
  deleted. Release notes say: re-add powers/classes from the compendiums. No cleanup tool.
  *(Builder call)* Code must tolerate leftover 0.x data without crashing actor prep or sheets
  (ignore unknown `flags.pf1-psionics.*` keys; old power items may show as invalid documents).
- **No parallel 0.x line.** 0.x is not maintained for PF1 v11 during the rework; 1.0 replaces
  `main` when ready (user decision). CI/release workflows only need to handle one line.
- No PF1 v11 or Foundry v13 support.
- No new psionic rules features beyond 0.x parity (e.g. psicrystals, psionic items crafting) — those
  can follow 1.0.
- No rules-text transparency automation (e.g. *detect magic* seeing psionic auras).

## Anti-goals (would make 1.0 a failure even if it "works")

- Re-creating 0.x patterns on top of v12: actor-flag pseudo-spellbooks, `CONFIG.Item.documentClasses`
  subclasses, jQuery DOM surgery on PF1 sheets, wrapping PF1 private sheet methods.
- libWrapper used where a hook, data model method, `PARTS`/`TABS` entry or supplement would do.
  Wrappers are fine when justified; every one is listed in this doc with the reason no hook exists.
- Editing PF1-native content in our packs so it only works with this module (transparency must come
  from the module side).
- Shipping pack data that PF1 v12 still has to "fragile-migrate" in memory (items carrying
  `system._pending` cannot be edited — see constraints).

## Constraints (facts from the v12 audit)

- PF1 v12 ignores `CONFIG.Item.documentClasses`; there is only `ItemPF`. Type behaviour lives on
  `item.system` (the data model). `ItemPF` delegates `getRollData`, `getLabels`, `getDescription`,
  `addCharges`, `charges`, `maxCharges`, `isCharged`, `canUse`, `getDefaultChargeFormula`, etc.
  to `this.system.*`.
- `system.actions`, `changes`, `contextNotes`, `scriptCalls`, `notes` are **records keyed by id**.
  Actions are always instantiated as `pf1.models.components.Action` (no subclass hook). Actions now
  support arbitrary `flags`.
- PF1 never migrates **module packs** or **module item types**. Old-shaped data in native item types
  is converted in memory and marks `system._pending`, which blocks every later update. So all pack
  YAML must be written in v12 shape.
- Actor sheets (`pf1.applications.actor.abstract.BaseCharacterSheetPF`) and item sheets
  (`pf1.applications.item.abstract.ItemSheetPF` and subclasses such as `SpellSheetPF`) are AppV2
  with static `PARTS` and `TABS` and `_getTabsConfig(group)`. Actions use static `data-action`
  handlers.
- PF1 actor code only collects items of type `spellcasting` into `actor.system.spells`; a module item
  type gets none of that wiring automatically.
- Bonuses are applied by `setProperty(actor, path, value)` on paths returned by
  `actor.getChangeTargets()`, which fires hook `pf1.change.targets(target, results, {type, value, actor})`.
- Hook IDs relevant to us: `pf1.actor.prepareBaseData`, `pf1.actor.prepareDerivedData`,
  `pf1.rest.configure` / `pf1.rest`, `pf1.register.scriptCalls`, `pf1.rollData`,
  `pf1.change.targets`, `pf1.action.init`, `pf1.action.configure`, `pf1.action.message.configure`,
  `pf1.action.finished`, `pf1.roll.cl(.configure)`, `pf1.roll.concentration(.configure)`.
  Old `pf1*` names are deprecated shims (some missing or broken); 1.0 uses only new IDs.
- **No hook exists between the action dialog closing and `ActionUse.applyConfig()` /
  `handleConditionals()` / `prepareChargeCost()`.** `pf1.action.configure` fires after chat attacks
  are already generated. Augments need to act in that gap.
- PF1 class items support `links.supplements` (`ItemPF._createSupplements`): linked items are
  created on the actor when the class is added, linked by `system.class` tag.
- Skills are `skill` items. PF1 builds its skill list from packs listed in setting
  `pf1.skills.packs` (plus core packs). Skill ids are camelCase, grouped as `grouping.identifier`
  (e.g. `knowledge.planes`).
- Item boolean flags are a `SetField`; change `flags` are string arrays; class skills are id arrays;
  `classAssociations` merged into `links.supplements`.
- Project rule (CLAUDE.md): changes are not done until verified in the live Foundry instance.

## Approaches considered — manifester model

| | Approach | Trade-offs |
|---|---|---|
| A | Reuse PF1 `spellcasting` item with a new `psionic` kind; psionic data in flags | Free CL/concentration/rolls/chat buttons/transparency via `system.spells`. But manifesters appear in PF1's Spells tab with slot UI that makes no sense; PF1 branches on `type === "spell"` so powers still need custom handling; couples us to PF1 spellcasting internals; per-profile spell points fight the shared PP pool. |
| **B** | **Own item type `pf1-psionics.manifester`, modelled on PF1's `SpellcastingModel`** | Clean isolation, full control of data/UI, minimal libWrapper. Costs ~150 lines for CL/concentration/rolls (on `pf1.dice.d20Roll` + `pf1.roll.*` hooks) and one change-target hook for transparency. |
| C | Module type subclassing `SpellcastingModel` | Inherits slot baggage, still not in `itemTypes.spellcasting`, tightly coupled to internals. Dropped. |

**Chosen: B** (user decision). Reason: isolates psionic behaviour, matches the rules (one shared PP
pool across all manifesting classes), avoids fighting PF1's spell UI.

## Design

### Module layout (suggested)

Flat-ish, locality over layers. Each file owns one concept end to end.

```
scripts/
  psionics.mjs            entry: imports and hook registration
  config.mjs              pf1.config.psionics.*, change targets, sheet sections, browser registration
  models/
    power-model.mjs       PowerModel extends pf1.models.item.ActionItemModel
    manifester-model.mjs  ManifesterModel (CL, concentration, DC, PP contribution, rolls)
    augment.mjs           AugmentModel (DataModel) + read/write helpers for action flags
  actor/
    psionics-actor.mjs    prepare hooks: manifester map, PP pool, focus; rest; actor.psionics helpers
    transparency.mjs      pf1.change.targets handler
  action/
    action-use.mjs        augment application, PP/focus checks, message flags
    action-dialog.mjs     augment/PP-offset UI in ActionDialog
    action-sheet.mjs      augment list in ActionSheet
  sheets/
    power-sheet.mjs       AppV2 PowerSheet
    manifester-sheet.mjs  AppV2 ManifesterSheet
    augment-editor.mjs    AppV2 augment editor
    actor-psionics-tab.mjs PARTS/TABS registration for character/NPC sheets
  browser/                PsionicPowerBrowser + filters
  enrichers/              @Psionic… enrichers (port)
  api/                    power points / focus API (port)
templates/  styles/  lang/  packs-source/  tools/
```

### Power item — `pf1-psionics.power`

- `PowerModel extends pf1.models.item.ActionItemModel`. Inherits actions/notes/changes/contextNotes/
  scriptCalls records, description, tags, sources, uses, links, flags, roll data plumbing.
- Own fields: `level` (0–9), `discipline`, `subdiscipline` (set of ids), `descriptors` (set),
  `display` {auditory, material, mental, olfactory, visual} (fix 0.x `olefactory` typo),
  `manifestTime` (`value`, `units`), `learnedAt.class` record, `manifester` (manifester identifier,
  mirrors PF1 `spell.system.profile`), `pr` boolean (power resistance applies), `modifiers` {cl, sl},
  `atWill`.
- Model methods (what `ItemPF` delegates to): `getRollData` (adds `@sl`, `@cl`, `@ablMod`,
  `@class`, `@manifester`, falls back to minimum SL/CL from `learnedAt` when unlinked),
  `getLabels`, `getDescription` / description data (power header template), `getProfile()`-style
  accessor `getManifester()`, charge API (`isCharged`, `charges` = actor PP available, `maxCharges`,
  `getDefaultChargeFormula` = `max(0, @sl * 2 - 1)` unless overridden, `addCharges` spends/restores
  PP through the actor pool), `getConcentrationDC`, conditional targets (adds `cl`).
- Traits use v12's uniform trait structure (study PF1 `SpellModel` for `descriptors`/`subschool`
  handling and copy that pattern).
- Default action created for new powers (like PF1 spells).

### Augments — rebuilt on PF1 action conditionals

0.x augments were a parallel mechanic (own embedded model, own effect math, wrapped ActionUse
methods). PF1 v12 **action conditionals** already provide most of it: a named option shown in the
action dialog, with modifiers targeting `damage`, `dc`, `cl`, `charges` (use cost = PP for powers),
`attack`, `critMult`, `size`, `effect`/`misc` sub-targets, rolled against action roll data in
`ActionUse.handleConditionals()` after the dialog closes, and edited in PF1's ActionSheet
Conditionals tab.

Content survey (0.x packs, 600 powers): 754 augments on 417 powers. 565 have footer notes, 352 a
max-uses limit, 33 a damage bonus, 13 a DC bonus, 27 require focus, 12 effect notes, 3 a duration
multiplier, 2 `special`. `@augments.<tag>` is referenced 579 times in formulas/notes;
`@augment.*` 10 times.

Design:

- **An augment is a PF1 conditional** on the power's action. Mechanical effects are ordinary
  conditional modifiers whose formulas scale with the count via `@augments.<tag>`, e.g. damage
  `(@augments.damage)d6`, PP cost (`charges`) `2 * @augments.damage`, DC `@augments.dc`.
- **Psionic metadata** lives in `action.flags["pf1-psionics"].augments[conditionalId]`:
  `{ cost, maxUses, requiresFocus, effectNotes[], footerNotes[] }`. A small `AugmentData` helper
  (plain object or light `DataModel`) reads/cleans it. `tag` = PF1's `createTag(conditional.name)`
  unless overridden.
- **PP cost** (spike decided): the metadata `cost` auto-maintains a `charges` modifier
  `<cost> * @augments.<tag>` on the conditional. PF1's `handleConditionals()` adds it to
  `rollData.chargeCostBonus`, and the cost stays visible in the ActionSheet Conditionals tab. No
  augment cost is written to `chargeCostBonus` from the dialog.
- **Dialog** (spike decided): the `renderActionDialog` hook **replaces** the augment
  conditional's checkbox with a number input (0…maxUses) **named `conditionals.<id>`**. Do not
  give it class `conditional`: PF1's `_onToggleConditional` would set `enabled = checked`, which is
  false for a number input. PF1 enables conditionals from the **form data** at submit
  (`_onResolveAttack` → `shared.config.conditionals` → `applyConfig()`), not from
  `app.conditionals`. The count therefore has to be in the form, and `applyConfig`'s truthy check
  treats any count > 0 as enabled. **Fragility (Task 11 inherits it):** this stores a number in
  `config.conditionals[id]` where PF1 expects a boolean. It works only because PF1 does a truthy
  check (`action-use.mjs:542-547`). Re-check it on PF1 updates and cover it with Quench. The
  input's `change` listener also writes `app.rollData.augments[tag] = count` (the dialog's
  `rollData` *is* `shared.rollData`, `action-dialog.mjs:165`) and sets
  `app.conditionals[id].enabled = count > 0`, which keeps PF1's attack-bonus preview right. Every
  form change re-renders part `main` and destroys the input, so re-inject it on each render from
  `app.rollData.augments`. `@augments.<tag>` defaults to 0 for every augment (seeded at
  `pf1.action.init`), so formulas never fail when an augment is unused. Fast-forward (no dialog)
  uses conditional defaults with every count at 0.
- **Duration/range/targets**: action formulas reference `@augments.<tag>` directly. The 0.x
  `durationMultiplier` effect is dropped (3 powers; rewrite their duration formulas). `damageMult`
  dropped (unused). `special` (2) becomes notes.
- **Notes**: augment effect/footer notes are added at the post-dialog `pf1.action.configure`
  (PF1 v12 delays effect note enrichment to chat message creation, #4298), only for augments with
  count > 0. See Action use for the double-fire guard.
- **Focus**: `requiresFocus` checked at the post-dialog `pf1.action.configure`; focus expended
  at `pf1.action.finished` (successful uses only).
- **Roll data**: `@augments.<tag>` (count). `@augment.totalCost` kept (sum of augment PP); other
  `@augment.*` (10 uses) rewritten in content during conversion.
- **Editing**: PF1's ActionSheet Conditionals tab edits the mechanics. A `renderActionSheet` hook
  adds an "Augment" panel per conditional (cost, max uses, focus, notes) and a "New Augment" button
  that creates a conditional pre-marked as an augment. 0.x's separate AugmentEditor app likely goes
  away; keep a small AppV2 dialog only if notes editing needs more room.
- **Repeatable augments**: PF1 conditionals are on/off, so the *count* lives in roll data, not on
  the conditional. The dialog counter (0…`maxUses`, unlimited if unset) sets `@augments.<tag>` and
  enables the conditional once when count > 0. Modifier formulas multiply by the count, so PF1's
  single evaluation yields the scaled result. Example (Energy Ray, +1d6 per PP): damage
  `(@augments.damage)d6`, charges `1 * @augments.damage` → 3 augments = +3d6, +3 PP. Damage
  formulas are rolled later with the same roll data, so the count carries through. `maxUses: 1`
  augments are a counter capped at 1. Notes already use `[[@augments.<tag>]]`.
  Trade-off: hand-authored augments must include `@augments.<tag>` in formulas; the augment panel
  shows a "per use" hint and pre-fills the cost modifier.
- **Conversion**: each 0.x augment → conditional + metadata entry. `_id` preserved where valid.
  Per-use effects become count-scaled formulas:

  | 0.x effect | count | new modifier formula |
  |---|---|---|
  | damage `1dN` (N=4,6,8,10) | 30 | `(@augments.<tag>)dN` |
  | damage `2d6` | 2 | `(2 * @augments.<tag>)d6` |
  | damage `10` | 1 | `10 * @augments.<tag>` |
  | dc `1`/`2`/`3` | 45 | `N * @augments.<tag>` |
  | dc `0.5` | 3 | `floor(0.5 * @augments.<tag>)` |
  | PP cost | all | charges `<cost> * @augments.<tag>` |

  Anything not matching these patterns is reported by the script for manual review.
- **Spike done** (see Spike results): counts set in the dialog reach `handleConditionals()` and
  the charge cost. Count 3 gave damage `(3)d6` and charge cost 4, with no ActionUse wrapper.

### Augments → applied buffs

Powers like *Expansion, Karak's* apply a buff whose duration and effects scale with augments.
0.x pipeline: action use cached the augment counts on the chat message; the power's notes held
`@PsionicApply[Expansion, Karak's;level=@cl;dFlags.augmentBonus=@augments.amplify;dFlags.augmentDuration=ifelse(@augments.duration, 10, 1)]`;
clicking it evaluated `level` and each `dFlags.<name>` / `bFlags.<name>` against the message's roll
data and created or activated the buff with those values; the buff's changes and duration read
`@item.level` / `@item.dFlags.augmentBonus`. 1.0 keeps this behaviour on v12 seams.

Content usage: 106 `@PsionicApply` links (86 with `level=`, 54 `dFlags.augmentBonus`,
5 `augmentDuration`, a few others); buff YAML references `dFlags.augmentBonus` 240×,
`augmentDuration` 20×, `augmentDamage` 7×; 2 `@PsionicCondition`, 1 `@PsionicBrowse`.

1.0 design (spike decided, see Spike results):

- **Persist counts on the message** at `pf1.action.message.configure` by writing
  `shared.messageData.flags["pf1-psionics"].augments` before the message is created. Verified: the
  message is created with the flag and needs no extra update.
- **`pf1.message.rollData` hook** (fired by `ChatMessagePF#getRollData`) copies the cached counts
  into `rollData.augments`. Every PF1 consumer of message roll data (native `@Apply` `level=`,
  `@Condition`, chat card inline rolls) then sees `@augments.<tag>` with no custom enricher.
  Verified: `level=@augments.amp` from the card gave level 3.
- **Apply links use PF1's native `@Apply`.** Conversion rewrites `@PsionicApply[<name>;opts]` to
  `@Apply[<name>;opts]` and keeps the option text **unchanged**, camelCase included, e.g.
  `@Apply[Expansion, Karak's;level=@cl;dFlags.augmentBonus=@augments.amplify]`. No custom apply
  enricher.
- **Buff flags via a `pf1.enricher.apply(itemData, context)` hook.** PF1's `setElementOptions`
  lowercases every option key, so the hook sees `context.dataset["dflags.augmentbonus"]`. For each
  `dflags.<name>` / `bflags.<name>` key, the hook:
  1. Resolves `<name>` case-insensitively against the source buff's declared
     `system.flags.dictionary` keys (for `dflags`) and its boolean flags (for `bflags`), and uses
     the canonical camelCase key. The source buff is found by `context.dataset.uuid`.
  2. Unknown keys are written as given (lowercase), with a `console.warn` naming the link and key.
  3. Evaluates the value with `RollPF.safeRollSync(value, context.rollData)`. That roll data is the
     message's (it includes `@augments`), or the target's when `vars=target`.
  4. Writes the result into `itemData.system.flags.dictionary[key]`, or adds the key to
     `system.flags.boolean` (a Set in v12) when the value is truthy.
  For an existing buff, `itemData` is PF1's `activationData` (`{system: {active, level}}`); write
  the flags into its `system.flags` the same way. Content formulas and hand-written camelCase links
  keep working.
- **Timing dependency (new buffs).** PF1 fires the hook *after* calling `Item.implementation.create()`
  (`text-enrichers.mjs:1029-1033`). The mutation still lands only because Foundry's create path
  awaits (`#configureCreate`) before it cleans or clones the data. That is Foundry-internal
  ordering, not a contract (verified on 14.371 / PF1 12.0). Existing buffs are updated with the
  mutated `activationData` after the hook, so that path is safe. If the timing breaks, fall back to
  a ported `@PsionicApply` (same syntax, v12 APIs). It would be a justified custom enricher.
- **Buff data** keeps reading `@item.level` and `@item.dFlags.*` with **unchanged camelCase**
  names. Dictionary flags still exist in v12 roll data (`base-item-model.mjs` roll data `dFlags`).
  Conversion **declares every dictionary flag a buff's formulas reference** (`@item.dFlags.X`) on
  that buff with default `0`. This gives the hook canonical keys to resolve against, and buffs
  applied without augments evaluate cleanly instead of erroring on a missing flag.
- **Quench test (Task 13)** must cover all three paths:
  1. New buff: *Expansion, Karak's* augmented twice and applied to an actor without the buff. The
     created buff has the expected `level`, camelCase `dFlags.augmentBonus`, duration and size
     change. This guards the timing dependency.
  2. Existing buff: the same buff deactivated, then applied again with a different count. Flags and
     level are updated.
  3. Default actor resolution: a link **without** `as=speaker`, resolving through controlled tokens
     or the user's assigned character. The spike only exercised `as=speaker`.

### Manifester item — `pf1-psionics.manifester`

- `ManifesterModel` — field set modelled on PF1 `SpellcastingModel`, trimmed to psionics:
  `identifier` (slug, unique per actor), `class` (class tag or `_hd`), `classOffset` formula,
  `ability`, `progression` (`high`/`med`/`low`, keys match the PP tables), `cl.formula`,
  `concentration.formula`, `dc.formula` (default `10 + @sl + @ablMod`), `powerPoints`
  {auto (use PP table + ability bonus), formula (bonus)}, `talents`/cantrips toggle as 0.x had.
  Derived (non-persisted): `cl.total`, `concentration.total`, `powerPoints.max`, ranges.
  Builder decides whether to extend `BaseItemModel` (gets `changes`, description, tags) or plain
  `TypeDataModel`; prefer `BaseItemModel` if it allows per-manifester bonuses via item changes like
  PF1 profiles do.
- Methods: `rollCasterLevel(options)`, `rollConcentration(options)` built on `pf1.dice.d20Roll`,
  firing `pf1.roll.cl(.configure)` / `pf1.roll.concentration(.configure)` with the manifester
  identifier, collecting notes from PF1's generic spell concentration/CL note targets plus psionic
  ones, and source breakdown via `actor.getSourceDetails(path)`.
- **Creation:** each psionic class in the classes pack carries a pre-configured manifester item in
  `links.supplements`, so PF1 creates it when the class is dropped on an actor. The pack manifester
  has `system.class` pre-filled with the class tag (PF1's `_createSupplements` only writes the class
  link onto feature items). No module code for auto-linking. Users can also create manifesters manually (e.g. psi-like abilities
  using `_hd`).
- AppV2 `ManifesterSheet` for configuration (replaces 0.x per-book settings checkboxes).

### Actor data

- At `pf1.actor.prepareBaseData`: build `actor.system.psionics.manifesters[identifier] =
  manifesterItem.system` (runtime only, not persisted) — same trick PF1 uses for `system.spells`.
  This gives change targets stable paths: `system.psionics.manifesters.<id>.cl.total` etc.
  (Builder verifies Foundry allows the runtime property on the actor model; fallback is a
  non-system property on the document.)
- Shared **PP pool**: persisted current/temporary in `flags.pf1-psionics.powerPoints`
  {current, temporary}; derived `maximum` = Σ manifester `powerPoints.max` + changes to target
  `pf1-psionics.powerPoints`. **Focus**: `flags.pf1-psionics.focus.current`, derived maximum
  (1 if any PP, plus changes). `activeEnergy` flag kept.
- `actor.psionics` helper object (`powerPoints`, `focus`, `manifesters`) — keep the 0.x public API
  surface (`spend`, `add`, `restore`, `expend`, `gain`, …), reimplemented on the new data.
- **Rest:** `pf1.rest.configure` pushes the PP/focus restore update into PF1's operations batch
  (one atomic rest), not a separate update after the fact.

### Psionics–Magic Transparency (`transparency.mjs`)

`psionicChangeTargets(target, actor)` (pure) is called from the `getChangeTargets` libWrapper in
`psionics-actor.mjs` (the `pf1.change.targets` hook cannot add apply paths, see libWrapper usage):

- `cl` → also every manifester `cl.total`; `concentration` → every manifester `concentration.total`.
- New per-manifester targets `cl.manifester.<id>`, `concentration.manifester.<id>` (mirroring
  PF1 `.profile.<id>`), registered in buff target config with labels.
- Psionic targets `pf1-psionics.manifesterLevel`, `.concentration`, `.psionicDC` also feed PF1
  spellcasting profiles (`system.spells.<id>.*`, `system.magic.school.all.dc`) — bidirectional.
- Discipline targets `pf1-psionics.discipline.<d>.{dc,cl}` map to `system.magic.school.<school>.*`
  via the discipline→school map (psychoportation has none).
- Power DC = manifester `dc.formula` + action save DC + `magic.school.all.dc` +
  `magic.school[school].dc` + conditional `dcBonus`. Power CL likewise reads school CL. So PF1-native
  DC/school items need no changes.
- **Resistance:** no separate PR stat. Power resistance *is* `system.attributes.sr` (PF1 target
  `spellResist`), labelled "Spell / Power Resistance" in psionic UI. Our packs use `spellResist`;
  the handler keeps `pf1-psionics.psionicResistance` as an alias to the SR path for items already in
  worlds.

### Action use (augments, PP, focus)

- `pf1.action.init`: for powers, seed `rollData.augments` (all tags = 0), record the base
  `rollData.chargeCostBonus` for the PP offset, and **mark the use** (e.g.
  `actionUse.shared["pf1-psionics"] = { initialized: true }`).
- Action dialog (`renderActionDialog`): augment counters (the `conditionals.<id>` number inputs
  described under Augments) and a PP offset input. The offset input sets
  `rollData.chargeCostBonus = base + offset` and never adds with `+=` on change. Verified: the value
  survives `applyConfig()`, and `handleConditionals()` adds the augment `charges` modifiers on top.
  PF1's native CL/SL offset and concentration / CL check options are enabled for powers by the
  `ActionDialog#_prepareContext` wrapper (libWrapper usage, item 10); the offsets set
  `rollData.cl|sl` (`setLevelOffset`), the flags add the chat card buttons, which roll through the
  linked manifester (`PowerModel#getProfile()`), and the chat context menu gets the same two entries
  for power cards (`getChatMessageContextOptions` hook).
- Augment mechanics apply through PF1's own `handleConditionals()`; the spike confirmed no
  ActionUse wrapper is needed for them. (The one ActionUse wrapper, libWrapper usage item 11,
  only words the "not enough power points" refusal.)
- **`pf1.action.configure` fires twice** (spike finding):
  1. Via `Hooks.callAll` from the `ActionUse` constructor (`_configure()`, experimental). This is
     before `pf1.action.init`, the dialog, roll data and charge cost.
  2. Via vetoable `Hooks.call` late in `process()`, after `handleConditionals()` and
     `prepareChargeCost()`.
  Mitigation: act only when the use carries the init mark, i.e. the post-dialog call. Ignore the
  early call. On the post-dialog call: reject if PP cost > manifester level (rule) or focus is
  required but unavailable; add augment notes.
- Focus is **expended at `pf1.action.finished`** (fires only after a successful use), once per use
  and only when a used augment requires it. A later `pf1.action.configure` listener or a script call
  (`shared.reject`) can still cancel the use after the check, so
  expending at configure would lose focus without spending PP (controller ruling, Task 11).
- Cache applied augment counts on the chat message at `pf1.action.message.configure` (see
  Augments → applied buffs).
- PP spending happens through PF1's normal charge flow → `PowerModel.addCharges`.

### Sheets / UI

- **PowerSheet**: AppV2, subclass PF1's `SpellSheetPF` (or `abstract.ActionItemSheetPF` if spell
  context gets in the way); override/add `PARTS` for details/description; reuse PF1 header,
  sidebar, actions, links, advanced parts. Registered with
  `foundry.applications.apps.DocumentSheetConfig`.
- **ManifesterSheet**: AppV2 item sheet for manifester config.
- **Actor Psionics tab**: at init add `psionics` PART to `CharacterSheetPF` and `NPCSheetPF`;
  add a `manifesters` TABS group; extend `_getTabsConfig` (primary: insert `psionics` after
  `spells` when the actor has a manifester **or** a power **or** PP max > 0 **or** focus max > 0 — so Wild Talent,
  racial PP and psionic-feat-only characters see their PP/focus *(builder call)*; `manifesters`: one
  tab per manifester) and
  `_preparePartContext("psionics")`. Templates use PF1's `data-action` handlers (`useItem`,
  `editItem`, `toggleItemSummary`, `toggleFilter`, `browse`, …), `draggable`, and PF1's item search
  so nearly no listener code is needed. Header shows PP pool, focus, active energy, SR/PR.
  Powers whose `system.manifester` matches no manifester identifier (deleted/renamed manifester,
  dropped on an actor without one) are listed in an "Unlinked Powers" section, usable and
  editable. Manifester identifiers are never blank (slug of the name in `_preCreate`/`_preUpdate`)
  and renaming one relinks its powers. A drop links to the viewed manifester sub-tab if it still
  exists, else the initial (highest level) manifester, else `""`.
  Prefer a supported override over libWrapper; if PF1's static methods can only be extended by
  wrapping, use the smallest possible `WRAPPER` and list it below.
- **Combat tab**: add `pf1.config.sheetSections.combat` entry for powers with `showInCombat`.
- **Class sheet**: no injection needed if manifesting config moves entirely to the supplement
  manifester item (classes carry their manifester as a supplement). Drop `system.manifesting`.
- **AugmentEditor**: AppV2 (`HandlebarsApplicationMixin(ApplicationV2)`).
- **Character settings**: nothing (manifester config lives on manifester items).

### Skills

- Ship a `skills` compendium with `skill` items: Knowledge (Psionics) as `grouping: knowledge,
  identifier: psionics` (id `knowledge.psionics`) and Autohypnosis (`autohypnosis`), with journal
  references to the rules pack. Offer the pack through PF1's skill presets: add
  `pf1.config.skillPresets.psionicsCore` (`pf1.skills-core` + our pack) and `psionicsBackground`
  (core + background + our pack, `background`/`sets` on) at init; no consolidated variant. The GM
  picks one in Skill Preset Configuration or the campaign setup wizard (PF1's "Custom" preset also
  lists the pack). The module never writes `pf1.skills`; a one-time GM notice points at the menu.
- All pack data referencing `kps`/`ahp` (class skills, change targets, notes, formulas) is rewritten
  to the new ids. Old 3-letter PF1 skill ids in our packs are rewritten using PF1's
  `OLD_SKILL_DATA` map.

### Compendium content (`packs-source/`)

All packs rewritten into v12 shape by a **one-shot conversion script** (`tools/convert-v12.mjs`),
reviewed via git diff, then the script is deleted (or kept under `tools/` until 1.0 ships):

- Powers (593): actions list → record (with `sort`); augments → action conditionals + metadata in
  `action.flags["pf1-psionics"].augments` (see Augments); `measureTemplate` → `areaTemplate` (`rect`→`rectangle`, `ray`→`line`);
  conditionals → object; `uses.autoDeductChargesCost` → v12 field; `sr` → `pr`; drop
  `filePathFields`/`htmlFields`/stray `system.augments`/`known`/`prepared`; `display.olefactory`
  fix if present.
- Classes (12) + class features: `system.manifesting` removed; a manifester item added per
  manifesting class (new folder in classes pack) and linked via `links.supplements`;
  `classAssociations` → `supplements`; class skills → id arrays with new ids.
- Feats/races/buffs: `changes`/`contextNotes`/`scriptCalls`/`actions` → records; change `flags` →
  arrays; `flags.boolean` → sets; class skills → arrays; old skill ids renamed;
  `pf1-psionics.psionicResistance` → `spellResist`; drop `featType` junk.
- Buffs: declare every dictionary flag the buff's formulas reference (`@item.dFlags.X`) in
  `system.flags.dictionary` with default `0`, keeping the camelCase name. Formulas are unchanged.
- Apply links: `@PsionicApply[...]` → native `@Apply[...]` with the option text unchanged, camelCase
  `dFlags.*` / `bFlags.*` included (see Augments → applied buffs).
- All output uses v12 shapes (id-keyed objects, not arrays). The spike showed that array-shaped
  documents are flagged "pending fragile migrations", and PF1 then blocks every `update()` on them.
  The same applies to Quench fixtures.
- Macros: rewrite for 1.0 API; drop `clean-up-psionic-data`; V1 `Dialog` → `DialogV2`.
- New `skills` pack.
- Validation: after compile, every item loads in Foundry with **no `system._pending`** and no
  validation errors (Quench or console script).

Scrapers (`tools/scrapers/*`) and `tools/packs.mjs` updated to emit/clean v12 shapes so future
imports stay consistent.

### Compendium browser & enrichers

- `PsionicPowerBrowser` registered in `CompendiumBrowser.BROWSERS` during **init**; PF1 builds the
  sidebar button. Filters get `static id`s; use `static booleanOperator`; class map from
  `pf1.utils.packs.classes`/`generateClassCache()`. Delete `compendium-directory.mjs`.
- Enrichers: `@PsionicApply` → native `@Apply` plus the `pf1.enricher.apply` flag hook, decided by
  the spike (see Augments → applied buffs). A ported enricher is only the fallback if the new-buff
  timing breaks. `@PsionicCondition` → native `@Condition` if message roll data (via `pf1.message.rollData`)
  covers it, else port. `@PsionicBrowse` → native `@Browse` with the registered psionic browser
  category if supported, else port using `browser.render({force, focus, filters})`.

### libWrapper usage

Every wrapper has a written justification (why no hook, data model method, `PARTS`/`TABS` entry,
supplement or subclass override can do the job), recorded here and in a comment at the
registration site. All are `WRAPPER` type except item 11 (`MIXED`, see there). Final list (eleven registrations, matches
`grep -rn "libWrapper.register" scripts` plus the `wrapSheetMethod` helper):

1. `pf1.models.actor.abstract.BaseActorModel.prototype.getChangeTargets`
   (`scripts/actor/psionics-actor.mjs`). PF1 builds `actor.changeOverrides` only from
   `system.getChangeTargets()` and `Change.applyChange` skips paths without an override, so the
   `pf1.change.targets` hook cannot add apply paths. Module (`pf1-psionics.*`) and transparency
   (`cl`/`concentration` onto manifesters) paths can only be returned from this method.
2. `pf1.models.actor.abstract.BaseActorModel.getChangeTargetOptions` (static, same file). The only
   collection point for dynamic selector entries; no hook exists. For `type: "buffs"` it adds the
   change targets `cl.manifester.<id>` / `concentration.manifester.<id>`; for `type: "contextNotes"`
   the note targets the manifester rolls read, `pf1-psionics.cl.<id>` / `pf1-psionics.concentration.<id>`.
3. `pf1.models.components.Action.prototype.getDC` (`scripts/models/power-model.mjs`). PF1's
   `Action#getDC` has a spell branch (profile DC formula + school bonus) and a generic branch that
   is only `save.dc + dcBonus`; powers hit the generic one. No hook or model method is consulted.
   The wrapper returns PF1's result for non-powers and, for powers, `PowerModel#getDC` (manifester
   `dc.formula` + action offset + `dcBonus` + `magic.school.all.dc` + equivalent-school `dc`).
4. to 9. `pf1.applications.actor.abstract.BaseCharacterSheetPF.prototype.{_getTabsConfig,
   _configureRenderParts, _preparePartContext, _alterDropItemData, _getExistingEquivalentItem,
   _applySectionFilter}` (`scripts/sheets/actor-psionics-tab.mjs`). PF1 v12 AppV2 actor sheets
   expose no hook for adding tabs, parts or drop targets: primary tabs and the `manifesters` group
   come only from `_getTabsConfig`, the `psionics` part from
   `_configureRenderParts`/`_preparePartContext`, linking a dropped power to the viewed manifester
   from `_alterDropItemData` (plus `_getExistingEquivalentItem` so the replace prompt is per
   manifester), and `showInCombat` filtering of the module's `combat.power` section from
   `_applySectionFilter`. Assigning methods onto PF1's sheet prototypes would conflict silently with
   other modules wrapping them; libWrapper chains safely. All act only on sheets with the
   `psionics` PART (character, NPC; not `NPCLiteSheetPF`), except `_applySectionFilter`, which
   only touches the module's own section. Data additions, not wrappers:
   `CharacterSheetPF.PARTS.psionics`, `NPCSheetPF.PARTS.psionics`,
   `BaseCharacterSheetPF.TABS.manifesters`, two roll actions and `createPower` in both classes' `DEFAULT_OPTIONS`.

10. `pf1.applications.ActionDialog.prototype._prepareContext` (`scripts/action/action-dialog.mjs`).
   PF1's use dialog shows its CL offset, SL offset, concentration and caster level check options
   only when `context.isSpell` (`item.type === "spell"`). No hook runs between building the
   context and rendering; `renderActionDialog` could only re-create PF1's markup by hand. The
   wrapper sets `isSpell` for powers only, so PF1's own template, form handling and
   `shared.config` flags serve powers. (PF1 v12.0's change handler never applies the
   `config.clOffset`/`config.slOffset` inputs, spells included, so the module's `renderActionDialog`
   hook applies them to the use's roll data via `setLevelOffset`; the concentration / CL check
   flags become chat card buttons at `pf1.action.message.configure`, and `PowerModel#getProfile()`
   returns the linked manifester item so PF1's button handlers roll through it.)

11. `pf1.components.ActionUse.prototype.checkAttackRequirements` (`scripts/action/action-use.mjs`),
   `MIXED`. PF1 refuses a use costing more charges than the item has inside this method, with a
   generic "insufficient charges" warning and no hook before it (`pf1.action.configure` runs
   after). For powers the charges are the actor's power points, so the wrapper runs
   `checkPowerPoints` first and, when the actor cannot pay, warns with a power point message and
   returns PF1's `INSUFFICIENT_CHARGES` code without calling PF1's check (which would warn a second
   time). Every other item, and an affordable power, goes through PF1's check unchanged.

Not needed: `ActionUse.handleConditionals` (spike). `lib-wrapper` stays in `module.json`
`relationships.requires`.

### Testing & verification

- Delete 0.x migration tests and v11-shaped unit tests.
- **Vitest**: keep only pure logic (PP tables, augment total math, transparency target mapping,
  YAML conversion transforms). No mocking of PF1 models.
- **Quench** (in-Foundry integration, the main suite): power item creation/roll data/DC/CL; manifester
  derivation; PP pool spend/restore/rest; augments end-to-end through an action use; transparency
  (PF1 `concentration` buff hits manifesters, `spellResist` reflected); pack load check (no
  `_pending`, no validation errors).
- **Quench is installed** in the dev Foundry instance (user decision) as the first plan step; it is
  not currently installed. If no Quench release works on Foundry v14, fall back to an in-Foundry
  test script run from console/macro with the same checks.
- lib-wrapper is required (see libWrapper usage) and installed in the dev instance.
- Each phase is verified live in Foundry (dev world `patfhinderdev`, Foundry 14.371 / PF1 12.0;
  Playwright MCP when available) before being marked done.
- CI: lint + vitest on Node 20 (unchanged).

### Metadata & docs

- `module.json`: version 1.0.0; PF1 `minimum: "12.0"`, `verified: "12.0"`; core `minimum: "14.370"`,
  `verified: "14"`; new item type `manifester` in `documentTypes`; new `skills` pack.
- Language: stay JavaScript (`.mjs`) with JSDoc types checked by `tsc --noEmit` (`checkJs`), using
  `fvtt-types@14.370.0-beta.20261211044445`; `npm run typecheck` in CI. No TypeScript build step
  (user decision: PF1 ships no types, build step slows the edit/F5 loop; revisit after 1.0).
- `types/pf1-globals.d.ts` updated with loose declarations for the PF1 v12 classes we extend.
- Rewrite `CLAUDE.md` architecture section, `README.md`, `docs/psionics-api-reference.md`,
  `docs/Psionics-Magic-Transparency.md`; delete obsolete docs (migration system, apply-changes
  walkthrough for v11, etc.). Fix PF1 source path references (point to extracted v12 source or a
  fresh checkout).
- Release: 1.0 merges to `main`; simplify `release-flow`/compendium-upload workflows for a single
  line.

## Spike results

Run 2026-12-19 on Foundry 14.371 / PF1 12.0, world `patfhinderdev`. Throwaway `scripts/spike.mjs`
hooks, driven by headless Playwright as GM through PF1's real code paths: `item.use()`, the real
`ActionDialog` with typed input, a real click on its Use button, real clicks on enriched `@Apply`
links in chat. Fixture: a feat with 20 uses. Its action costs 1 charge, deals `1d4` fire, and has
two conditionals: "Amp" (damage `(@augments.amp)d6`, charges `1 * @augments.amp`) and "Other"
(dc `1`). `pf1.action.init` seeds `rollData.augments = { amp: 0 }`.

**1. Dialog counts reach `handleConditionals()` / `prepareChargeCost()`: yes.** Count 3:
chat card damage rolls `1d4` plus `(3)d6` (fire), `rollData.chargeCost` 4 (base 1 + 3), and
`shared.totalChargeCost` 4. Item charges went 20 → 16. `rollData.conditionals.amp` =
`{ampdmg01: <rolled>, ampchg01: 3}`, and `conditionalPartsCommon.charges` =
`["(1 * @augments.amp)[Amp]"]`. **Catch:** setting `app.conditionals[id].enabled` alone does not
enable the conditional. At submit, PF1 reads the **form**: `_onResolveAttack` merges
`FormDataExtended` into `shared.config`, and `applyConfig()` builds `shared.conditionals` from
`config.conditionals`. The brief's approach only worked because our input's `change` event bubbled
to PF1's `_onChangeForm`, which re-rendered `main` and rebuilt the checkbox from `app.conditionals`.
With `stopPropagation()` (no re-render), the checkbox stayed unchecked. The conditional was then
skipped: chargeCost 1, damage `1d4` only.
**Chosen route:** in `renderActionDialog`, replace the augment's checkbox with a number input
named `conditionals.<id>`, without class `conditional` (otherwise PF1's `_onToggleConditional`
sets `enabled = checked`, which is false for a number input). Form data then carries the count
(`"conditionals.<id>": 3`), and `applyConfig`'s `if (enabled)` treats any count > 0 as on. Verified
end to end: `(3)d6`, chargeCost 4. The input's `change` listener also writes
`app.rollData.augments[tag]` and `app.conditionals[id].enabled = count > 0`, which keeps PF1's
attack-bonus preview right. Fast-forward (no dialog) uses conditional defaults with every
augment at 0. **No `handleConditionals` wrapper needed.**

**2. Partial re-renders: the injected node does not survive. Re-inject on each render.** Every
form change (including our input's change, and toggling "Other") re-renders part `main`
(`options.parts = ["main"]`). That replaces the injected node, and `renderActionDialog` fires again
for each partial render. Rebuilding the counter from `app.rollData.augments[tag]` whenever it is
missing kept the value (3) across both re-renders. Pressing Enter in the counter fires `change`
but does not submit the dialog. PF1's own inputs behave the same way.

**3. PP cost: use the conditional's `charges` modifier `<cost> * @augments.<tag>`.** Both
mechanisms produced chargeCost 4 and 20 → 16 charges. Setting `rollData.chargeCostBonus` from the
dialog also works: it is initialised at `getRollData()`, untouched by `applyConfig()`, and
`handleConditionals()` adds to it with `+=`. But it is invisible in PF1's UI and the dialog has to
track a base value to stay idempotent. The `charges` modifier shows in the ActionSheet Conditionals
tab and needs no bookkeeping. Keep `chargeCostBonus` for the non-augment PP offset input: set it
to the init-time base plus the offset, never `+=` on change.

**4. `@Apply` + `pf1.enricher.apply`: native `@Apply` + hook works.**
(a) Keys are lowercased: `setElementOptions` does `key.toLowerCase()`. The link carries
`data-dflags.augmentbonus="2"`, and `context.dataset` keys were
`handler, level, dflags.augmentbonus, as, tooltipClass, name, uuid, tooltip`. (b) New buff:
mutating `itemData` in the hook **did** reach the created buff (`flags.dictionary.augmentBonus`
2, AC change evaluated to 2). The hook runs synchronously right after
`Item.implementation.create()` returns its promise. Foundry's create path awaits
`#configureCreate` before it cleans or clones the data, so the hook mutates the data first. This
relies on Foundry's internal ordering, not on a guarantee. Existing buff (deactivated, then a
second link `level=5;dFlags.augmentBonus=4`): `activationData` mutation applied, giving level 5
and augmentBonus 4. **Decision (controller ruling, applied in Augments → applied
buffs):** native `@Apply` plus a hook that evaluates each `dflags.<name>` / `bflags.<name>` dataset
entry against `context.rollData`. The hook resolves `<name>` case-insensitively against the source
buff's declared flags and writes the canonical camelCase key. Unknown keys are written as given,
with a `console.warn`. Content formulas and link keys stay camelCase. Conversion declares each
referenced dictionary flag on the buff with default 0. The Task 13 Quench test covers the new-buff path (timing), the
existing-buff path, and default actor resolution. If the timing breaks, fall back to a ported
`@PsionicApply` (same syntax, v12 APIs).

**5. `pf1.message.rollData` exposes `@augments` to `@Apply` `level=`: yes.** The counts were
written at `pf1.action.message.configure` into `shared.messageData.flags["pf1-psionics"].augments`.
The created message carried `{amp: 3}` with no extra update. `message.getRollData().augments` =
`{amp: 3}`. Clicking `@Apply[…;level=@augments.amp;as=speaker]` in the action card created the
buff at level 3, and the hook's `context.rollData.augments` was `{amp: 3}`. A plain message flagged
by hand with `{amp: 7}` gave level 7. (`as=speaker` was used because the headless GM has no
controlled token or assigned character.)

**6. Skipping PF1's checkbox for augment conditionals: no data-driven way.** `Conditional` has
only `_id, name, default, modifiers`. `ActionDialog._prepareFlags` pushes a checkbox for every
entry in `app.conditionals`, which `_initialize` fills from all of `action.conditionals`. The
hook must replace the DOM element (route above). Deleting entries from `app.conditionals` in
`preRenderActionDialog` was rejected: it would also drop them from the attack-bonus preview.

**Also found:**

- `pf1.action.configure` fires **twice**. First via `Hooks.callAll` from the `ActionUse`
  constructor (`_configure()`, marked experimental). That is before `pf1.action.init` and before
  roll data or charge cost exist. Second via vetoable `Hooks.call` late in `process()`, after
  conditionals and charge cost. Focus expenditure and the PP-cost check must act only on the late
  call: e.g. mark the use at `pf1.action.init` and ignore configure calls without the mark.
- Test fixtures must use v12 data shapes: `system.actions` and `changes` as id-keyed objects, not
  arrays. Array-shaped data is flagged "pending fragile migrations", and PF1 then blocks every
  `update()` on that document with a console error. The same applies to the conversion output.

**libWrapper:** none added. The `handleConditionals` fallback is not needed.
**Folded into the design sections above:** the augment counter is a number input named
`conditionals.<id>` that replaces the checkbox; PP cost is the `charges` modifier; buff flags come
from native `@Apply` + hook with case-insensitive resolution to declared camelCase flags; and
`pf1.action.configure` is guarded against firing twice.

## Decisions log

User decisions: manifester approach B; transparency via change-target hook and SR = PR; no 0.x
world migration; augments rebuilt on PF1 conditionals with count in `@augments.<tag>`; augment
counts must carry into buffs applied from the chat card (e.g. Karak's Expansion); libWrapper
allowed without cap when justified; install Quench; 1.0 replaces `main`, no 0.x maintenance.

Builder calls made while writing (check these): no cleanup tool, tolerate stray 0.x data; Psionics
tab shown when manifester or PP or focus exists; manifesters created via class supplements with
`class` tag pre-filled; power resistance stored as SR, old `pf1-psionics.psionicResistance` target
aliased to SR; Vitest limited to pure logic, Quench as main suite; `durationMultiplier`/`damageMult`
augment effects dropped.

Post-1.0-rework (2026-12-20, user): skills pack offered through PF1 skill presets instead of the
module editing `pf1.skills` itself.

## Left to the builder

- Exact file layout (above is a suggestion).
- `ManifesterModel` base class (`BaseItemModel` vs `TypeDataModel`).
- Augment editing UI details (the PP-cost mechanism was decided by the spike: `charges` modifier).
- Whether the conversion script stays in `tools/` after 1.0.
- Template/CSS details, as long as they reuse PF1 partials/actions where possible.
- Order of phases in the plan, provided the module loads at each committed step.
