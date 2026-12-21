import { MODULE_ID } from "../const.mjs";
import { getAugments } from "./augments.mjs";
import { getUseState, setAugmentCount, setPowerPointOffset, setLevelOffset } from "./action-use.mjs";

/**
 * Action dialog additions for powers: one counter per augment, a power point offset, and PF1's own
 * spell options (manifester/power level offset, concentration and caster level check flags).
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
  bindLevelOffsets(app, element);
  relabelSpellOptions(element);
  showPowerPointTotal(app, element).catch((err) => console.error(`${MODULE_ID} | Failed to show the PP total`, err));
}

/**
 * The PP the use will cost, as PF1 will charge it after the dialog (`prepareChargeCost` after
 * `handleConditionals`): the action's charge cost + `chargeCostBonus` (base + PP offset) + the
 * `charges` modifiers of the enabled conditionals, augments with their current counts. A preview:
 * a cost override set later (`shared.cost`, e.g. by a script call) is not known here.
 * @param {any} app PF1 ActionDialog
 * @returns {Promise<number>}
 */
export async function previewPowerPointCost(app) {
  const rollData = app.rollData;
  const baseRoll = await app.action.getChargeCost({ rollData });
  let cost = (baseRoll?.total ?? 0) + (rollData.chargeCostBonus ?? 0);
  for (const { enabled, conditional } of Object.values(app.conditionals)) {
    if (!enabled) continue;
    for (const modifier of conditional.modifiers) {
      if (modifier.target !== "charges") continue;
      cost += RollPF.safeRollSync(modifier.formula, rollData).total ?? 0;
    }
  }
  return Math.max(0, cost);
}

/**
 * "Total: 5 PP (12 available)" under the PP offset input, refreshed on every render (PF1
 * re-renders `main` after each input change). Marked `over` when the use would be refused: more
 * than the available PP or than the manifester level.
 * @param {any} app
 * @param {HTMLElement} element
 */
async function showPowerPointTotal(app, element) {
  if (app.item.system.atWill) return;
  const anchor = element.querySelector("input.psionics-pp-offset")?.closest(".form-group");
  if (!anchor) return;

  const cost = await previewPowerPointCost(app);
  const available = app.actor?.psionics?.powerPoints.available ?? 0;
  const manifesterLevel = app.rollData.cl ?? 0;

  let line = /** @type {HTMLElement | null} */ (element.querySelector(".psionics-pp-total"));
  if (!line) {
    line = document.createElement("p");
    line.classList.add("psionics-pp-total");
    anchor.after(line);
  }
  line.textContent = game.i18n.format("PF1-Psionics.PowerPoints.Total", { cost, available });
  line.classList.toggle("over", cost > available || cost > manifesterLevel);
}

/**
 * PF1's spell options (shown for powers by the `_prepareContext` wrapper) in psionic terms.
 * @param {HTMLElement} element
 */
function relabelSpellOptions(element) {
  const setText = (/** @type {Element | null} */ node, /** @type {string} */ key) => {
    if (node) node.textContent = game.i18n.localize(key);
  };
  setText(element.querySelector('label[for$="config.clOffset"]'), "PF1-Psionics.ManifesterLevelOffset");
  setText(element.querySelector('label[for$="config.slOffset"]'), "PF1-Psionics.PowerLevelOffset");
  setText(element.querySelector('input[name="config.clCheck"] + .label'), "PF1-Psionics.ManifesterLevelCheck");
}

/**
 * Make PF1's CL / SL offset inputs (shown for powers by the `_prepareContext` wrapper) change the
 * use's roll data through `setLevelOffset` (see there for why PF1's own handler does not).
 * The listener runs before PF1's form change handler, which then re-renders `main` from
 * `shared.config`, so the inputs keep their values.
 * @param {any} app
 * @param {HTMLElement} element
 */
function bindLevelOffsets(app, element) {
  for (const kind of /** @type {const} */ (["cl", "sl"])) {
    const input = /** @type {HTMLInputElement | null} */ (element.querySelector(`input[name="config.${kind}Offset"]`));
    if (!input || input.dataset.psionicsBound) continue;
    input.dataset.psionicsBound = "true";
    input.addEventListener("change", () => {
      input.value = String(setLevelOffset(app.actionUse, kind, input.valueAsNumber));
    });
  }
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
  for (const augment of getAugments(app.action)) {
    const checkbox = element.querySelector(`input[type="checkbox"][name="conditionals.${augment.id}"]`);
    if (!checkbox || checkbox.closest(".psionics-augment")) continue; // part not re-rendered: the counter is still there

    const count = rollData.augments?.[augment.tag] ?? 0;

    const html = pf1.utils.handlebars.renderCachedTemplate(COUNTER_TEMPLATE, {
      id: augment.id,
      inputId: `${app.id}-augment-${augment.id}`,
      tag: augment.tag,
      name: augment.conditional.name || augment.id,
      count,
      maxUses: augment.maxUses,
      isToggle: augment.maxUses === 1,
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
      const requested = input.type === "checkbox" ? Number(input.checked) : input.valueAsNumber;
      const newCount = setAugmentCount(app.actionUse, augment.id, requested);
      if (input.type === "checkbox") input.checked = newCount > 0;
      else input.value = String(newCount);
      app.conditionals[augment.id].enabled = newCount > 0;
    });

    // The +/- buttons only change the input and fire its change event; the handler above does the rest.
    for (const button of Array.from(counter.querySelectorAll("button[data-step]"))) {
      button.addEventListener("click", (event) => {
        event.preventDefault();
        const step = Number(/** @type {HTMLElement} */ (button).dataset.step);
        input.value = String((input.valueAsNumber || 0) + step);
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
  }
}

/**
 * "1 PP each, focus"
 * @param {import("./augments.mjs").Augment} augment
 * @returns {string}
 */
function augmentHint(augment) {
  const costKey = augment.maxUses === 1 ? "CostOnce" : "CostEach";
  const parts = [game.i18n.format(`PF1-Psionics.Augments.${costKey}`, { cost: augment.cost })];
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

/**
 * Register the dialog hook and the `_prepareContext` wrapper. Call from `init`.
 *
 * libWrapper justification: PF1's action dialog shows its CL offset, SL offset, concentration and
 * caster level check options only when `context.isSpell` (`item.type === "spell"`, set in
 * `ActionDialog#_prepareContext`; template `apps/action-dialog.hbs`). No hook runs between building
 * that context and rendering, and `renderActionDialog` could only re-create PF1's markup by hand.
 * The WRAPPER sets `isSpell` for powers only, so PF1's own template, form handling and
 * `shared.config` flags (`concentration`, `clCheck`) serve powers too; everything else is
 * returned untouched.
 */
export function registerActionDialogHooks() {
  Hooks.on(/** @type {any} */ ("renderActionDialog"), onRenderActionDialog);

  libWrapper.register(
    MODULE_ID,
    "pf1.applications.ActionDialog.prototype._prepareContext",
    async function (/** @type {any} */ wrapped, /** @type {any[]} */ ...args) {
      const context = await wrapped(...args);
      if (this.item?.type === POWER_TYPE) context.isSpell = true;
      return context;
    },
    "WRAPPER",
  );
}
