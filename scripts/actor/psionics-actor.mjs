import { MODULE_ID } from "../const.mjs";
import { PowerPoints } from "./power-points.mjs";
import { Focus } from "./focus.mjs";
import { psionicChangeTargets } from "./transparency.mjs";

/**
 * Actor-level psionics data, `actor.system.psionics` (runtime only, never persisted).
 *
 * Prep ordering in PF1 v12 `ActorPF`:
 *   prepareBaseData (hook)  -> prepareEmbeddedDocuments (item `_prepareDependentData`)
 *   -> applyChanges -> prepareDerivedData (hook) -> `_finalizeItems` (item `_finalizeData`)
 *
 * Manifester `powerPoints.max` is only final in `_finalizeData`, i.e. AFTER the
 * derived hook and after changes are applied. So:
 *  - base hook: zero the maxima (changes then add on top of 0);
 *  - derived hook: remember the change totals as `bonus`, set provisional maxima
 *    (correct for actors with no manifesters);
 *  - each manifester's `_finalizeData` calls `addManifesterPoints`, which adds its
 *    max to the pool and recomputes the focus maximum.
 * The result is correct after every step, whatever the item finalize order.
 *
 * @typedef {object} PsionicsActorData
 * @property {Record<string, any>} manifesters ManifesterModel instances by identifier
 * @property {{maximum: number, raw: number}} powerPoints `raw` is the unclamped sum; `maximum` is `max(0, raw)`
 * @property {{maximum: number, bonus: number}} focus `bonus` is the change total
 * @property {string} activeEnergy Active energy type key (`pf1.config.psionics.activeEnergyTypes`), "cold" if never
 *   chosen; in roll data as `@psionics.activeEnergy`
 */

const MANIFESTER_TYPE = `${MODULE_ID}.manifester`;

/**
 * Rebuild the identifier -> manifester system map. Identifiers are never blank and unique per
 * actor (`ManifesterModel#_preCreate` / `_preUpdate`).
 * Runs in both hooks: item system objects can be replaced between the two on some update paths.
 * @param {any} actor
 */
function buildManifesterMap(actor) {
  const map = {};
  for (const item of actor.items) {
    if (item.type !== MANIFESTER_TYPE) continue;
    map[item.system.identifier] = item.system;
  }
  actor.system.psionics.manifesters = map;
}

/** @param {any} psionics */
function updateFocusMaximum(psionics) {
  const hasPoints = psionics.powerPoints.maximum > 0 ? 1 : 0;
  psionics.focus.maximum = Math.max(0, hasPoints + psionics.focus.bonus);
}

/** `pf1.actor.prepareBaseData` @param {any} actor */
export function onPrepareBaseData(actor) {
  actor.system.psionics = {
    manifesters: {},
    powerPoints: { maximum: 0, raw: 0 },
    focus: { maximum: 0, bonus: 0 },
    activeEnergy: actor.getFlag(MODULE_ID, "activeEnergy") || "cold",
  };
  buildManifesterMap(actor);
}

/** `pf1.actor.prepareDerivedData`: changes are applied, manifesters not yet finalized. @param {any} actor */
export function onPrepareDerivedData(actor) {
  const psionics = actor.system.psionics;
  if (!psionics) return;
  buildManifesterMap(actor);

  // Keep the raw sums: a negative change must still offset manifester maxima added later.
  psionics.powerPoints.raw = psionics.powerPoints.maximum;
  psionics.focus.bonus = psionics.focus.maximum;
  psionics.powerPoints.maximum = Math.max(0, psionics.powerPoints.raw);
  updateFocusMaximum(psionics);
}

/**
 * Called by ManifesterModel `_finalizeData`.
 * @param {any} actor
 * @param {number} amount manifester power point maximum
 */
export function addManifesterPoints(actor, amount) {
  const psionics = actor.system.psionics;
  if (!psionics) return;
  psionics.powerPoints.raw += amount;
  psionics.powerPoints.maximum = Math.max(0, psionics.powerPoints.raw);
  updateFocusMaximum(psionics);
}

/**
 * Map module buff targets to derived paths.
 * Transparency paths (`transparency.mjs`) are added here too, de-duplicated.
 * @param {string} target
 * @param {string[]} results Paths from PF1; extended in place
 * @param {any} [actor]
 */
export function addChangeTargets(target, results, actor) {
  if (target === `${MODULE_ID}.powerPoints`) results.push("system.psionics.powerPoints.maximum");
  else if (target === `${MODULE_ID}.focus`) results.push("system.psionics.focus.maximum");

  for (const path of psionicChangeTargets(target, actor)) {
    if (!results.includes(path)) results.push(path);
  }
}

/**
 * `pf1.rest.configure`: restore PP and focus inside PF1's own rest batch.
 * Merges into the actor update PF1 already queued (health), else adds a new operation.
 * @param {any} actor
 * @param {{restoreDailyUses?: boolean}} options
 * @param {any[]} operations
 */
export function onRestConfigure(actor, options, operations) {
  if (!options.restoreDailyUses) return;
  const psionics = actor.psionics;
  if (!psionics.powerPoints.inUse && !psionics.focus.inUse) return;

  const flagUpdate = {
    [`flags.${MODULE_ID}.powerPoints.current`]: psionics.powerPoints.maximum,
    [`flags.${MODULE_ID}.powerPoints.temporary`]: 0,
    [`flags.${MODULE_ID}.focus.current`]: psionics.focus.maximum,
  };

  const actorOp = operations.find((op) => op.action === "update" && op.documentName === "Actor" && !op.parent);
  const existing = actorOp?.updates.find((u) => u._id === actor.id);
  if (existing) {
    Object.assign(existing, flagUpdate);
    return;
  }

  operations.push({
    action: "update",
    documentName: "Actor",
    updates: [{ _id: actor.id, ...flagUpdate }],
    pack: actor.pack,
  });
}

