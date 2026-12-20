/**
 * Display names for the class tags in a power's `learnedAt.class`.
 *
 * Many tags are not classes in any compendium PF1 indexes: psion disciplines (`kineticist`),
 * archetypes (`giftedBlade`) and our own classes (PF1's class cache skips our mixed classes pack).
 * Those get a name made from the tag, so the list reads consistently.
 */

/**
 * `psychicWarrior` -> `Psychic Warrior`, `psion` -> `Psion`.
 * @param {string} tag
 * @returns {string}
 */
export function humanizeTag(tag) {
  const words = String(tag).replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[\s_-]+/);
  return words
    .filter((word) => word.length > 0)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * The class name from PF1's class cache, else the humanized tag.
 * @param {string} tag
 * @returns {string}
 */
export function classLabel(tag) {
  const cached = pf1.utils.packs.classes?.[tag];
  return cached || humanizeTag(tag);
}
