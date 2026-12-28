# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project overview

FoundryVTT module that adds Dreamscarred Press' Psionics to the Pathfinder 1e system: manifester items, a shared power point pool and psionic focus, powers as an item type, augments, transparency with PF1 magic, a psionic powers browser, a skills pack and compendium content.

**Module ID**: `pf1-psionics`
**Version**: `1.0.0` (`module.json` is authoritative; `package.json` version is npm-only)
**Compatibility**: Foundry 14.370+ (verified 14), PF1 system 12.0+ (verified 12.0)
**Required dependency**: `lib-wrapper`

1.0 is a rewrite for PF1 v12. There is no migration from 0.x, no migration system and no 0.x data tolerance (no `migrateData` shims, no 0.x aliases).

## Prerequisites

Understand FoundryVTT (data models, AppV2 applications, hooks) and the PF1 v12 source before touching models or sheets. PF1 ships a source map, so extract the source locally:

```bash
node tools/extract-pf1-source.mjs [outDir]   # default /tmp/pf1src; reads ../../systems/pf1/pf1.mjs.map
```

(`PF1_SOURCE_MAP` overrides the map path.) Key reading: `module/models/item/*`, `module/models/actor/*`, `module/components/action.mjs`, `module/documents/actor/actor.mjs`.

**Range, duration, target, saves and damage live in Action objects** (`system.actions`, an id-keyed record), not on the item model. In v12, `actions` and `changes` are id-keyed objects, not arrays; array-shaped data triggers "pending fragile migrations" and PF1 blocks `update()` on that document.

## Commands

```bash
npm run lint             # ESLint 9 flat config
npm run typecheck        # tsc over JSDoc-typed .mjs (fvtt-types)
npm test                 # Vitest: pure logic only
npm run i18n:audit       # used PF1.* / PF1-Psionics.* keys exist; no unused module keys (--prune removes them)
npm run test:quench      # Quench batches in the live Foundry via headless Chrome (see Testing)
npm run packs:compile    # packs-source YAML -> packs/ LevelDB   (stop Foundry first)
npm run packs:extract    # LevelDB -> YAML                        (stop Foundry first)
npm run scrape:powers    # scrapers (feats, classes, races too); see tools/README.md
```

Do not run `presubmit`-style heavy checks unless needed; prefer the targeted commands above.

## Architecture (`scripts/`)

Entry point `psionics.mjs`: one `init` hook wires everything. The `pf1.register.ScriptCalls` hook adds the power type to script call categories.

