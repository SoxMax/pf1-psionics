import { MODULE_ID } from "../const.mjs";
import { getAugments, augmentTotals, clampAugmentCount } from "./augments.mjs";

/**
 * Augments, power point offset and psionic focus during a power's action use.
 *
 * Augments are PF1 conditionals, so PF1's own `handleConditionals()` applies their modifiers
 * (damage, DC, the `charges` cost modifier...). This file only keeps the counts in roll data
 * (`@augments.<tag>`), checks the rules and adds the notes. The one ActionUse wrapper replaces
 * PF1's "insufficient charges" refusal with a power point one (see `registerActionUseHooks`).
 *
 * @typedef {object} UseState Per-use state, `actionUse.shared["pf1-psionics"]`
 * @property {boolean} initialized Set at `pf1.action.init`; marks the post-dialog configure call
 * @property {boolean} configured The post-dialog configure call has run
 * @property {number} chargeCostBonusBase `rollData.chargeCostBonus` at init, for the PP offset
 * @property {number} ppOffset PP offset chosen in the dialog
 * @property {number} clBase `rollData.cl` at init, for the manifester level offset
 * @property {number} slBase `rollData.sl` at init, for the power level offset
 * @property {boolean} focusRequired A used augment requires focus (checked at configure)
 * @property {Promise<boolean> | null} focusExpended Pending focus update, once focus is expended
 */

const POWER_TYPE = `${MODULE_ID}.power`;

/**
 * @param {any} actionUse
 * @returns {UseState | undefined} undefined when the use is not a power's, or not initialized yet
 */
export function getUseState(actionUse) {
  return actionUse?.shared?.[MODULE_ID];
}

/**
 * Augment counts by tag, from roll data.
 * @param {any} actionUse
 * @returns {Record<string, number>}
 */
export function getAugmentCounts(actionUse) {
  return { ...(actionUse.shared.rollData?.augments ?? {}) };
}

/**
 * Set an augment's count for this use. The action dialog's counter calls this, and so can
 * macros or tests at `pf1.action.init` when the dialog is skipped.
 *
 * Sets `@augments.<tag>` and `@augment.totalCost`, and enables the conditional in
 * `shared.config.conditionals` (count > 0 is truthy, see `injectAugmentCounters`). When the
 * config has no conditionals yet, it is first filled with the conditional defaults, which is
 * what PF1 would have used when skipping the dialog.
 *
 * @param {any} actionUse PF1 ActionUse
 * @param {string} conditionalId
 * @param {number} count Clamped to 0..maxUses
 * @returns {number} The count that was set
 */
export function setAugmentCount(actionUse, conditionalId, count) {
  const augments = getAugments(actionUse.action);
  const augment = augments.find((a) => a.id === conditionalId);
  if (!augment) throw new Error(`No augment with conditional id "${conditionalId}"`);

  const { rollData, config } = actionUse.shared;
  const clamped = clampAugmentCount(count, augment.maxUses);
  rollData.augments ??= {};
  rollData.augments[augment.tag] = clamped;
  rollData.augment ??= {};
  rollData.augment.totalCost = augmentTotals(augments, rollData.augments).totalCost;

  if (!config.conditionals) {
    config.conditionals = {};
    for (const conditional of actionUse.action.conditionals) {
      config.conditionals[conditional.id] = conditional.default === true;
    }
  }
  config.conditionals[conditionalId] = clamped;

  return clamped;
}

/**
 * Set the power point offset for this use: `chargeCostBonus` = init-time base + offset.
 * Assigned, never added, so repeated changes and re-renders do not stack. PF1's
 * `handleConditionals()` adds the augment `charges` modifiers on top later.
 * @param {any} actionUse PF1 ActionUse
 * @param {number} offset Whole number
 * @returns {number} The offset that was set
 */
export function setPowerPointOffset(actionUse, offset) {
  const state = getUseState(actionUse);
  if (!state) throw new Error("Not a power use, or not initialized");
  const value = Math.trunc(Number(offset)) || 0;
  state.ppOffset = value;
  actionUse.shared.rollData.chargeCostBonus = state.chargeCostBonusBase + value;
  return value;
}

/**
 * Set the manifester level (`"cl"`) or power level (`"sl"`) offset for this use:
 * `rollData.cl|sl` = init-time base + offset, and `shared.config.clOffset|slOffset` = offset (what
 * PF1's dialog inputs show). Assigned, never added, so repeated changes do not stack.
 *
 * PF1 v12.0's dialog names these inputs `config.clOffset` / `config.slOffset` but its change
 * handler only recognises `clOffset` / `slOffset`, so it never applies them (spells included).
 * The action dialog hook calls this instead; it is idempotent if PF1 later applies them too.
 * @param {any} actionUse PF1 ActionUse
 * @param {"cl"|"sl"} kind
 * @param {number} offset Whole number
 * @returns {number} The offset that was set
 */
