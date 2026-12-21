import { MODULE_ID } from "../const.mjs";
import { getAugments, chargesFormula, isGeneratedCharges, uniqueAugmentName } from "./augments.mjs";

const POWER_TYPE = `${MODULE_ID}.power`;
const SECTION_TEMPLATE = `modules/${MODULE_ID}/templates/action/augment-section.hbs`;

/**
 * Augment editing in PF1's ActionSheet: an "Augments" section at the top of the Conditionals tab.
 *
 * The `renderActionSheet` hook removes PF1's rows for augment conditionals and inserts one card per
 * augment instead. A card's effect rows reuse PF1's input names and `data-action`s, so PF1's form
 * handler saves them and PF1's own actions add, delete and pick damage types. The card's own fields
 * (`data-field`, no `name`) are saved here and kept away from PF1's form.
 *
 * The roll data key (`@augments.<tag>`) comes from the conditional name (see augments.mjs).
 * Renaming re-points the generated `charges` formula; other formulas are left alone. The generated
 * `charges` modifier is hidden; a customized one shows as an ordinary effect with a warning.
 *
 * Deleting a conditional goes through PF1's own handler, so orphaned metadata is removed on the
 * next sheet render (`pruneOrphans`) rather than by wrapping PF1 code. `getAugments()` ignores
 * orphans in the meantime.
 */

/** @returns {Promise<any>} */
export function preloadActionSheetTemplates() {
  return foundry.applications.handlebars.loadTemplates([SECTION_TEMPLATE]);
}

/** Register the hook. Call from `init`. */
export function registerActionSheetHooks() {
  Hooks.on(/** @type {any} */ ("renderActionSheet"), onRenderActionSheet);
}

/** @returns {any} a deletion marker for `update()` */
const deletion = () => foundry.data.operators.ForcedDeletion.create();

/**
 * `renderActionSheet`. Also fires for partial renders: the injection checks for its own markup.
 * @param {any} app PF1 ActionSheet
 * @param {HTMLElement} element
 */
export function onRenderActionSheet(app, element) {
  if (app.item?.type !== POWER_TYPE) return;
  if (!app.isEditable) return;

  pruneOrphans(app.action);
  try {
    injectAugmentSection(app, element);
  } catch (err) {
    console.error(`${MODULE_ID} | Failed to render the augments section`, err);
  }
}

/** Uuids of actions whose orphan prune is in flight; renders landing meanwhile must not repeat it. */
const pruning = new Set();

/**
 * Remove metadata whose conditional is gone.
 * @param {any} action
 */
async function pruneOrphans(action) {
  const stored = action.flags?.[MODULE_ID]?.augments ?? {};
  const orphans = Object.keys(stored).filter((id) => !action.conditionals.has(id));
  if (!orphans.length) return;
  if (pruning.has(action.uuid)) return;

  pruning.add(action.uuid);
  const removals = Object.fromEntries(orphans.map((id) => [id, deletion()]));
  console.log(`${MODULE_ID} | Removing orphaned augment metadata`, orphans);
  try {
    await action.update({ flags: { [MODULE_ID]: { augments: removals } } });
  } catch (error) {
    console.error(`${MODULE_ID} | Failed to remove orphaned augment metadata`, error);
  } finally {
    pruning.delete(action.uuid);
  }
}

/**
 * Replace PF1's rows for augment conditionals with the Augments section. Synchronous: the section
 * must be in place before the hook returns, so the scroll and focus restore below sees it.
 * @param {any} app
 * @param {HTMLElement} element
 */
function injectAugmentSection(app, element) {
  const tab = /** @type {HTMLElement | null} */ (element.querySelector('section.tab[data-tab="conditionals"]'));
  const list = tab?.querySelector("ol.conditionals");
  if (!tab || !list || tab.querySelector(".psionics-augments")) return;

  const action = app.action;
  const augments = getAugments(action);
  for (const augment of augments) list.querySelector(`li.conditional[data-conditional="${augment.id}"]`)?.remove();

  const html = pf1.utils.handlebars.renderCachedTemplate(SECTION_TEMPLATE, sectionContext(action, augments));
  const template = document.createElement("template");
  template.innerHTML = html.trim();
  const section = /** @type {HTMLElement} */ (template.content.firstElementChild);

  section.querySelector('[data-action="psionicsAddAugment"]')?.addEventListener("click", (event) => {
    event.preventDefault();
    addAugment(action).catch((err) => console.error(`${MODULE_ID} | Failed to add augment`, err));
  });
  // Card fields have no `name`; keep their changes away from PF1's form handler. Effect rows bubble.
  section.addEventListener("change", (event) => {
    const input = /** @type {HTMLInputElement} */ (event.target);
    if (!input.dataset?.field) return;
    event.stopPropagation();
    const id = input.closest(".psionics-augment")?.getAttribute("data-conditional");
    if (!id) return;
    onFieldChange(action, id, input).catch((err) => console.error(`${MODULE_ID} | Failed to save augment ${id}`, err));
  });

  list.before(section);
  restoreViewState(app, tab);
  trackViewState(app, tab);
}

