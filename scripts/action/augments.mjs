import { MODULE_ID } from "../const.mjs";

/**
 * Augment data helpers.
 *
 * An augment is an ordinary PF1 action conditional. Its psionic metadata lives in
 * `action.flags["pf1-psionics"].augments[conditionalId]`. The count chosen in the dialog lives in
 * roll data as `@augments.<tag>`; the conditional's modifier formulas multiply by it.
 *
 * No Foundry globals at module top level: Vitest imports this file.
 */

/**
 * Stored augment metadata, keyed by conditional id on the action.
 * @typedef {object} AugmentFlag
 * @property {number} [cost] Power points per use
 * @property {number | null} [maxUses] Highest count; 0 or empty means unlimited
 * @property {boolean} [requiresFocus] Using the augment expends psionic focus
 * @property {string[]} [effectNotes] Added to the attack's effect notes when used
 * @property {string[]} [footerNotes] Added to the card's footer notes when used
 * @property {string} [tag] Roll data key; defaults to the conditional name as a tag
 */

/**
 * @typedef {object} Augment
 * @property {string} id Conditional id
 * @property {any} conditional PF1 Conditional
 * @property {string} tag `@augments.<tag>`
 * @property {number} cost Power points per use
 * @property {number | null} maxUses null when unlimited
 * @property {boolean} requiresFocus
 * @property {string[]} effectNotes
 * @property {string[]} footerNotes
 */

/**
 * The augments of an action, in conditional order. Metadata entries whose conditional no
 * longer exists are skipped.
 * @param {any} action PF1 Action
 * @returns {Augment[]}
 */
export function getAugments(action) {
  /** @type {Record<string, AugmentFlag>} */
  const stored = action?.flags?.[MODULE_ID]?.augments ?? {};
  const augments = [];
  for (const conditional of action?.conditionals ?? []) {
    const data = stored[conditional.id];
    if (!data) continue;

    const maxUses = Number(data.maxUses) || null;
    augments.push({
      id: conditional.id,
      conditional,
      tag: data.tag || pf1.utils.createTag(conditional.name),
      cost: Number(data.cost) || 0,
      maxUses,
      requiresFocus: data.requiresFocus === true,
      effectNotes: [...(data.effectNotes ?? [])],
      footerNotes: [...(data.footerNotes ?? [])],
    });
  }
  return augments;
}

/**
 * Totals for the chosen counts.
 * @param {Array<Pick<Augment, "tag" | "cost" | "requiresFocus">>} augments
 * @param {Record<string, number>} counts Count by tag; missing tags count as 0
 * @returns {{totalCost: number, focusRequired: boolean}} `totalCost` = sum of cost x count
 */
export function augmentTotals(augments, counts) {
  let totalCost = 0;
  let focusRequired = false;
  for (const augment of augments) {
    const count = counts[augment.tag] ?? 0;
    if (count <= 0) continue;
    totalCost += (augment.cost || 0) * count;
    if (augment.requiresFocus) focusRequired = true;
  }
  return { totalCost, focusRequired };
}

/**
 * A whole count in 0..maxUses.
 * @param {unknown} value
 * @param {number | null} maxUses null or 0 means unlimited
 * @returns {number}
 */
export function clampAugmentCount(value, maxUses) {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number) || number < 0) return 0;
  if (maxUses && number > maxUses) return maxUses;
  return number;
}
