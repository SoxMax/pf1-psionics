# Compendium import guide

How to scrape psionic content from metzo.miraheze.org into the module's compendiums. Scrapers write PF1 v12
YAML to `packs-source/` (committed); `npm run packs:compile` builds the LevelDB packs Foundry reads.

```
metzo.miraheze.org -> scraper -> packs-source/*.yaml -> review + npm test -> git -> npm run packs:compile -> Foundry
```

Prerequisites: Node.js and `npm install` in the module root.

## 1. Scrape

From the module root. Each scraper takes one page URL, `--list <file>` (a file of URLs you write, one per
line), or nothing to walk the wiki category (slow: one request per second).

```bash
node tools/scrapers/powers-scraper.mjs "https://metzo.miraheze.org/wiki/Crystal_Shard"
node tools/scrapers/feats-scraper.mjs "https://metzo.miraheze.org/wiki/Psionic_Meditation"
node tools/scrapers/classes-scraper.mjs "https://metzo.miraheze.org/wiki/Psion"
node tools/scrapers/races-scraper.mjs "https://metzo.miraheze.org/wiki/Xeph"
```

Existing items keep their id and file (`{slug}.{id}.yaml`); new items get a new id. Powers go into a folder
per discipline, class features into a folder per class (plus the manifester item in `Manifesters`), racial
traits into a folder per race with alternates in a nested `Alternate` folder.

## 2. Review

```bash
git diff packs-source/
npm test
```

Read the warnings the scraper printed. Things that always need a look:

- Powers: action type, damage parts and area are guessed from the description; augments are not scraped
  (add them as action conditionals with augment metadata, see the design spec); prose durations and ranges
  are `spec` with the wiki text as label.
- Classes: features the class table names but the page does not describe get a placeholder description.
- Races: ability scores, size and speed come from the infobox; trait changes (bonuses) are not created.
- Sources: a book missing from `tools/data/dsp-publications.json` prints a warning; add it there.

`npm test` runs `test/unit/pack-data.test.mjs`, which checks every pack document against PF1 v12's unit,
target, source and ability type keys (see `tools/docs/PF1-Duration-Units-Reference.md` and
`tools/CLAUDE.md`). Fix what it lists before committing.

## 3. Commit and compile

```bash
git add packs-source/<pack>/...     # stage explicitly
git commit -m "content(powers): import Crystal Shard"
npm run packs:compile               # Foundry stopped: LevelDB allows one process
```

Reload Foundry and check the items in the compendium.

## Editing in Foundry instead

Edit compendium items in Foundry, stop it, then `npm run packs:extract` (or `packs:extract:<pack>`) to write
the changes back to YAML, and review the diff as above.

## Troubleshooting

- **Database locked**: Foundry is running; stop it before compile/extract.
- **Changes not in Foundry**: compile again, then reload.
- **YAML error on compile**: the message names the file.
- **Scraper stopped partway**: written files are kept; re-run for the rest.
