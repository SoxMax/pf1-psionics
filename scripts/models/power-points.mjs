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
