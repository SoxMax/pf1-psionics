# Contributing to pf1-psionics

Thank you for your interest in contributing to the pf1-psionics module! This document provides guidelines for contributing to the project.

## Getting Started

1. **Fork the repository** and clone your fork into your Foundry `Data/modules/` directory
2. **Install dependencies**: `npm install`
3. **Build the compendiums from YAML**: `npm run packs:compile` (`packs/` is gitignored and generated from `packs-source/`)

## Development Workflow

### Prerequisites

- Node.js v20 or higher
- FoundryVTT 14.370+ with the Pathfinder 1e system 12.0+ installed
- The [lib-wrapper](https://foundryvtt.com/packages/lib-wrapper) module
- Basic understanding of JavaScript and YAML

### Module Development

The module is located in your Foundry VTT modules directory and can be edited directly:

```bash
cd /path/to/FoundryVTT/Data/modules/pf1-psionics
```

After making changes to module code:
1. Save your changes
2. Refresh FoundryVTT (F5)
3. Check the browser console (F12) for errors

### Checks

```bash
npm run lint          # ESLint
npm run typecheck     # tsc over the JSDoc-typed .mjs files
npm test              # Vitest unit tests (pure logic, includes pack data checks)
npm run i18n:audit    # localization keys used vs. lang/en.json
npm run test:quench   # integration tests inside a running Foundry (see test/README.md)
```

CI runs lint, typecheck and the unit tests on every pull request. Quench needs a live Foundry, so run
it locally for changes to sheets, dialogs or item use.

### Compendium Development

The module uses a **YAML-first workflow** for compendium management.

#### Directory Structure

```
pf1-psionics/
├── packs-source/           # YAML source (commit to git)
│   ├── powers/            # one folder per discipline
│   ├── feats/
│   ├── classes/
│   └── ...                # buffs, macros, races, rules, skills
└── packs/                 # Compiled LevelDB (gitignored)
```

#### Editing Existing Items

**Option 1: Edit YAML directly** (recommended for text changes)

```bash
# Find the file
find packs-source/ -name "*crystal-shard*"

# Edit in your editor, then recompile (stop Foundry first)
npm run packs:compile

# Start Foundry and check the item
```

**Option 2: Edit in Foundry, then extract**

```bash
# 1. Make changes in Foundry UI (unlock the compendium first)
# 2. Stop Foundry
# 3. Extract back to YAML
npm run packs:extract powers

# 4. Review changes
git diff packs-source/

# 5. Commit if satisfied
git add packs-source/
git commit -m "Update power descriptions"
```

#### Adding New Items

**From metzo.miraheze.org** (official source), with the scrapers:

```bash
node tools/scrapers/powers-scraper.mjs "https://metzo.miraheze.org/wiki/New_Power"
git diff packs-source/powers/   # scraping is a first draft: review it
npm run packs:compile
```

The scrapers (powers, feats, classes, races), their options and what they write are documented in
[tools/README.md](tools/README.md).

**Manual creation**:

1. Create the item in a module compendium in the Foundry UI
2. Stop Foundry and extract to YAML: `npm run packs:extract`
3. Review and commit the new YAML file

#### Validation

Before committing compendium changes:

```bash
npm test                 # test/unit/pack-data.test.mjs checks packs-source against PF1 v12 data shapes
npm run packs:compile    # verify compilation works
```

Then check the changed items in Foundry.

## Pull Request Guidelines

### Before Submitting

1. **Test your changes** in FoundryVTT
2. **Extract compendiums** if you edited items in Foundry: `npm run packs:extract`
3. **Commit YAML source**, not compiled LevelDB files
4. **Run the checks** above
5. **Check for errors** in the browser console (F12)

### Commit Messages

Use clear, descriptive commit messages:

```
Add 10 new psionic powers from Psionics Expanded

Update Crystal Shard power description for clarity

Fix power point calculation for high-level manifesters
```

### What to Commit

**Do commit:**
- Module code changes (`scripts/`, `templates/`, `lang/`, etc.)
- YAML source files (`packs-source/`)
- `package-lock.json` when dependencies change (CI installs with `npm ci`)
- Documentation updates
- Tool updates (`tools/`)

**Do NOT commit:**
- Compiled LevelDB files (`packs/`)
- `node_modules/`
- IDE-specific files (`.vscode/`, `.idea/`, etc.)

### Pull Request Process

1. **Create a branch** for your changes: `git checkout -b feature/my-feature`
2. **Make your changes** following the guidelines above
3. **Test thoroughly** in FoundryVTT
4. **Extract compendiums** if needed: `npm run packs:extract`
5. **Commit your changes** with clear messages
6. **Push to your fork**: `git push origin feature/my-feature`
7. **Open a pull request** with a clear description of your changes

## Code Style

- ES modules (`.mjs`), double quotes, semicolons; `npm run lint` enforces the rest
- Follow existing code patterns in the module
- Use `game.i18n.localize()` for all user-facing strings
- Add localization keys to `lang/en.json`
- Document functions with JSDoc types (checked by `npm run typecheck`)

## Troubleshooting

### Database Locked Error

Close Foundry before running `npm run packs:extract` or `npm run packs:compile`. LevelDB can only be accessed by one process at a time.

### Changes Not Appearing in Foundry

1. Ensure you ran `npm run packs:compile`
2. Hard refresh Foundry (Ctrl+F5 / Cmd+Shift+R)
3. Check LevelDB was updated: `ls -lt packs/powers/`

### YAML Syntax Errors

`npm run packs:compile` names the file that fails to parse; fix its syntax and compile again.

## Resources

- **Documentation**:
  - [tools/README.md](tools/README.md) - Scrapers and pack tools
  - [tools/docs/IMPORT-GUIDE.md](tools/docs/IMPORT-GUIDE.md) - Import workflow guide
  - [test/README.md](test/README.md) - Unit and Quench tests
  - [docs/psionics-api-reference.md](docs/psionics-api-reference.md) - API for macros and other modules
  - [CLAUDE.md](CLAUDE.md) - AI assistant guidance (technical reference)

- **External Resources**:
  - [PF1 System GitLab](https://gitlab.com/foundryvtt_pathfinder1e/foundryvtt-pathfinder1) - Official PF1 system source
  - [Metzo Wiki](https://metzo.miraheze.org) - Source for psionic content (OGL)
  - [FoundryVTT Documentation](https://foundryvtt.com/api/) - Foundry API docs

## Questions or Issues?

- Open an issue on GitHub for bugs or feature requests
- Check existing issues and documentation before asking
- Include version information and console errors when reporting bugs

## License

This module operates under the Open Game License (OGL) v1.0a. All contributions must comply with OGL requirements. See README.md for legal notes regarding Paizo and Dreamscarred Press content.
