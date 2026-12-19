import { MODULE_ID } from "../const.mjs";
import { getAugments } from "./augments.mjs";

const POWER_TYPE = `${MODULE_ID}.power`;
const PANEL_TEMPLATE = `modules/${MODULE_ID}/templates/action/augment-panel.hbs`;

/**
 * Augment editing in PF1's ActionSheet (Conditionals tab).
 *
 * Every augment conditional on a power gets a panel with its psionic metadata. "New Augment" creates
 * the conditional, its metadata and its `charges` modifier in one `action.update()`.
 *
 * Tag strategy: the roll data key (`@augments.<tag>`) is stored in the metadata at creation, so
 * renaming the conditional never breaks the formulas that mention it. Tags are made unique at
 * creation; hand-edited duplicates get a warning in the panel.
 *
 * Deleting a conditional goes through PF1's own handler, so orphaned metadata is removed on the
 * next sheet render (`pruneOrphans`) rather than by wrapping PF1 code. `getAugments()` ignores
 * orphans in the meantime.
 */

/** @returns {Promise<any>} */
export function preloadActionSheetTemplates() {
  return foundry.applications.handlebars.loadTemplates([PANEL_TEMPLATE]);
}

/** Register the hook. Call from `init`. */
export function registerActionSheetHooks() {
  Hooks.on(/** @type {any} */ ("renderActionSheet"), onRenderActionSheet);
}

/** @returns {any} a deletion marker for `update()` */
const deletion = () => foundry.data.operators.ForcedDeletion.create();

/**
 * `renderActionSheet`. Also fires for partial renders: every injection checks for its own markup.
 * @param {any} app PF1 ActionSheet
 * @param {HTMLElement} element
 */
