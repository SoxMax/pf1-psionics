# Psionics-Magic Transparency

> **Rules source:** [Psionic Rules - Metzo Wiki](https://metzo.miraheze.org/wiki/Psionic_Rules)

The default rule is that powers interact with spells, and spells with powers, as spells and
spell-like abilities interact with each other. Spells, spell-like abilities and magic items that
could affect psionics do, and the reverse.

## What 1.0 implements

Transparency is implemented in `scripts/actor/transparency.mjs` (`psionicChangeTargets`, pure and
unit tested) and applied from the `getChangeTargets` wrapper in `scripts/actor/psionics-actor.mjs`.
Existing PF1 items and buffs need no edits.

| PF1 / module change target | Also applies to |
|---|---|
| `cl` (caster level) | every manifester's `cl.total` |
| `concentration` | every manifester's `concentration.total` |
| `cl.manifester.<id>`, `concentration.manifester.<id>` | that manifester only (like PF1's `cl.profile.<id>`) |
| `pf1-psionics.manifesterLevel` | manifesters and spellbooks |
| `pf1-psionics.concentration` | manifesters and spellbooks |
| `pf1-psionics.psionicDC` | `system.magic.school.all.dc` (all spell and power DCs) |
| `pf1-psionics.discipline.<d>.dc` / `.cl` | the equivalent PF1 school's `dc` / `cl` (no targets for psychoportation, which has no school) |
| `pf1-psionics.psionicResistance` | `system.attributes.sr.total` |

Disciplines map to schools in `scripts/data/disciplines.mjs` (`DISCIPLINE_TO_SCHOOL`).

- **Resistance:** power resistance is stored as spell resistance. Spell Resistance and Power
  Resistance are one value; powers that allow resistance are checked against `sr`.
- **Power DCs** include the manifester's DC formula, the action offset, `dcBonus`,
  `magic.school.all.dc` and the equivalent school's `dc`, so PF1 spell DC buffs apply to powers.
- **Not automated** (table rules the GM applies): dispelling, detect magic vs. detect psionics,
  dead magic zones, counterspelling.

## Rules summary

| Topic | Summary |
|-------|---------|
| Resistance | Spell resistance applies to powers; power resistance applies to spells; a creature with one is assumed to have the other. |
| Dispelling | Spells that dispel magic affect powers of the same level using the same mechanics, and vice versa. |
| Detection | Detect Magic reveals powers; Detect Psionics reveals spells (Spellcraft checks identify discipline/school). |
| Dead zones | Dead magic areas are also dead psionics areas. |
| Counterspelling | Powers cannot be counterspelled unless stated; powers cannot counterspell spells. |
| Feats | Feats that affect spells affect powers and vice versa unless stated otherwise. |
| Stacking | Same bonus-type and same-effect stacking rules apply across spells and powers. |
