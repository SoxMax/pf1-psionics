# tools/ - CLAUDE.md

Guidance for Claude Code when working on the scrapers, the 0.x -> 1.0 converter and the pack tools.
User-facing usage is in `tools/README.md`; the step-by-step import workflow in `tools/docs/IMPORT-GUIDE.md`.

## Prerequisites

- Read the PF1 v12 source (`node tools/extract-pf1-source.mjs`, default `/tmp/pf1src`) before changing
  what the scrapers emit: `module/config.mjs` (unit and target keys), `module/models/components/action.mjs`,
  `module/models/components/source-model.mjs`, `module/models/item/*`.
- `packs-source/` YAML is the source of truth; `packs/` LevelDB is generated (`npm run packs:compile`,
  Foundry stopped).

## Layout

```
tools/
├── scrapers/            # metzo.miraheze.org -> packs-source YAML
│   ├── common.mjs       # fetch, infobox/description parsing, sources, wiki links, YAML writer, toV12()
│   ├── powers-scraper.mjs
│   ├── feats-scraper.mjs
│   ├── classes-scraper.mjs   # classes, class features, manifester items
│   └── races-scraper.mjs     # races and racial traits
├── convert/             # 0.x -> PF1 v12 transforms (pure), used by the scrapers and run.mjs
│   ├── transforms.mjs
│   ├── skill-ids.mjs
│   └── run.mjs          # one-shot conversion of a 0.x packs-source (already done for 1.0)
├── data/
│   └── dsp-publications.json # canonical DSP titles, aliases and release dates for sources
├── docs/                # IMPORT-GUIDE.md, PF1-Duration-Units-Reference.md, AVAILABLE-ICONS.md
├── packs.mjs            # YAML <-> LevelDB (npm run packs:compile / packs:extract)
├── extract-pf1-source.mjs, i18n-audit.mjs, run-quench.mjs
└── macros/              # helper macros for inspecting data in Foundry
```

There are no URL list files in `data/`: scrapers take a page URL, a `--list <file>` you provide, or walk
the wiki category.

## Output shape (PF1 v12)

The page parsers build 0.x shaped items, then every document goes through `tools/convert/transforms.mjs`
(`toV12()` / `toV12Class()` in `scrapers/common.mjs`). Scraped content is therefore v12 data: id-keyed
`actions`/`changes`/`contextNotes`, `links.supplements`, skill-id arrays, manifester items,
`_stats.coreVersion` 14.371 (`CORE_VERSION` in transforms.mjs). The exported parsers (`parsePowerData`,
`parseFeatData`, `parseRaceData`, `buildClassFromHtml`, `parseRange`, `parseDuration`,
`extractProficiencies`, `parseManifesting`, `parseSourceInfo`, `rewriteWikiLinks`) take HTML or text, so
they are tested without network in `test/unit/scrapers.test.mjs` against `test/fixtures/scrapers/`.
Conversion warnings are printed with a warning sign; review them.

`test/unit/pack-data.test.mjs` checks all of `packs-source/` against the PF1 v12 key lists below. Run
`npm test` after scraping.

## Data rules (what PF1 v12 accepts)

Keys are from PF1 `module/config.mjs`; `pack-data.test.mjs` holds the full lists.

- **Action duration units** (`timePeriods`): `inst`, `turn`, `round`, `minute`, `hour`, `day`, `week`,
  `month`, `year`, `perm`, `seeText`, `spec`. There is no `conc`. "Concentration, up to 1 min./level (D)"
  is `units: minute`, `value: "@cl"`, `concentration: true`, `dismiss: true`: PF1 builds the
  "Concentration, up to ..." label itself, but not for `spec`. Only concentration text without a timed
  limit ("Concentration", "...; see text") is `units: spec` + `concentration: true` with the text as value.
