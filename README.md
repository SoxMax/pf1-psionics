pf1-psionics
============

Dreamscarred Press' Psionics for the Pathfinder 1e system on FoundryVTT.

## Requirements

* Foundry VTT 14.370 or newer
* Pathfinder 1e system (PF1) 12.0 or newer
* [lib-wrapper](https://foundryvtt.com/packages/lib-wrapper)

**1.0 is a fresh start.** It is a rewrite for PF1 v12 and does not migrate data from 0.x. In an
existing world, re-add psionic classes and powers from the compendiums.

## Features

* **Manifester items**: each manifesting class gets a Manifester item (created automatically when you add a psionic class from the compendium) with manifester level, concentration, DC formula and power point progression.
* **Shared power point pool and psionic focus**: one pool per character across all manifesters, recharged on rest. Buff targets for maximum power points, focus, manifester level, concentration, DCs and power resistance.
* **Psionics tab** on character and NPC sheets, with one sub-tab per manifester. Powers not linked to any manifester (for example after deleting one) are listed under **Unlinked Powers**.
* **Use dialog options** from PF1 spells work for powers: manifester level and power level offsets, and concentration / caster level check buttons on the chat card (rolled through the power's manifester).
* **Powers** as their own item type, using PF1's action system (range, duration, saves, damage), costing power points.
* **Augments** are PF1 action conditionals with a counter in the use dialog. Each augment adds its power point cost per use and can change damage, DC, duration, notes or require focus.
* **Augments carry into buffs**: `@Apply` links on a power's chat card can use the augment counts, so e.g. Karak's Expansion lands with the right level, bonus and duration.
* **Psionics-magic transparency**: PF1 caster level, concentration and DC bonuses apply to manifesters; Power Resistance is Spell Resistance.
* **Psionic powers browser** with level, discipline, subdiscipline, descriptor and class filters.
* **Skills pack**: Autohypnosis and Knowledge (Psionics).
* **Compendiums**: powers, feats, classes, races, buffs, macros, rules and skills.

### Authoring augments

Augments live in their own **Augments** section at the top of the action's **Conditional Modifiers**
tab, above PF1's ordinary conditionals.

1. Open the power, open its action, go to the **Conditional Modifiers** tab and click
   **New Augment**. The new augment's card shows its key, `@augments.<name>`: the key is always made
   from the augment's name (`Extra Dice` → `@augments.extraDice`), so renaming changes it. Formulas
   that still use the old key are not updated; fix them by hand.
2. In the card, set the **Power Point Cost** (power points per use), **Maximum Uses**, **Expends Psionic Focus**,
   and the **Effect Notes** and **Footer Notes** (one line per note, **+ Add Note**). The power
   point cost is a hidden `charges` formula (`<cost> * @augments.<key>`) kept in step with the cost
   and the name.
3. Put the augment's effects in the action's own formulas with per-use terms: for example damage
   `1d6 + (@augments.<key>)d6` on the Details tab, or the save DC offset `1 * @augments.<key>`.
   Duration, range and notes can reference `@augments.<key>` too.
4. In notes, an `@Apply` link can hand counts to a buff:
   `@Apply[<buff name>;level=@cl;dFlags.augmentBonus=@augments.<key>]`, e.g.
   `@Apply[Expansion, Karak's;level=@cl;dFlags.augmentBonus=@augments.amplify]`. PF1 finds the buff by
   exact name: world items first, then world, module and system compendiums.

When the power is used, the use dialog shows a counter for each augment, and the total cost is added
to the power's power point cost.

## Known limitations

* The concentration and caster level check buttons on a power's chat card roll the manifester's
  own values; a manifester level offset chosen in the use dialog is not carried over (PF1 spells
  behave the same way).
* The NPC "lite" sheet has no Psionics tab; use the full NPC sheet for psionic NPCs.
* A psion's discipline class skills (e.g. Seer's Perception) are not added automatically; mark them
  on the character's skills.
* Powers that grant natural attacks (e.g. Zikopathik's Form of Doom tentacles) describe the attack
  in text; add the attack to the character yourself.

## Psionic skills

Knowledge (Psionics) and Autohypnosis ship in the `pf1-psionics.skills` compendium. The module adds
two presets to PF1's skill presets: **Core Skills + Psionics** and **Background Skills + Psionics**.
Pick one in Configure Settings, System, Skill Preset Configuration (or in PF1's campaign setup
wizard), save and reload. On the first login as GM the module shows a one-time reminder of this.
The Custom preset also lists the pack, for worlds that mix other skill packs.

New characters get the skills. For existing characters, add them from the character's skill
settings. The Consolidated Skills preset has no psionic variant.

## Uninstalling / disabling

If you chose a psionic skill preset (see Psionic skills), **switch back to a preset without
Psionics before disabling or uninstalling the module**: Configure Settings, System, Skill Preset
Configuration. If `pf1-psionics.skills` stays in the list, PF1's skill loading breaks while the
module is gone.

Installing in FoundryVTT
===========

Users can install this module using:
```
https://github.com/SoxMax/pf1-psionics/releases/latest/download/module.json
```

This URL always points to the most recent release.

Documentation: [API reference](docs/psionics-api-reference.md), [psionics-magic transparency](docs/Psionics-Magic-Transparency.md).

Contributing to the Module
==========================

We welcome contributions! Whether you're fixing typos, adding missing powers, or improving existing content, your help is appreciated.

## For Non-Technical Contributors: Upload via GitHub (No Git Required!)

**The easiest way to contribute if you've edited compendiums in Foundry!**

You can share your edited compendiums without cloning the repo or using Git. Just attach your pack files to a GitHub issue and our automation will handle the rest.

### How It Works

1. **Edit in Foundry VTT:**
   - Install the pf1-psionics module in your Foundry
   - Open the compendium you want to edit
   - Right-click and select "Toggle Edit Lock" to unlock it
   - Make your changes (add items, fix typos, update mechanics, etc.)
   - Close Foundry completely when done

2. **Prepare Your Upload:**
   - Navigate to your Foundry VTT data folder: `Data/modules/pf1-psionics/packs/`
   - Find the pack you edited (e.g., `powers/`, `feats/`, `classes/`)
   - **Zip the entire pack directory**:
     - **Windows**: Right-click folder → "Send to" → "Compressed (zipped) folder"
     - **macOS**: Right-click folder → "Compress"
     - **Linux**: Right-click folder → "Compress..." or `zip -r powers.zip powers/`
   - Rename the zip to indicate the pack (e.g., `powers.zip`, `feats.zip`)

3. **Upload to GitHub:**
   - Open a new Issue using the ["Compendium Upload" template](../../issues/new/choose)
   - Drag and drop your .zip file(s) into the issue description box
   - Add a note about what you changed (e.g., "Fixed typos in 5 powers" or "Added missing Telepath class features")
   - Submit the issue

4. **Wait for Automation:**
   - Our GitHub Action will automatically:
     - Extract your pack files
     - Convert them to human-readable YAML
     - Create a new branch
     - Open a Pull Request for review
   - You'll get a comment on your issue with a link to the PR
   - A maintainer will review and merge your changes

### Important Notes

- **Upload the entire pack directory**, not just individual `.ldb` files
  - LevelDB needs `MANIFEST-*`, `CURRENT`, `LOG`, and `.ldb` files to work
- If uploading multiple packs, zip each directory separately
- Make sure Foundry is fully closed before zipping to avoid lock issues

### Need Help?

**Troubleshooting:** See the [Compendium Upload Troubleshooting Guide](docs/compendium-upload-troubleshooting.md) for solutions to common issues.

---

## For Developers: Local Development Setup

**Prerequisites:** Git, Node.js 20+, Foundry VTT

### Quick Start

Fork and clone into your Foundry modules directory (`Data/modules/`):

```bash
cd /path/to/FoundryVTT/Data/modules/
git clone https://github.com/YOUR-USERNAME/pf1-psionics.git
cd pf1-psionics
npm install
npm run packs:compile
```

**Note:** The `packs/` directory is gitignored. Run `npm run packs:compile` after checkout to generate LevelDB databases from YAML source in `packs-source/`.

Enable the module in Foundry (**Game Settings → Manage Modules → Psionics for PF1e**).

### Editing Compendiums

**Option 1: Edit in Foundry (Recommended)**

1. Unlock compendium (right-click → Toggle Edit Lock)
2. Make changes in Foundry UI
3. Extract to YAML: `npm run packs:extract [pack-name]`
4. Review changes: `git diff packs-source/`

**Option 2: Edit YAML Directly**

1. Edit files in `packs-source/`
2. Compile to LevelDB: `npm run packs:compile`
3. Test in Foundry (F5 to refresh)

### Submitting Changes

Standard GitHub workflow:

```bash
git checkout -b my-feature-branch
git add packs-source/
git commit -m "Description of changes"
git push origin my-feature-branch
```

Open a PR on GitHub with a description of your changes.

### Common Workflows

**Adding/Editing Content:**
- Unlock compendium → Edit in Foundry → `npm run packs:extract [pack]` → Commit
- May need to quit Foundry to avoid lock issues

**Bulk YAML Edits:**
- Edit files in `packs-source/` → `npm run packs:compile` → Test → Commit
- Restart Foundry to ensure changes load

### Architecture

YAML source (`packs-source/`) is committed to git. LevelDB (`packs/`) is gitignored and generated at build time.

### Advanced: Scraping Content

For bulk imports from metzo.miraheze.org (`--list` takes a file you write, one URL per line):

```bash
node tools/scrapers/powers-scraper.mjs --list my-powers.txt
node tools/scrapers/feats-scraper.mjs "https://metzo.miraheze.org/wiki/Psionic_Meditation"
npm run packs:compile
```

### Documentation

- [tools/README.md](tools/README.md) - Tools and scrapers documentation
- [tools/docs/IMPORT-GUIDE.md](tools/docs/IMPORT-GUIDE.md) - Complete import workflow

## Release Process

This module uses GitHub Actions for automated releases. Anytime the module version is updated in `module.json` and pushed to the `main` branch, a new release is created.

### Legal Note:

"This module uses trademarks and/or copyrights owned by Paizo Inc., used under Paizo's Community Use Policy (paizo.com/communityuse). We are expressly prohibited from charging you to use or access this content. This module is not published, endorsed, or specifically approved by Paizo. For more information about Paizo Inc. and Paizo products, visit paizo.com."

"This module references Psionics, a product of Dreamscarred Press, which is used under the Open Game License v1.0a. To the best of our knowledge, 'Psionics' is not a registered trademark."

"This module is not published, endorsed or specifically approved by Dreamscarred Press. For more information about Dreamscarred Press, visit dreamscarred.com. To the best of our knowledge, this module operates within Dreamscarred Press' OGL Product Identity statement, and all efforts were made to attemt to reach Dreamscarred Press for interpretation, although said efforts were met with unresponsiveness. If a Dreamscarred Press representative is reading this note and believes that the content should be removed from this module, please contact us using the contact information from this module's [module.json](https://github.com/SoxMax/pf1-psionics/blob/main/module.json) file."
