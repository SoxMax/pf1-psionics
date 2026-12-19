/**
 * Legacy (0.x / PF1 pre-v12) skill ids -> PF1 v12 skill ids.
 *
 * Copied from PF1 v12 `OLD_SKILL_DATA` (module/migration/migration-data.mjs, ~line 124), only the
 * `id` and `grouping` fields. `getSkillId` / `replaceSkillPaths` below follow PF1's
 * `pf1.utils.compat.getSkillId` / `replaceSkillPaths` (module/utils/compatibility.mjs).
 *
 * Module additions (not in PF1): `kps` -> `knowledge.psionics`, `ahp` -> `autohypnosis`
 * (the skills pack ships them as `grouping: knowledge, identifier: psionics` and `autohypnosis`).
 *
 * Pure data + functions, no Foundry globals.
 */

/** @type {Record<string, {id: string, grouping?: string}>} */
export const OLD_SKILL_IDS = {
  acr: { id: "acrobatics" },
  apr: { id: "appraise" },
  art: { id: "artistry" },
  blf: { id: "bluff" },
  clm: { id: "climb" },
  crf: { id: "craft" },
  dip: { id: "diplomacy" },
  dev: { id: "disableDevice" },
  dis: { id: "disguise" },
  esc: { id: "escapeArtist" },
  fly: { id: "fly" },
  han: { id: "handleAnimal" },
  hea: { id: "heal" },
  int: { id: "intimidate" },
  kar: { id: "arcana", grouping: "knowledge" },
  kdu: { id: "dungeoneering", grouping: "knowledge" },
  ken: { id: "engineering", grouping: "knowledge" },
  kge: { id: "geography", grouping: "knowledge" },
  khi: { id: "history", grouping: "knowledge" },
  klo: { id: "local", grouping: "knowledge" },
  kna: { id: "nature", grouping: "knowledge" },
  kno: { id: "nobility", grouping: "knowledge" },
  kpl: { id: "planes", grouping: "knowledge" },
  kre: { id: "religion", grouping: "knowledge" },
  lin: { id: "linguistics" },
  lor: { id: "lore" },
  per: { id: "perception" },
  prf: { id: "perform" },
  pro: { id: "profession" },
  rid: { id: "ride" },
  sen: { id: "senseMotive" },
  slt: { id: "sleightOfHand" },
  spl: { id: "spellcraft" },
  ste: { id: "stealth" },
  sur: { id: "survival" },
  swm: { id: "swim" },
  umd: { id: "useMagicDevice" },
  // pf1-psionics 0.x skills
  kps: { id: "psionics", grouping: "knowledge" },
  ahp: { id: "autohypnosis" },
};

/**
 * New skill id from a legacy id. Same rules as PF1 `getSkillId`:
 * - `umd` -> `useMagicDevice`, `kpl` -> `knowledge.planes`
 * - `prf.dance` -> `perform.dance` (only the parent of a sub-skill is renamed)
 * - `crf.alchemy` with `path` -> `craft.subSkills.alchemy`
 * - unknown ids are returned unchanged
 * @param {string} identifier
 * @param {{path?: boolean}} [options] path: data path form (`.subSkills.`) instead of skill id
 * @returns {string}
 */
export function getSkillId(identifier, { path = false } = {}) {
  const parts = identifier.split(".").filter((part) => part !== "subSkills");
  if (parts.length > 2) return identifier;

  let skillId = parts.pop();
  let grouping = parts.pop();

  if (grouping) {
    grouping = OLD_SKILL_IDS[grouping]?.id || grouping;
  }
  else {
    grouping = OLD_SKILL_IDS[skillId]?.grouping;
    skillId = OLD_SKILL_IDS[skillId]?.id || skillId;
  }

  if (path && grouping) return [grouping, "subSkills", skillId].join(".");
  return [grouping, skillId].filter(Boolean).join(".");
}

/**
 * Rename legacy skill ids in formula paths, as PF1 `replaceSkillPaths` does for `@skill.<id>.`.
 * Also handles `@skills.<id>.` (the v12 roll data key).
 * e.g. `@skills.kpl.mod` -> `@skills.knowledge.subSkills.planes.mod`
 * @param {string} formula
 * @returns {string}
 */
export function replaceSkillPaths(formula) {
  return formula.replaceAll(/@(skills?)\.([a-z]+)\./g, (match, key, skillId) => {
    const newSkillId = getSkillId(skillId, { path: true });
    if (newSkillId === skillId) return match;
    return `@${key}.${newSkillId}.`;
  });
}