export function setLevelOffset(actionUse, kind, offset) {
  const state = getUseState(actionUse);
  if (!state) throw new Error("Not a power use, or not initialized");
  const value = Math.trunc(Number(offset)) || 0;
  const base = kind === "cl" ? state.clBase : state.slBase;
  actionUse.shared.config[`${kind}Offset`] = value;
  actionUse.shared.rollData[kind] = base + value;
  return value;
}

/**
 * `pf1.action.init`: seed roll data so formulas referencing augments never fail, and mark the use.
 * @param {any} actionUse
 */
export function onActionInit(actionUse) {
  if (actionUse.item?.type !== POWER_TYPE) return;
  const rollData = actionUse.shared.rollData;

  rollData.augments = {};
  for (const augment of getAugments(actionUse.action)) rollData.augments[augment.tag] = 0;
  rollData.augment = { totalCost: 0 };

  /** @type {UseState} */
  const state = {
    initialized: true,
    configured: false,
    chargeCostBonusBase: rollData.chargeCostBonus ?? 0,
    ppOffset: 0,
    clBase: rollData.cl ?? 0,
    slBase: rollData.sl ?? 0,
    focusRequired: false,
    focusExpended: null,
  };
  actionUse.shared[MODULE_ID] = state;
}

/**
 * `pf1.action.configure`. PF1 fires this hook twice per use: first from the ActionUse
 * constructor (`_configure()`, before `pf1.action.init`, roll data and the dialog), then as a
 * vetoable `Hooks.call` late in `process()`, after conditionals and the charge cost. Only the
 * second call has the init mark; the first is ignored. `configured` guards against a repeat.
 *
 * Refuses the use when the PP cost exceeds the manifester level, or a used augment requires
 * focus the actor does not have. Otherwise adds the used augments' notes. Focus itself is
 * expended at `pf1.action.finished`: a later listener or script call can still cancel the use.
 * @param {any} actionUse
 * @returns {boolean | void} false to refuse the use
 */
export function onActionConfigure(actionUse) {
  const state = getUseState(actionUse);
  if (!state?.initialized || state.configured) return;
  state.configured = true;

  const { rollData } = actionUse.shared;
  const augments = getAugments(actionUse.action);
  const counts = rollData.augments ?? {};
  const totals = augmentTotals(augments, counts);
  rollData.augment = { ...rollData.augment, totalCost: totals.totalCost };

  // A negative PP offset must not make the use restore points: PF1 spends `-chargeCost`.
  if (rollData.chargeCost < 0) rollData.chargeCost = 0;

  const chargeCost = rollData.chargeCost ?? 0;
  const manifesterLevel = rollData.cl ?? 0;
  if (chargeCost > manifesterLevel) {
    console.debug(`${MODULE_ID} | Refused: cost ${chargeCost} PP > manifester level ${manifesterLevel}`);
    ui.notifications.error("PF1-Psionics.Error.PowerCostTooHigh", { localize: true });
    return false;
  }

  if (totals.focusRequired) {
    const hasFocus = actionUse.actor?.psionics?.focus?.canExpend() === true;
    if (!hasFocus) {
      console.debug(`${MODULE_ID} | Refused: augment requires psionic focus`);
      ui.notifications.error("PF1-Psionics.Error.NotEnoughFocus", { localize: true });
      return false;
    }
    state.focusRequired = true;
  }

  addAugmentNotes(actionUse, augments, counts);
}

/**
 * `pf1.action.finished`: fires only after a successful use. Expends focus once when a used
 * augment requires it.
 * @param {any} actionUse
 */
export function onActionFinished(actionUse) {
  const state = getUseState(actionUse);
  if (!state?.configured || !state.focusRequired || state.focusExpended) return;

  const focus = actionUse.actor?.psionics?.focus;
  if (!focus) return;
  // The hook is not awaited by PF1; the promise is kept for callers (and tests) that need it.
  state.focusExpended = focus.expend().catch((/** @type {any} */ err) => {
    console.error(`${MODULE_ID} | Failed to expend psionic focus`, err);
    return false;
  });
}

/**
 * Add the effect and footer notes of used augments. PF1 v12 enriches both at message creation
 * (#4298), with the use's roll data, so `[[@augments.<tag>]]` shows the count.
 * @param {any} actionUse
 * @param {import("./augments.mjs").Augment[]} augments
 * @param {Record<string, number>} counts
 */
