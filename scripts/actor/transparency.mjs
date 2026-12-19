import { MODULE_ID } from "../const.mjs";
import { DISCIPLINE_TO_SCHOOL } from "../data/disciplines.mjs";

/** `pf1-psionics.discipline.<discipline>.<dc|cl>` */
const DISCIPLINE_TARGET = new RegExp(`^${MODULE_ID}\\.discipline\\.([^.]+)\\.(dc|cl)$`);

/**
 * Psionics-Magic Transparency: which derived paths a change target also applies to.
 * Pure (no Foundry globals) so it can be unit tested.
 *
 * PF1 itself already maps `cl`, `concentration`, `dc`, `cl.profile.<id>` ... to its spellcasting
 * paths; this adds the manifester paths for those, and the module targets in both directions.
 *
 * @param {string} target Change target id
 * @param {any} actor Actor (only `system.psionics.manifesters` and `system.spells` are read)
 * @returns {string[]} Derived data paths to apply the change to
 */
export function psionicChangeTargets(target, actor) {
  const manifesterIds = Object.keys(actor?.system?.psionics?.manifesters ?? {});
  const spellIds = Object.keys(actor?.system?.spells ?? {});

  const manifesterCL = (/** @type {string} */ id) => `system.psionics.manifesters.${id}.cl.total`;
  const manifesterConcentration = (/** @type {string} */ id) => `system.psionics.manifesters.${id}.concentration.total`;
  const spellCL = (/** @type {string} */ id) => `system.spells.${id}.cl.total`;
  const spellConcentration = (/** @type {string} */ id) => `system.spells.${id}.concentration.total`;

  // PF1-native targets reach manifesters.
  if (target === "cl") return manifesterIds.map(manifesterCL);
  if (target === "concentration") return manifesterIds.map(manifesterConcentration);

  // Per-manifester targets, mirroring PF1's `cl.profile.<id>`.
  const manifesterMatch = /^(cl|concentration)\.manifester\.(.+)$/.exec(target);
  if (manifesterMatch) {
    const [, kind, id] = manifesterMatch;
    if (!manifesterIds.includes(id)) return [];
    return [kind === "cl" ? manifesterCL(id) : manifesterConcentration(id)];
  }

  // Psionic targets reach spellcasting too.
  switch (target) {
    case `${MODULE_ID}.manifesterLevel`:
      return [...manifesterIds.map(manifesterCL), ...spellIds.map(spellCL)];
    case `${MODULE_ID}.concentration`:
      return [...manifesterIds.map(manifesterConcentration), ...spellIds.map(spellConcentration)];
    case `${MODULE_ID}.psionicDC`:
      return ["system.magic.school.all.dc"];
    case `${MODULE_ID}.psionicResistance`:
      return ["system.attributes.sr.total"];
  }

  const disciplineMatch = DISCIPLINE_TARGET.exec(target);
  if (disciplineMatch) {
    const [, discipline, kind] = disciplineMatch;
    const school = /** @type {Record<string, string|null>} */ (DISCIPLINE_TO_SCHOOL)[discipline];
    return school ? [`system.magic.school.${school}.${kind}`] : [];
  }

  return [];
}
