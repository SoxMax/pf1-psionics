# pf1-psionics tools

Scrapers that import Dreamscarred Press psionic content from [metzo.miraheze.org](https://metzo.miraheze.org)
into `packs-source/` YAML, and the tools that turn that YAML into Foundry compendiums.

```
metzo.miraheze.org --scraper--> packs-source/<pack>/*.yaml (git) --npm run packs:compile--> packs/ (LevelDB, gitignored)
```

Agent/developer notes, including the data rules PF1 v12 enforces, are in [CLAUDE.md](CLAUDE.md). The
step-by-step import workflow is in [docs/IMPORT-GUIDE.md](docs/IMPORT-GUIDE.md).

## Layout

```
tools/
├── scrapers/       common.mjs, powers-, feats-, classes-, races-scraper.mjs
├── data/           dsp-publications.json: DSP book titles, aliases and release dates
├── docs/           IMPORT-GUIDE.md, PF1-Duration-Units-Reference.md, AVAILABLE-ICONS.md
├── packs.mjs       YAML <-> LevelDB
└── ...             extract-pf1-source.mjs, i18n-audit.mjs, run-quench.mjs, macros/
```

## Scrapers

Run from the module root (or via the `npm run scrape:*` scripts, passing arguments after `--`).
Each scraper takes one page URL, `--list <file>` (one URL per line, `#` comments allowed; you supply the
file), or no argument to walk the wiki category. Requests are spaced 1 second apart.

```bash
node tools/scrapers/powers-scraper.mjs "https://metzo.miraheze.org/wiki/Crystal_Shard"
node tools/scrapers/powers-scraper.mjs --list my-powers.txt
node tools/scrapers/powers-scraper.mjs                       # Category:Dreamscarred_Press_powers
node tools/scrapers/powers-scraper.mjs --category "https://metzo.miraheze.org/wiki/Category:..."

node tools/scrapers/feats-scraper.mjs "https://metzo.miraheze.org/wiki/Psionic_Meditation"
node tools/scrapers/classes-scraper.mjs "https://metzo.miraheze.org/wiki/Psion"
node tools/scrapers/classes-scraper.mjs                      # every class on Psionic_(system)
node tools/scrapers/races-scraper.mjs "https://metzo.miraheze.org/wiki/Xeph"
```

What they write (all PF1 v12 data; existing files keep their ids, new ones get `{slug}.{id}.yaml`):

| Scraper | Output |
| --- | --- |
| powers | `packs-source/powers/<Discipline>/`: `pf1-psionics.power` items with one action (activation, range, duration, target, save), learnedAt, display, descriptors, sources |
| feats | `packs-source/feats/`: feats from DSP psionic books only, type tags (`psionic`, `metapsionic`, `combat`, ...), sources |
| classes | `packs-source/classes/`: the class (HD, BAB, saves, skills, proficiencies), its features in a folder per class, and a `pf1-psionics.manifester` item in the same folder (manifesting classes only), all linked from the class's `links.supplements`. The manifester carries the class's sources and the manifesting rules text (Power Points/Day, Powers Known, Maximum Power Level Known) with `@UUID` links to the class table and the bonus power points table, pages of the `Psionic Class Tables` journal in `packs-source/rules/`. Pass several class page URLs to rebuild a set of classes; the journal keeps the tables of classes not in the run |
| races | `packs-source/races/`: the race, its standard traits in a folder per race (linked from the race), alternate traits in a nested `Alternate` folder (not linked, so PF1 does not grant them) |

Wiki links in descriptions become `@UUID` links when one of our powers, feats, classes or races has that
name, and absolute metzo.miraheze.org links otherwise. Sources get the canonical title and release date
from `data/dsp-publications.json`; a book missing there prints a warning: add it.

Scraping is a first draft. Always review `git diff packs-source/`: action types, damage, areas and augments
are guesses or missing, and warnings (printed with a warning sign) point at things to check.

## Packs

```bash
npm run packs:compile            # YAML -> LevelDB, all packs
npm run packs:extract            # LevelDB -> YAML, all packs
npm run packs:extract:powers     # also :feats, :classes, :races, :rules
```

Stop Foundry first (LevelDB allows one process). `packs.mjs` sorts keys, keeps ids and folders, and strips
PF1's `system._pending` marker with a warning.

## Checks

```bash
npm test     # includes test/unit/pack-data.test.mjs (packs-source against PF1 v12 keys) and the scraper parser tests
```

## Troubleshooting

- **"Database locked"**: Foundry is running; stop it before compile/extract.
- **Changes not in Foundry**: run `npm run packs:compile`, then reload Foundry.
- **YAML error on compile**: the message names the file; fix its syntax.
- **Scraped data looks wrong**: edit the YAML, or fix the parser and re-scrape that page (the id is kept).
