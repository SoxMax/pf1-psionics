import { POINTS_PER_LEVEL } from "../data/powerpoints.mjs";

/**
 * Base power points for one manifester (no Foundry globals; unit tested).
 *
 * Table value for the class level, plus half of class level times ability
 * modifier (never negative). Returns 0 when `auto` is off, or when the
 * class level or progression has no table entry.
 *
 * @param {object} args
 * @param {string} args.progression "low" | "med" | "high"
 * @param {number} args.classLevel Effective class level
 * @param {number} args.abilityMod Manifesting ability modifier
 * @param {boolean} args.auto Use the table at all
 * @returns {number}
 */
export function basePowerPoints({ progression, classLevel, abilityMod, auto }) {
  if (!auto) return 0;
  const tablePoints = POINTS_PER_LEVEL[progression]?.[classLevel] ?? 0;
  if (!tablePoints) return 0;
  const abilityPoints = Math.max(0, Math.floor(classLevel * abilityMod * 0.5));
  return tablePoints + abilityPoints;
}

/**
 * Highest power level a manifester can know (no Foundry globals; unit tested).
 *
 * From the psionic class tables, not PF1's spell tables: low progression (Marksman) knows
 * 1st-level powers from 1st level, where PF1's prepared "low" table starts at 4th.
 * - high: 1st at 1, one more every 2 levels, 9th at 17
 * - med:  1st at 1, one more every 3 levels, 6th at 16
 * - low:  1st at 1, one more every 4 levels, 4th at 13
 * Unknown progressions count as high, as elsewhere in the module.
 *
 * @param {string} progression "low" | "med" | "high"
 * @param {number} classLevel Effective class level
 * @returns {number} -1 when there is no class level
 */
export function maxPowerLevel(progression, classLevel) {
  if (!(classLevel >= 1)) return -1;
  if (progression === "low") return Math.min(4, Math.floor((classLevel + 3) / 4));
  if (progression === "med") return Math.min(6, Math.floor((classLevel + 2) / 3));
  return Math.min(9, Math.ceil(classLevel / 2));
}
