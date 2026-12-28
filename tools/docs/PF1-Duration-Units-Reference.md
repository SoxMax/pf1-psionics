# PF1 v12 unit reference

Valid keys for the unit fields the scrapers write, from the PF1 v12 source (`module/config.mjs`;
extract it with `node tools/extract-pf1-source.mjs`). `test/unit/pack-data.test.mjs` checks
`packs-source/` against these lists.

## Action duration (`duration.units`, `pf1.config.timePeriods`)

| Key | Meaning | `duration.value` |
| --- | --- | --- |
| `inst` | Instantaneous | none |
| `turn` | Turn | number |
| `round`, `minute`, `hour`, `day`, `week`, `month`, `year` | Timed (singular keys) | number or formula: `"3"`, `"@cl"`, `"10 * @cl"`, `"floor(@cl / 2)"` |
| `perm` | Permanent | none |
| `seeText` | "See text" label | none |
| `spec` | Special: shows `value` as its label | free text |

- Concentration: there is no `conc` unit. "Concentration, up to 1 min./level" is the timed duration
  (`units: minute`, `value: "@cl"`) plus `concentration: true`; PF1 then shows "Concentration, up to ...".
  PF1 skips that label for `spec`, so use `units: spec` + `concentration: true` + the text only when there
  is no timed limit ("Concentration", "concentration, up to 1 min./level; see text").
- `(D)`: `dismiss: true`.
- A timed duration with extra prose ("One day/level (D) or until discharged", "1 hour/level; see text")
  is `spec` with the text: PF1 rolls timed values as formulas.

## Range (`range.units`, `pf1.config.distanceUnits`)

`none`, `personal`, `touch`, `melee`, `reach`, `close`, `medium`, `long`, `ft`, `mi`, `spec`, `seeText`,
`unlimited`.

- `medium`, not `med`.
- `close`, `medium`, `long`: no value (PF1 computes 25 ft. + 5 ft./2 levels etc.).
- `ft`, `mi`: value is a number or formula (`"60"`, `"10 * @cl"`, `"25 + 5 * floor(@cl / 2)"`).
- Anything else ("One plane", "0 ft.; see text"): `spec` with the text as value.

## Activation and power manifesting time (`activation.type`, `manifestTime.units`, `pf1.config.abilityActivationTypes`)

`nonaction`, `passive`, `free`, `swift`, `immediate`, `move`, `standard`, `full`, `attack`, `aoo`, `round`,
`minute`, `hour`, `special`. A full-round action is `full`, not `fullRound`. The powers scraper derives
the Unchained Action Economy activation (`activation.unchained`) from it (`unchainedActivation`).

## Buff duration (`system.duration.units` on buffs, `pf1.config.effectDurations`)

`turn`, `round`, `minute`, `hour`, `combat`. Longer buffs are written in hours (`day` is not accepted).