/**
 * Per sheet: the Conditionals tab's last scroll position and the last focused card field.
 *
 * Every save re-renders the sheet. Foundry restores scroll and focus before the render hook, when
 * the tab does not hold the section yet (scroll is clamped to the short PF1 list) and card fields
 * have no `name` to find them by. So the section keeps its own record and re-applies it.
 * @type {WeakMap<object, {scrollTop: number, focus: {id: string, field: string, at: number} | null}>}
 */
const viewStates = new WeakMap();

/** A focus older than this was not lost to the re-render (the user moved on); leave it. */
const FOCUS_RESTORE_MS = 2000;

/**
 * @param {any} app
 * @param {HTMLElement} tab
 */
function trackViewState(app, tab) {
  const state = viewStates.get(app) ?? { scrollTop: 0, focus: null };
  viewStates.set(app, state);
  tab.addEventListener("scroll", () => (state.scrollTop = tab.scrollTop), { passive: true });
  tab.addEventListener("focusin", (event) => {
    const input = /** @type {HTMLElement} */ (event.target);
    const id = input.closest(".psionics-augment")?.getAttribute("data-conditional");
    const field = input.dataset?.field;
    state.focus = id && field ? { id, field, at: Date.now() } : null;
  });
}

/**
 * @param {any} app
 * @param {HTMLElement} tab
 */
function restoreViewState(app, tab) {
  const state = viewStates.get(app);
  if (!state) return;
  if (state.scrollTop) tab.scrollTop = state.scrollTop;

  const focus = state.focus;
  const focusLost = !document.activeElement || document.activeElement === document.body;
  if (!focus || !focusLost || Date.now() - focus.at > FOCUS_RESTORE_MS) return;
  const selector = `.psionics-augment[data-conditional="${focus.id}"] [data-field="${focus.field}"]`;
  /** @type {HTMLElement | null} */ (tab.querySelector(selector))?.focus();
}

/**
 * Template data for the section. Effect rows are prepared like PF1's `_prepareConditionalsTab`.
 * @param {any} action
 * @param {import("./augments.mjs").Augment[]} augments
 * @returns {object}
 */
function sectionContext(action, augments) {
  const conditionalTargets = action.getConditionalTargets();
  return {
    conditionalTargets,
    augments: augments.map((augment) => {
      const charges = findCharges(augment);
      const generated = isGeneratedCharges(charges?.formula, augment.cost, augment.tag);
      const modifiers = [...augment.conditional.modifiers]
        .filter((modifier) => !(generated && modifier === charges))
        .map((modifier) => modifierContext(action, augment.id, modifier, conditionalTargets));

      return {
        id: augment.id,
        name: augment.conditional.name,
        key: augment.tag,
        cost: augment.cost,
        maxUses: augment.maxUses,
        requiresFocus: augment.requiresFocus,
        effectNotes: augment.effectNotes.join("\n"),
        footerNotes: augment.footerNotes.join("\n"),
        modifiers,
        formulaWarning: !!charges && !generated,
        duplicate: augments.some((other) => other.id !== augment.id && other.tag === augment.tag),
      };
    }),
  };
}

/**
 * One effect row, as PF1's `_prepareConditionalsTab` prepares it.
 * @param {any} action
 * @param {string} conditionalId
 * @param {any} modifier PF1 ConditionalModifier
 * @param {Record<string, any>} targets
 * @returns {object}
 */
function modifierContext(action, conditionalId, modifier, targets) {
  const targetEntry = targets[modifier.target];
  return {
    ...modifier,
    _id: modifier.id,
    _path: `conditionals.${conditionalId}.modifiers.${modifier.id}`,
    targetEntry,
    subTargets: targetEntry?.choices,
    choices: {
      modifierTypes: action.getConditionalModifierTypes(modifier.target),
      critical: action.getConditionalCritical(modifier.target),
    },
    damage: new pf1.models.action.DamagePartModel({ types: modifier.damageType }),
  };
}

/**
 * Create a conditional with metadata and a `charges` modifier.
 * @param {any} action
 */