export function onRenderActionSheet(app, element) {
  if (app.item?.type !== POWER_TYPE) return;
  if (!app.isEditable) return;

  pruneOrphans(app.action);
  injectNewAugmentButton(app, element);
  injectPanels(app, element).catch((err) => console.error(`${MODULE_ID} | Failed to render augment panels`, err));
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
 * @param {any} app
 * @param {HTMLElement} element
 */
function injectNewAugmentButton(app, element) {
  if (element.querySelector('[data-action="psionicsAddAugment"]')) return;
  const addConditional = element.querySelector(".add-conditional")?.closest("li");
  if (!addConditional) return;

  const item = document.createElement("li");
  item.classList.add("conditional", "flexrow");
  item.innerHTML = `<a class="conditional-control" data-action="psionicsAddAugment">
    <i class="fa-solid fa-brain fa-fw" inert></i> ${game.i18n.localize("PF1-Psionics.Augments.New")}</a>`;
  item.querySelector("a")?.addEventListener("click", (event) => {
    event.preventDefault();
    addAugment(app.action).catch((err) => console.error(`${MODULE_ID} | Failed to add augment`, err));
  });
  addConditional.before(item);
}

/**
 * @param {any} app
 * @param {HTMLElement} element
 */
async function injectPanels(app, element) {
  const augments = getAugments(app.action);
  for (const augment of augments) {
    const row = element.querySelector(`li.conditional[data-conditional="${augment.id}"]`);
    if (!row || row.querySelector(".psionics-augment-panel")) continue;

    const duplicate = augments.some((other) => other.id !== augment.id && other.tag === augment.tag);
    const html = await foundry.applications.handlebars.renderTemplate(PANEL_TEMPLATE, {
      id: augment.id,
      tag: augment.tag,
      cost: augment.cost,
      maxUses: augment.maxUses,
      requiresFocus: augment.requiresFocus,
      effectNotes: augment.effectNotes.join("\n"),
      footerNotes: augment.footerNotes.join("\n"),
      duplicate,
      formulaMismatch: !chargesFormulaMatches(augment),
    });
    if (row.querySelector(".psionics-augment-panel")) continue; // a concurrent render got there first

    const template = document.createElement("template");
    template.innerHTML = html.trim();
    const panel = /** @type {HTMLElement} */ (template.content.firstElementChild);
    // The panel's inputs have no `name`: the sheet's form handler must not see them
    panel.addEventListener("change", (event) => {
      event.stopPropagation();
      onPanelChange(app.action, augment.id, /** @type {HTMLInputElement} */ (event.target))
        .catch((err) => console.error(`${MODULE_ID} | Failed to save augment ${augment.id}`, err));
    });
    row.append(panel);
  }
}

/**
 * Create a conditional with metadata and a `charges` modifier.
 * @param {any} action
 */
export async function addAugment(action) {
  const tag = uniqueTag(action, game.i18n.localize("PF1-Psionics.Augments.New"));
  const id = foundry.utils.randomID(16);
  const modifierId = foundry.utils.randomID(16);
  console.log(`${MODULE_ID} | New augment ${id} (@augments.${tag}) on action ${action.id}`);

  await action.update({
    conditionals: {
      [id]: {
        _id: id,
        name: game.i18n.localize("PF1-Psionics.Augments.New"),
        modifiers: { [modifierId]: { _id: modifierId, target: "charges", formula: chargesFormula(1, tag) } },
      },
    },
    flags: {
      [MODULE_ID]: {
        augments: { [id]: { cost: 1, maxUses: null, requiresFocus: false, effectNotes: [], footerNotes: [], tag } },
      },
    },
  });
}

/**
 * @param {number} cost
 * @param {string} tag
 * @returns {string}
 */
export function chargesFormula(cost, tag) {
  return `${cost} * @augments.${tag}`;
}

/**
 * A tag from `name` that no augment of the action uses yet.
 * @param {any} action
 * @param {string} name
 * @returns {string}
 */
function uniqueTag(action, name) {
  const taken = new Set(getAugments(action).map((augment) => augment.tag));
  const base = pf1.utils.createTag(name);
  let tag = base;
  for (let n = 2; taken.has(tag); n++) tag = `${base}${n}`;
  return tag;
}

/**
 * Save one panel field.
 * @param {any} action
 * @param {string} id Conditional id
 * @param {HTMLInputElement | HTMLTextAreaElement} input
 */
async function onPanelChange(action, id, input) {
  const field = input.dataset.field;
  const augment = getAugments(action).find((entry) => entry.id === id);
  if (!field || !augment) return;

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

  // Pin the tag so a metadata entry made without one keeps its roll data key
  meta.tag = augment.tag;
  await action.update({ ...update, flags: { [MODULE_ID]: { augments: { [id]: meta } } } });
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
 * Whether the charges formula is exactly "cost * augments.tag" in chargesFormula form (whitespace aside).
 * @param {import("./augments.mjs").Augment} augment
 * @returns {boolean}
 */
export function chargesFormulaMatches(augment) {
  const formula = findCharges(augment)?.formula;
  if (typeof formula !== "string") return false;
  const strip = (/** @type {string} */ text) => text.replace(/\s+/g, "");
  return strip(formula) === strip(chargesFormula(augment.cost, augment.tag));
}

/**
 * The conditional update for a new cost. Only a formula still in the generated shape
 * "number * augments.tag" (see chargesFormula) gets its number replaced; a customized formula is left alone (the
 * panel warns about it). A conditional without a `charges` modifier gets one.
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

  const tag = augment.tag.replace(/[^\w]/g, "\\$&");
  const generated = new RegExp(`^(\\s*)\\d+(?:\\.\\d+)?(\\s*\\*\\s*@augments\\.${tag}\\s*)$`);
  const formula = String(charges.formula ?? "");
  if (!generated.test(formula)) return {};
  const replaced = formula.replace(generated, `$1${cost}$2`);
  return { conditionals: { [augment.id]: { modifiers: { [charges.id]: { formula: replaced } } } } };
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