- `const.mjs`, `config.mjs`: module id, `pf1.config` additions (buff targets, categories, disciplines, sheet sections, `pf1.config.psionics`).
- `models/`: `power-model.mjs` (`PowerModel` on PF1's `ActionItemModel`: discipline, level, learnedAt, descriptors, DC, charges = PP cost; also the `Action#getDC` wrapper and chat-message hook), `manifester-model.mjs` (`ManifesterModel` on `BaseItemModel`: CL, concentration, PP progression, rolls, hooks `pf1.roll.cl|concentration(.configure)`), `power-points.mjs` (pure PP tables/maths). Classes are built inside `init` because PF1 classes exist only after PF1's init.
- `actor/`: `psionics-actor.mjs` (`actor.psionics`, derived `system.psionics`, rest recharge, change-target wrappers), `power-points.mjs`, `focus.mjs` (helpers over actor flags), `transparency.mjs` (pure mapping of change targets onto manifesters/schools/SR).
- `action/`: `action-use.mjs` (PP cost and focus at `pf1.action.*` hooks, augment counts into `@augments.<tag>`), `augments.mjs` (augment metadata read from conditionals), `action-dialog.mjs` (counter UI), `action-sheet.mjs` (augment editor on the Conditionals tab).
- `sheets/`: `actor-psionics-tab.mjs` (Psionics tab and per-manifester sub-tabs), `manifester-sheet.mjs`, `power-sheet.mjs` (AppV2 item sheets), `class-manifesting.mjs` (read-only Manifesting section on PF1's class sheet, from the class's linked manifester items).
- `browser/`: psionic powers compendium browser and filters.
- `class-names.mjs`: names for non-class tags (disciplines, archetypes) in `learnedAt.class`, added to PF1's class cache (`pf1.utils.packs.classes`) at `ready`.
- `enrichers.mjs`: `@Apply` augment flags hook and related enrichers. `skills.mjs`: psionic skill presets in `pf1.config.skillPresets` plus a one-time GM notice (never writes `pf1.skills`). `data/`: discipline map, PP tables.

Templates in `templates/{action,actor,class,manifester,power}`, styles in `styles/`, strings in `lang/en.json` (`PF1-Psionics.*`; all user-facing strings go through `game.i18n`).

### Key concepts

- **Item types** are namespaced: `pf1-psionics.power`, `pf1-psionics.manifester`. Manifesters are created via class supplements (`links.supplements`) when a psionic class is added.
- **Power points**: flags `flags.pf1-psionics.powerPoints.{current,temporary}`; maximum is derived each prep from manifesters and changes. Focus likewise.
- **Augments** are PF1 action conditionals plus metadata in `flags.pf1-psionics.augments.<conditionalId>`. Counts are `@augments.<tag>` in roll data and on the chat message flag `flags["pf1-psionics"].augments`; PP cost is a `charges` modifier.
- **Formulas**: evaluate with `RollPF.safeRollSync()`, never `eval()`.

### libWrapper policy

Prefer a hook, data model method, PARTS/TABS entry or supplement. Where none exists, `WRAPPER` registrations, each with a justification comment at the registration site; `MIXED` only when calling PF1's method would repeat its side effect (one case, justified at its site). Current list (eleven): `BaseActorModel#getChangeTargets`, static `BaseActorModel.getChangeTargetOptions` (`actor/psionics-actor.mjs`); `Action#getDC` (`models/power-model.mjs`); `ActionDialog#_prepareContext` (`action/action-dialog.mjs`); `ActionUse#checkAttackRequirements`, MIXED (`action/action-use.mjs`); six `BaseCharacterSheetPF` methods (`sheets/actor-psionics-tab.mjs`). Keep this list in sync.

## Testing

- **Vitest** (`test/unit/`): pure logic only (PP tables, augment maths, transparency mapping, conversion and scraper parsing). No mocks of PF1 models.
- **Quench** (`test/quench/`, registered from `test/quench/index.mjs`, batch keys `pf1-psionics.<area>`): the main suite, runs in Foundry. `npm run test:quench [-- "pattern"]` drives it headless (`tools/run-quench.mjs`, see `test/README.md`); full run takes several minutes, never run two at once. `pf1-psionics.smoke` is the end-to-end flow and asserts no module errors or deprecation warnings.
- Test fixtures must use v12 data shapes (id-keyed `actions`, `changes`).

Headless Foundry (Node server) used for Quench, world `patfhinderdev`:

```bash
# start
cd /home/cobrien/Applications/Foundry/v14/FoundryVTT-Node && setsid nohup ~/.nvm/versions/node/v24.24.0/bin/node main.js --dataPath=/home/cobrien/Applications/Foundry/v14/userdata --port=30000 --world=patfhinderdev > <log> 2>&1 < /dev/null & disown
# stop
pkill -f "^/home/cobrien/.nvm/versions/node/v24.24.0/bin/node main.js"
```

A Playwright MCP may be unavailable in a session; Quench is the live-verification path. Lint and unit tests do not prove a UI feature works; run the relevant Quench batch before reporting a task done.

## Compendium packs

Source is YAML in `packs-source/` (committed); `packs/` LevelDB is gitignored and built with `npm run packs:compile`. Packs: powers, feats, classes, races, buffs, macros, rules, skills. YAML filenames contain Foundry document ids; do not change them. Stop Foundry before `packs:compile` or `packs:extract` (LevelDB is single-process). Scrapers emit v12 data directly (shared helpers in `tools/scrapers/common.mjs`); see `tools/CLAUDE.md` and `tools/README.md`.

## Code style

Double quotes, semicolons, ES modules (`.mjs`), unused variables prefixed `_`, JSDoc types checked by `tsc`. Foundry/PF1 globals are declared in `eslint.config.mjs` and `types/pf1-globals.d.ts`.

## Workflow rules

- Branch `v1.0` is the 1.0 integration branch: feature/content branches are cut from it and merged back; `v1.0` merges to `main` when 1.0 is ready. Releases are cut by CI when `module.json` changes on `main`.
- **Never commit `.superpowers/`** (agent working files). Stage files explicitly.
- Docs: `docs/psionics-api-reference.md`, `docs/Psionics-Magic-Transparency.md`, `docs/compendium-upload-troubleshooting.md`.

## Gotchas

- The PF1 config must be extended in `init`, not `ready`.
- PF1 puts a pack in its class cache (`pf1.utils.packs.classes`) only if the pack's first indexed entry is a class, and Foundry indexes in document id order. The `classes` pack mixes classes, features and manifesters, so Aegis has the id `0000000000000000` to sort first (guarded by `pack-data.test.mjs`). Never give another document a lower id.
- Flag deletion syntax: `"flags.pf1-psionics.-=name": null`.
- `pf1.action.configure` fires twice per use; act only after the item is marked at `pf1.action.init`.
- Once the GM picks a psionic skill preset, disabling the module breaks PF1 skill loading until the GM switches preset (PF1 does not skip a missing pack). The Quench test world uses Core Skills + Psionics.
