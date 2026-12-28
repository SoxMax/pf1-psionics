import { MODULE_ID } from "../const.mjs";

const MANIFESTER_TYPE = `${MODULE_ID}.manifester`;
const SECTION_TEMPLATE = `modules/${MODULE_ID}/templates/class/manifesting.hbs`;

/**
 * Manifesting summary on PF1's class sheet, directly under its Spellcasting configuration.
 *
 * PF1's casting fields describe spellcasting; a psionic class keeps its manifesting on a
 * manifester item linked from `links.supplements`. This section reads those items and shows
 * progression, ability and talents. It is read-only: edit the manifester item itself.
 */

/** @returns {Promise<any>} */
export function preloadClassSheetTemplates() {
  return foundry.applications.handlebars.loadTemplates([SECTION_TEMPLATE]);
}

/** Register the hook. Call from `init`. */
export function registerClassSheetHooks() {
  Hooks.on(/** @type {any} */ ("renderClassSheetPF"), onRenderClassSheet);
}

/**
 * `renderClassSheetPF`. Also fires for partial renders: the injection checks for its own markup.
 * @param {any} app PF1 ClassSheetPF
 * @param {HTMLElement} element
 */
function onRenderClassSheet(app, element) {
  injectManifesting(app, element)
    .catch((err) => console.error(`${MODULE_ID} | Failed to render the manifesting section`, err));
}

/**
 * The manifester items among a class's linked supplements.
 * @param {any} classItem
 * @returns {Promise<any[]>}
 */
async function linkedManifesters(classItem) {
  const supplements = classItem.system.links?.supplements ?? [];
  const items = await Promise.all(supplements.map((link) => fromUuid(link.uuid)));
  return items.filter((item) => item?.type === MANIFESTER_TYPE);
}

/** @param {any} manifester */
function manifesterContext(manifester) {
  const { ability, progression, talents } = manifester.system;
  return {
    link: manifester.toAnchor?.({ name: manifester.name }).outerHTML ?? manifester.name,
    progression: game.i18n.localize(`PF1-Psionics.Manifester.Progressions.${progression}`),
    ability: pf1.config.abilities[ability] ?? ability,
    talents: game.i18n.localize(talents ? "Yes" : "No"),
  };
}

/**
 * @param {any} app
 * @param {HTMLElement} element
 */
async function injectManifesting(app, element) {
  const tab = element.querySelector('section.tab[data-tab="details"]');
  if (!tab || tab.querySelector(".psionics-manifesting")) return;

  const manifesters = await linkedManifesters(app.item);
  if (!manifesters.length) return;

  // The sheet may have re-rendered while the links resolved
  if (!tab.isConnected || tab.querySelector(".psionics-manifesting")) return;

  const context = { manifesters: manifesters.map(manifesterContext) };
  const html = await foundry.applications.handlebars.renderTemplate(SECTION_TEMPLATE, context);
  // Directly under PF1's Spellcasting block, which ends with its utility buttons
  const spellcastingEnd = tab.querySelector(".utility-buttons");
  if (spellcastingEnd) spellcastingEnd.insertAdjacentHTML("afterend", html);
  else tab.insertAdjacentHTML("beforeend", html);
}