- **Timed values are formulas**: round/minute/hour/day durations and `ft`/`mi` ranges are rolled, so the
  value is a number or formula (`"@cl"`, `"10 * @cl"`, `"floor(@cl / 2)"`). Prose ("One day/level or until
  discharged", "One plane") goes in `units: spec` with the text as `value` (PF1 shows it as the label).
- **Range units** (`distanceUnits`): `none`, `personal`, `touch`, `melee`, `reach`, `close`, `medium`,
  `long`, `ft`, `mi`, `spec`, `seeText`, `unlimited`. `medium`, not `med`. Close/medium/long need no value.
- **Activation / manifestTime units** (`abilityActivationTypes`): `nonaction`, `passive`, `free`, `swift`,
  `immediate`, `move`, `standard`, `full`, `attack`, `aoo`, `round`, `minute`, `hour`, `special`.
  `full`, not `fullRound`.
- **Buff durations** (`effectDurations`): `turn`, `round`, `minute`, `hour`, `combat` (the converter warns
  on anything else).
- **Change targets**: `buffTargets` keys (`fort`/`ref`/`will`, not `fortSave`...), PF1's id targets
  (`skill.<id>`, `dc.school.<id>`, `cl.school.<id>`, ...), or the module's `pf1-psionics.*` targets
  (`scripts/config.mjs`). Energy resistance is the item field `system.eres: [{formula, types}]`, not an
  `eres.<type>` change.
- **Context note targets**: `contextNoteTargets` keys (`allSavingThrows`, `skills`, `attack`, ...; no
  `savingThrow`, `skill`, `damage` or `misc`), `skill.<id>` and the other contexts PF1 builds from ids, or
  `pf1-psionics.cl` / `pf1-psionics.concentration`.
- **Sources** (`SourceModel`): `title`, `pages`, `publisher`, `release` (YYYY-MM-DD, from
  `dsp-publications.json`), optionally `id`, `edition`, `errata`, `url`. No `date` key (PF1 drops it), no
  blank strings (the string fields are `blank: false`: omit a field instead). Unknown titles warn: add
  them to `dsp-publications.json` (with `aliases` for misspellings) rather than inventing dates.
- **abilityType** (`abilityTypes`): `na`, `ex`, `su`, `sp`, or omitted. Not `none`.
- **Racial trait categories** (`racialTraitCategories`): `defense`, `featSkills`, `magical`, `movement`,
  `senses`, `offense`, `other`, `weakness`, or omitted. "Alternate" is not a category: alternate traits
  live in the race's `Alternate` folder and are not linked from the race.
- **Tags**: `createTag()` from transforms.mjs (PF1's `pf1.utils.createTag`), never `sluggify`: PF1 strips
  hyphens on edit, which breaks links. Feature names carry no "(Ex)/(Su)/(Sp)"; that goes in `abilityType`.
- **Links**: no relative `/wiki/` links or the private mirror host `172.26.135.170:30000`.
  `rewriteWikiLinks()` turns links to our powers, feats, classes and races into `@UUID[...]{label}` and the
  rest into absolute metzo.miraheze.org links. Formulas use `RollPF`-safe syntax; inline rolls `[[...]]`
  must be balanced.

## Scraper notes

- `fetchHTML(url)` shells out to curl (rendered page HTML, not `action=raw`). Rate limit: 1 second
  between requests (`delay`); keep it.
- `writeItemsWithDeduplication(pack, items, rootDir, { getSubdirectoryName })` keeps existing ids (matched
  by slug) and writes `{slug}.{id}.yaml`; `getSubdirectoryName` may return a folder name, a list for nested
  folders (`['Xeph', 'Alternate']`) or nothing for the pack root. Never put helper keys on items to route
  them (a `_raceName` key used to end up in the YAML).
- Powers: range/duration via `parseRange` / `parseDuration`; augments are not scraped (add them by hand
  as conditionals, see the spec). Action inference from the description (`inferActionData`) is a rough
  guess: review attack type, damage and area.
- Feats: type tags from the infobox or the wiki categories (`psionic`, `metapsionic`, `combat`, ...;
  `feat` when only "General feats").
- Classes: proficiencies from the "Weapon and Armor Proficiency" text (PF1 keys plus custom strings such as
  `Rapier`, `Buckler`, `Mind Blade`); manifesting from the class table (power points at 20th: 343 high,
  128 med, 70 low; no power points column, no manifester), the key ability from the "score of at least 10
  + the power's level" text, talents from a Talents feature or "gains N talents from the ... list".
- Races: traits are split by the page headings: standard traits, "Alternate Racial Traits" (each its own
  item, in the `Alternate` folder), and variants such as "Duergar Tyrant" (ONE alternate trait holding the
  whole section).

## Workflow

```bash
node tools/scrapers/powers-scraper.mjs "https://metzo.miraheze.org/wiki/Mind_Thrust"
git diff packs-source/          # review; fix by hand where the parsers guessed
npm test                        # pack-data.test.mjs and the scraper tests
npm run packs:compile           # Foundry stopped
```

## Reminders

- Do not change YAML filenames or ids (they are in links).
- Keep the 1-second delay between wiki requests.
- New PF1 keys: update the lists in `pack-data.test.mjs` and the rules above together.
