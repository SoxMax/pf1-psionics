import { MODULE_ID } from "../const.mjs";
import { getAugments } from "./augments.mjs";
import { getUseState, setAugmentCount, setPowerPointOffset } from "./action-use.mjs";

/**
 * Action dialog additions for powers: one counter per augment, and a power point offset.
 *
 * PF1 renders a checkbox for every conditional and re-renders the `main` part on every form
 * change, which replaces our nodes. `renderActionDialog` fires on each (partial) render, so the
 * nodes are rebuilt every time from the use's state (`@augments.<tag>`, the stored offset).
 */

const POWER_TYPE = `${MODULE_ID}.power`;
const COUNTER_TEMPLATE = `modules/${MODULE_ID}/templates/action/augment-counter.hbs`;

/**
 * Load the counter template into Handlebars' cache (`renderCachedTemplate` is synchronous).
 * Call from `init`.
 * @returns {Promise<any>}
 */
export function preloadActionDialogTemplates() {
  return foundry.applications.handlebars.loadTemplates([COUNTER_TEMPLATE]);
}

/**
 * `renderActionDialog`
 * @param {any} app PF1 ActionDialog
 * @param {HTMLElement} element
 */
export function onRenderActionDialog(app, element) {
  if (app.item?.type !== POWER_TYPE) return;
  if (!getUseState(app.actionUse)?.initialized) return;
  injectAugmentCounters(app, element);
  injectPowerPointOffset(app, element);
}

/**
 * Replace each augment conditional's checkbox with a number input.
 *
 * The input keeps the checkbox's name, `conditionals.<id>`, because PF1 enables conditionals
 * from the form data at submit (`_onResolveAttack` merges it into `shared.config`, then
 * `applyConfig()` builds the enabled list from `config.conditionals`), not from
 * `app.conditionals`.
 *
 * FRAGILE: this puts a number (the count) in `config.conditionals[id]` where PF1 expects a
 * boolean. It works only because PF1 v12.0 `applyConfig()` does a truthy check
 * (`if (enabled)`, action-use.mjs ~542-547), so a count > 0 enables the conditional and 0 does
 * not. Re-check on PF1 updates; the `pf1-psionics.augments` Quench batch covers it.
 *
 * The input has no `conditional` class: PF1's `_onToggleConditional` would set
 * `enabled = checked`, which is false for a number input.
 * @param {any} app
 * @param {HTMLElement} element
 */
function injectAugmentCounters(app, element) {
  const rollData = app.rollData; // the same object as `shared.rollData`
  let previewChanged = false;
  for (const augment of getAugments(app.action)) {
    const checkbox = element.querySelector(`input[type="checkbox"][name="conditionals.${augment.id}"]`);
    if (!checkbox) continue; // part not re-rendered: the counter is still there

    // Keep PF1's attack-bonus preview in line with the counter, also for `default: true` conditionals
    const count = rollData.augments?.[augment.tag] ?? 0;
    const enabled = count > 0;
    if (app.conditionals[augment.id].enabled !== enabled) {
      app.conditionals[augment.id].enabled = enabled;
      previewChanged = true;
    }

    const html = pf1.utils.handlebars.renderCachedTemplate(COUNTER_TEMPLATE, {
      id: augment.id,
      tag: augment.tag,
      name: augment.conditional.name || augment.id,
      count,
      maxUses: augment.maxUses,
      hint: augmentHint(augment),
    });
    const template = document.createElement("template");
    template.innerHTML = html.trim();
    const counter = /** @type {HTMLElement} */ (template.content.firstElementChild);

    const label = checkbox.closest("label") ?? checkbox;
    label.replaceWith(counter);

    const input = /** @type {HTMLInputElement} */ (counter.querySelector("input"));
    // Runs before PF1's form change handler (target phase vs. bubbling), which then re-renders
    // `main` and refreshes the attack bonus preview with the updated state.
    input.addEventListener("change", () => {
      const newCount = setAugmentCount(app.actionUse, augment.id, input.valueAsNumber);
      input.value = String(newCount);
      app.conditionals[augment.id].enabled = newCount > 0;
    });
  }

  // PF1 computed the preview before this render (only differs for `default: true` augments on the
  // first render). Refresh it and render `main` once more; the next pass changes nothing.
  if (previewChanged) {
    app._refreshAttackBonuses();
    app.render({ parts: ["main"] });
  }
}

/**
 * "1 PP each, max 4, focus"
 * @param {import("./augments.mjs").Augment} augment
 * @returns {string}
 */
function augmentHint(augment) {
  const parts = [game.i18n.format("PF1-Psionics.Augments.CostEach", { cost: augment.cost })];
  if (augment.maxUses) parts.push(game.i18n.format("PF1-Psionics.Augments.MaxShort", { max: augment.maxUses }));
  if (augment.requiresFocus) parts.push(game.i18n.localize("PF1-Psionics.Augments.FocusShort"));
  return parts.join(", ");
}

/**
 * Add the power point offset input after the option groups.
 * @param {any} app
 * @param {HTMLElement} element
 */
function injectPowerPointOffset(app, element) {
  if (element.querySelector("input.psionics-pp-offset")) return;
  const anchor = element.querySelector(".flag-groups");
  if (!anchor) return;

  const state = getUseState(app.actionUse);
  const id = `${app.id}-psionics-ppOffset`;
  const group = document.createElement("div");
  group.classList.add("form-group");
  group.innerHTML = `
    <label for="${id}">${game.i18n.localize("PF1-Psionics.PowerPoints.Offset")}</label>
    <div class="form-fields">
      <i class="fa-solid fa-brain fa-fw" inert></i>
      <input id="${id}" class="psionics-pp-offset" type="number" step="1" value="${state.ppOffset}">
    </div>`;
  anchor.after(group);

  const input = /** @type {HTMLInputElement} */ (group.querySelector("input"));
  input.addEventListener("change", () => {
    input.value = String(setPowerPointOffset(app.actionUse, input.valueAsNumber));
  });
}

/** Register the dialog hook. Call from `init`. */
export function registerActionDialogHooks() {
  Hooks.on(/** @type {any} */ ("renderActionDialog"), onRenderActionDialog);
}