export async function addAugment(action) {
  const takenTags = new Set(getAugments(action).map((augment) => augment.tag));
  const name = uniqueAugmentName(game.i18n.localize("PF1-Psionics.Augments.New"), takenTags, pf1.utils.createTag);
  const tag = pf1.utils.createTag(name);
  const id = foundry.utils.randomID(16);
  const modifierId = foundry.utils.randomID(16);
  console.log(`${MODULE_ID} | New augment ${id} (@augments.${tag}) on action ${action.id}`);

  await action.update({
    conditionals: {
      [id]: {
        _id: id,
        name,
        modifiers: { [modifierId]: { _id: modifierId, target: "charges", formula: chargesFormula(1, tag) } },
      },
    },
    flags: {
      [MODULE_ID]: {
        augments: { [id]: { cost: 1, maxUses: null, requiresFocus: false, effectNotes: [], footerNotes: [] } },
      },
    },
  });
}

/**
 * Save one card field.
 * @param {any} action
 * @param {string} id Conditional id
 * @param {HTMLInputElement | HTMLTextAreaElement} input
 */
async function onFieldChange(action, id, input) {
  const field = input.dataset.field;
  const augment = getAugments(action).find((entry) => entry.id === id);
  if (!field || !augment) return;

  if (field === "name") return rename(action, augment, input);

  /** @type {Record<string, any>} */
  const meta = {};
  const update = {};
  switch (field) {
    case "cost": {
      const cost = Math.max(0, Math.floor(Number(input.value)) || 0);
      meta.cost = cost;
      Object.assign(update, chargesUpdate(action, augment, cost));
      break;
    }
    case "maxUses":
      meta.maxUses = Number(input.value) > 0 ? Math.floor(Number(input.value)) : null;
      break;
    case "requiresFocus":
      meta.requiresFocus = /** @type {HTMLInputElement} */ (input).checked;
      break;
    case "effectNotes":
    case "footerNotes":
      meta[field] = splitLines(input.value);
      break;
    default:
      return;
  }

  await action.update({ ...update, flags: { [MODULE_ID]: { augments: { [id]: meta } } } });
}

/**
 * Rename an augment: its key follows the name. The generated `charges` formula is re-pointed at the
 * new key; other formulas that use the old key are left alone. A name without a key is refused.
 * @param {any} action
 * @param {import("./augments.mjs").Augment} augment
 * @param {HTMLInputElement | HTMLTextAreaElement} input
 */
async function rename(action, augment, input) {
  const name = input.value.trim();
  const tag = pf1.utils.createTag(name);
  if (!tag) {
    console.log(`${MODULE_ID} | Augment ${augment.id}: name "${name}" gives no key, rename refused`);
    ui.notifications.warn(game.i18n.localize("PF1-Psionics.Augments.Warning.NoKey"));
    input.value = augment.conditional.name;
    return;
  }

  /** @type {Record<string, any>} */
  const conditional = { name };
  const charges = findCharges(augment);
  if (charges && isGeneratedCharges(charges.formula, augment.cost, augment.tag)) {
    conditional.modifiers = { [charges.id]: { formula: chargesFormula(augment.cost, tag) } };
  }
  console.log(`${MODULE_ID} | Augment ${augment.id}: @augments.${augment.tag} -> @augments.${tag}`);
  await action.update({ conditionals: { [augment.id]: conditional } });
}

/**
 * The first `charges` modifier of an augment's conditional.
 * @param {import("./augments.mjs").Augment} augment
 * @returns {any}
 */
function findCharges(augment) {
  return [...augment.conditional.modifiers].find((modifier) => modifier.target === "charges");
}

/**
 * The conditional update for a new cost. Only the generated formula (`chargesFormula`) is rewritten;
 * a customized formula is left alone (the panel warns about it). A conditional without a `charges`
 * modifier gets one.
 * @param {any} action
 * @param {import("./augments.mjs").Augment} augment
 * @param {number} cost
 * @returns {object}
 */
function chargesUpdate(action, augment, cost) {
  const charges = findCharges(augment);
  if (!charges) {
    const modifierId = foundry.utils.randomID(16);
    const modifier = { _id: modifierId, target: "charges", formula: chargesFormula(cost, augment.tag) };
    return { conditionals: { [augment.id]: { modifiers: { [modifierId]: modifier } } } };
  }

  if (!isGeneratedCharges(charges.formula, augment.cost, augment.tag)) return {};
  const formula = chargesFormula(cost, augment.tag);
  return { conditionals: { [augment.id]: { modifiers: { [charges.id]: { formula } } } } };
}

/**
 * @param {string} text
 * @returns {string[]}
 */
function splitLines(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}
