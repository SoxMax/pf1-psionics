import { MODULE_ID } from "./const.mjs";

/**
 * @param {any} actorOrId Actor document or actor id
 * @returns {any} ActorPF
 */
function resolveActor(actorOrId) {
  const actor = typeof actorOrId === "string" ? game.actors.get(actorOrId) : actorOrId;
  if (!actor) throw new Error(`${MODULE_ID} | api: actor not found`);
  return actor;
}

/**
 * Static power point API: `game.modules.get("pf1-psionics").api.powerPoints`.
 * Every method takes an actor or actor id first.
 */
export const powerPoints = {
  get: (/** @type {any} */ actor) => resolveActor(actor).psionics.powerPoints,
  spend: (/** @type {any} */ actor, /** @type {number} */ amount) => powerPoints.get(actor).spend(amount),
  canSpend: (/** @type {any} */ actor, /** @type {number} */ amount) => powerPoints.get(actor).canSpend(amount),
  getAvailable: (/** @type {any} */ actor) => powerPoints.get(actor).available,
  getCurrent: (/** @type {any} */ actor) => powerPoints.get(actor).current,
  getTemporary: (/** @type {any} */ actor) => powerPoints.get(actor).temporary,
  getMaximum: (/** @type {any} */ actor) => powerPoints.get(actor).maximum,
  add: (/** @type {any} */ actor, /** @type {number} */ amount) => powerPoints.get(actor).add(amount),
  addTemporary: (/** @type {any} */ actor, /** @type {number} */ amount) => powerPoints.get(actor).addTemporary(amount),
  restore: (/** @type {any} */ actor) => powerPoints.get(actor).restore(),
  setCurrent: (/** @type {any} */ actor, /** @type {number} */ value) => powerPoints.get(actor).setCurrent(value),
  setTemporary: (/** @type {any} */ actor, /** @type {number} */ value) => powerPoints.get(actor).setTemporary(value),
};

/**
 * Static psionic focus API: `game.modules.get("pf1-psionics").api.focus`.
 */
export const focus = {
  get: (/** @type {any} */ actor) => resolveActor(actor).psionics.focus,
  isFocused: (/** @type {any} */ actor) => focus.get(actor).isFocused,
  expend: (/** @type {any} */ actor) => focus.get(actor).expend(),
  gain: (/** @type {any} */ actor) => focus.get(actor).gain(),
  restore: (/** @type {any} */ actor) => focus.get(actor).restore(),
  getCurrent: (/** @type {any} */ actor) => focus.get(actor).current,
  getMaximum: (/** @type {any} */ actor) => focus.get(actor).maximum,
  canExpend: (/** @type {any} */ actor) => focus.get(actor).canExpend(),
};
