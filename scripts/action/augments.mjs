import { MODULE_ID } from "../const.mjs";

/**
 * Augment data helpers.
 *
 * An augment is an ordinary PF1 action conditional. Its psionic metadata lives in
 * `action.flags["pf1-psionics"].augments[conditionalId]`. The count chosen in the dialog lives in
 * roll data as `@augments.<tag>`; the conditional's modifier formulas multiply by it.
 *
 * The tag (key) is never stored: it is always `createTag(conditional.name)`, so renaming an
 * augment changes its key. Formulas elsewhere that use the old key are not rewritten.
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
 */

/**
 * @typedef {object} Augment
 * @property {string} id Conditional id
 * @property {any} conditional PF1 Conditional
 * @property {string} tag `@augments.<tag>`, from the conditional name
 * @property {number} cost Power points per use
 * @property {number | null} maxUses null when unlimited
 * @property {boolean} requiresFocus
 * @property {string[]} effectNotes
 * @property {string[]} footerNotes
 */

/**
 * The augments of an action, in conditional order. Metadata entries whose conditional no
 * longer exists are skipped.
 * @param {any} action PF1 Action, or plain data of the same shape (`flags`, iterable `conditionals`
 *   with `id` and `name`), as the pack data unit tests pass
 * @param {(name: string) => string} [createTag] PF1's `pf1.utils.createTag` (the default); unit tests
 *   pass the same function, as Vitest has no PF1
 * @returns {Augment[]}
 */
export function getAugments(action, createTag = pf1.utils.createTag) {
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
      tag: createTag(conditional.name),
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

/**
 * The generated PP cost formula of an augment.
 * @param {number} cost
 * @param {string} tag
 * @returns {string}
 */
export function chargesFormula(cost, tag) {
  return `${cost} * @augments.${tag}`;
}

/**
 * Whether a `charges` formula is exactly the generated one for this cost and tag (whitespace aside).
 * Only such a formula is hidden in the sheet and rewritten when the cost or name changes.
 * @param {unknown} formula
 * @param {number} cost
 * @param {string} tag
 * @returns {boolean}
 */
export function isGeneratedCharges(formula, cost, tag) {
  if (typeof formula !== "string") return false;
  const strip = (/** @type {string} */ text) => text.replace(/\s+/g, "");
  return strip(formula) === strip(chargesFormula(cost, tag));
}

/**
 * `base`, or `"<base> 2"`, `"<base> 3"`... : the first name whose key is not taken.
 * @param {string} base
 * @param {Set<string>} takenTags
 * @param {(name: string) => string} createTag
 * @returns {string}
 */
export function uniqueAugmentName(base, takenTags, createTag) {
  let name = base;
  for (let n = 2; takenTags.has(createTag(name)); n++) name = `${base} ${n}`;
  return name;
}