function addAugmentNotes(actionUse, augments, counts) {
  const used = augments.filter((augment) => (counts[augment.tag] ?? 0) > 0);
  const effectNotes = used.flatMap((augment) => augment.effectNotes).map((text) => ({ text }));
  const footerNotes = used.flatMap((augment) => augment.footerNotes).map((text) => ({ text }));

  if (effectNotes.length) {
    for (const chatAttack of actionUse.shared.chatAttacks ?? []) {
      if (chatAttack.type === "manyshot") continue;
      chatAttack.effectNotes.push(...effectNotes);
    }
  }
  if (footerNotes.length) {
    const templateData = actionUse.shared.templateData;
    templateData.footnotes ??= [];
    templateData.footnotes.push(...footerNotes);
  }
}

/**
 * `pf1.action.message.configure`: keep the counts on the chat message, so `@augments.<tag>` is
 * in the message's roll data (e.g. for `@Apply[...;level=@augments.<tag>]`).
 * @param {any} actionUse
 */
export function onActionMessageConfigureAugments(actionUse) {
  if (!getUseState(actionUse)?.initialized) return;
  const messageData = actionUse.shared.messageData;
  messageData.flags ??= {};
  messageData.flags[MODULE_ID] ??= {};
  messageData.flags[MODULE_ID].augments = getAugmentCounts(actionUse);
}

/**
 * `pf1.action.message.configure`: the chat card says "Power Points: 4" where PF1 writes
 * "Charge Cost: 4" (`addGenericPropertyLabels`). The card is rendered after this hook.
 * @param {any} actionUse
 */
export function onActionMessageConfigureCost(actionUse) {
  if (!getUseState(actionUse)?.initialized) return;
  const prefix = `${game.i18n.localize("PF1.Charge.Cost")}: `;
  const label = `${game.i18n.localize("PF1-Psionics.PowerPoints.Plural")}: `;
  const properties = actionUse.shared.templateData?.properties ?? [];
  for (const group of properties) {
    for (const property of group.value ?? []) {
      if (typeof property.text === "string" && property.text.startsWith(prefix)) {
        property.text = label + property.text.slice(prefix.length);
      }
    }
  }
}

/**
 * `ActionUse#checkAttackRequirements` for powers: refuse a use that costs more power points than
 * the actor has, with a power point message instead of PF1's "insufficient charges".
 * @param {any} actionUse
 * @returns {number} 0 when affordable, else PF1's INSUFFICIENT_CHARGES error code
 */
export function checkPowerPoints(actionUse) {
  const cost = actionUse.rollData?.chargeCost ?? 0;
  const available = actionUse.item.charges ?? 0;
  if (cost <= 0 || actionUse.action.alwaysUsable || cost <= available) return 0;

  console.debug(`${MODULE_ID} | Refused: cost ${cost} PP > ${available} PP available`);
  ui.notifications.warn("PF1-Psionics.Error.NotEnoughPowerPoints", {
    format: { name: actionUse.item.name, cost, available },
  });
  return pf1.const.ACTION_ERRORS.INSUFFICIENT_CHARGES;
}

/**
 * Register the action use hooks and the `checkAttackRequirements` wrapper. Call from `init`.
 *
 * libWrapper justification: PF1 refuses a use that costs more charges than the item has inside
 * `ActionUse#checkAttackRequirements`, with a generic "insufficient charges" warning and no hook
 * before it (`pf1.action.configure` runs after). For powers the charges are the actor's power
 * points, so the wrapper runs `checkPowerPoints` first and returns its error without calling PF1's
 * check, which would warn a second time. MIXED, not WRAPPER, for that reason only: every other
 * item, and an affordable power, goes through PF1's check unchanged.
 */
export function registerActionUseHooks() {
  Hooks.on(/** @type {any} */ ("pf1.action.init"), onActionInit);
  Hooks.on(/** @type {any} */ ("pf1.action.configure"), onActionConfigure);
  Hooks.on(/** @type {any} */ ("pf1.action.message.configure"), onActionMessageConfigureAugments);
  Hooks.on(/** @type {any} */ ("pf1.action.message.configure"), onActionMessageConfigureCost);
  Hooks.on(/** @type {any} */ ("pf1.action.finished"), onActionFinished);

  libWrapper.register(
    MODULE_ID,
    "pf1.components.ActionUse.prototype.checkAttackRequirements",
    function (/** @type {any} */ wrapped, /** @type {any[]} */ ...args) {
      if (this.item?.type === POWER_TYPE) {
        const error = checkPowerPoints(this);
        if (error) return error;
      }
      return wrapped(...args);
    },
    "MIXED",
  );
}