/**
 * `preUpdateActor`: keep PP and focus edits in range, whatever the source (sheet text boxes,
 * relative input, macros). PP current and temporary never go below 0; PP current may exceed the
 * maximum (like HP). Focus current stays within [0, focus maximum].
 * @param {any} actor
 * @param {any} changed Expanded update data
 */
export function onPreUpdateActor(actor, changed) {
  const flags = changed.flags?.[MODULE_ID];
  if (!flags) return;

  const pp = flags.powerPoints;
  if (typeof pp?.current === "number") pp.current = Math.max(0, pp.current);
  if (typeof pp?.temporary === "number") pp.temporary = Math.max(0, pp.temporary);

  const focus = flags.focus;
  if (typeof focus?.current === "number") {
    const maximum = actor.psionics.focus.maximum;
    focus.current = Math.min(maximum, Math.max(0, focus.current));
  }
}

/**
 * Register the `getChangeTargets` wrapper. Call from `init` (libWrapper is ready then).
 *
 * libWrapper justification: PF1 v12 builds `actor.changeOverrides` only from
 * `actor.system.getChangeTargets()` (actor.mjs ~506), and `Change.applyChange` skips paths
 * without an override entry (change.mjs ~491). The `pf1.change.targets` hook therefore cannot
 * add new apply paths. Module targets (`pf1-psionics.*`) must be returned from the system method.
 * Wrapped on the shared base class (character, npc, vehicle inherit it). Raw prototype patching
 * would conflict silently with other modules wrapping the same method.
 */
function registerChangeTargetsWrapper() {
  libWrapper.register(
    MODULE_ID,
    "pf1.models.actor.abstract.BaseActorModel.prototype.getChangeTargets",
    function (/** @type {any} */ wrapped, /** @type {any[]} */ ...args) {
      const results = wrapped(...args);
      addChangeTargets(args[0], results, this.parent);
      return results;
    },
    "WRAPPER",
  );

  // Second wrapper, same family: per-manifester targets are dynamic (like PF1's
  // `cl.profile.<id>`), and the only place PF1 collects dynamic targets is the static
  // `getChangeTargetOptions` (no hook). It serves both the change (buff) target selector and the
  // context note target selector (`options.type`). Wrapping the base class covers every actor
  // type, because BaseCharacterModel calls `super.getChangeTargetOptions`.
  libWrapper.register(
    MODULE_ID,
    "pf1.models.actor.abstract.BaseActorModel.getChangeTargetOptions",
    function (/** @type {any} */ wrapped, /** @type {any[]} */ ...args) {
      wrapped(...args);
      const [targets, options] = args;
      if (options?.type === "buffs") addManifesterTargetOptions(targets, options?.actor);
      else if (options?.type === "contextNotes") addManifesterNoteTargetOptions(targets, options?.actor);
    },
    "WRAPPER",
  );
}

/**
 * @param {any} [actor]
 * @returns {any[]} the actor's manifester items
 */
function actorManifesters(actor) {
  return actor?.itemTypes?.[MANIFESTER_TYPE] ?? [];
}

/**
 * Change (buff) targets: `cl.manifester.<id>` / `concentration.manifester.<id>` for an actor.
 * @param {Record<string, any>} targets Buff target options; extended in place
 * @param {any} [actor] Without an actor there are no manifesters to list
 */
export function addManifesterTargetOptions(targets, actor) {
  for (const item of actorManifesters(actor)) {
    const id = item.system.identifier;
    targets[`cl.manifester.${id}`] = {
      label: `${game.i18n.localize("PF1.CasterLevel.Label")} (${item.name})`,
      category: "psionics",
      valid: true,
      untyped: true,
    };
    targets[`concentration.manifester.${id}`] = {
      label: `${game.i18n.localize("PF1.Concentration.Label")} (${item.name})`,
      category: "psionics",
      valid: true,
      untyped: false,
    };
  }
}

/**
 * Context note targets read by one manifester's CL and concentration rolls:
 * `pf1-psionics.cl.<id>` / `pf1-psionics.concentration.<id>` (see `ManifesterModel#_buildRollOptions`).
 * @param {Record<string, any>} targets Context note target options; extended in place
 * @param {any} [actor]
 */
export function addManifesterNoteTargetOptions(targets, actor) {
  for (const item of actorManifesters(actor)) {
    const id = item.system.identifier;
    targets[`${MODULE_ID}.cl.${id}`] = {
      label: `${game.i18n.localize("PF1-Psionics.ManifesterLevel")} (${item.name})`,
      category: "spell",
      valid: true,
    };
    targets[`${MODULE_ID}.concentration.${id}`] = {
      label: `${game.i18n.localize("PF1.Concentration.Label")} (${item.name})`,
      category: "spell",
      valid: true,
    };
  }
}

/** Define `actor.psionics` once, on the PF1 actor prototype. Call from `init`. */
export function registerActorPsionics() {
  Object.defineProperty(pf1.documents.ActorPF.prototype, "psionics", {
    get() {
      return {
        manifesters: this.system.psionics?.manifesters ?? {},
        powerPoints: new PowerPoints(this),
        focus: new Focus(this),
      };
    },
    configurable: true,
  });

  Hooks.on(/** @type {any} */ ("pf1.actor.prepareBaseData"), onPrepareBaseData);
  Hooks.on(/** @type {any} */ ("pf1.actor.prepareDerivedData"), onPrepareDerivedData);
  registerChangeTargetsWrapper();
  Hooks.on(/** @type {any} */ ("pf1.rest.configure"), onRestConfigure);
  Hooks.on("preUpdateActor", onPreUpdateActor);
}
