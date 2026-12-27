import { MODULE_ID } from "../const.mjs";

/**
 * Persisted power point state, stored in actor flags.
 * The maximum is derived (see psionics-actor.mjs) and never stored.
 * @typedef {object} PowerPointsFlag
 * @property {number} current
 * @property {number} temporary
 */

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * An actor's power point pool. Temporary points are spent first.
 * Current never goes below 0. It may exceed the maximum (like HP, e.g. edited on the sheet):
 * gains stop at the maximum but never lower a current that is already above it.
 *
 * Reads go through `actor.getFlag`/`actor.system`, so an instance never goes stale.
 * Obtain via `actor.psionics.powerPoints`.
 */
export class PowerPoints {
  /** @param {any} actor */
  constructor(actor) {
    this.actor = actor;
  }

  /** @type {number} */
  get current() {
    return this.actor.getFlag(MODULE_ID, "powerPoints.current") ?? 0;
  }

  /** @type {number} */
  get temporary() {
    return this.actor.getFlag(MODULE_ID, "powerPoints.temporary") ?? 0;
  }

  /** Derived: manifester maxima plus changes. @type {number} */
  get maximum() {
    return this.actor.system.psionics?.powerPoints?.maximum ?? 0;
  }

  /** current + temporary @type {number} */
  get available() {
    return this.current + this.temporary;
  }

  /** @type {boolean} */
  get inUse() {
    return this.maximum > 0;
  }

  /** @param {number} amount */
  canSpend(amount) {
    return this.available >= amount;
  }

  /**
   * Spend points, temporary first.
   * @param {number} amount
   * @returns {Promise<boolean>} false if not enough points
   */
  async spend(amount) {
    if (amount <= 0) return true;
    if (!this.canSpend(amount)) return false;

    const fromTemporary = Math.min(amount, this.temporary);
    const fromCurrent = amount - fromTemporary;
    await this.actor.update({
      [`flags.${MODULE_ID}.powerPoints.temporary`]: this.temporary - fromTemporary,
      [`flags.${MODULE_ID}.powerPoints.current`]: Math.max(0, this.current - fromCurrent),
    });
    return true;
  }

  /**
   * Add (or with a negative amount remove) current points. Gains stop at the maximum, or at
   * the current value when that is already above it; the result is never below 0.
   * @param {number} amount
   */
  async add(amount) {
    const current = this.current;
    let value = current + amount;
    if (amount > 0) {
      const cap = Math.max(current, this.maximum);
      value = Math.min(value, cap);
    }
    await this.actor.update({ [`flags.${MODULE_ID}.powerPoints.current`]: Math.max(0, value) });
  }

  /** @param {number} value clamped to [0, maximum] */
  async setCurrent(value) {
    const current = clamp(value, 0, this.maximum);
    await this.actor.update({ [`flags.${MODULE_ID}.powerPoints.current`]: current });
  }

  /** @param {number} amount */
  async addTemporary(amount) {
    await this.setTemporary(this.temporary + amount);
  }

  /** @param {number} value */
  async setTemporary(value) {
    await this.actor.update({ [`flags.${MODULE_ID}.powerPoints.temporary`]: Math.max(0, value) });
  }

  /** Current to maximum, temporary to 0. */
  async restore() {
    await this.actor.update({
      [`flags.${MODULE_ID}.powerPoints.current`]: this.maximum,
      [`flags.${MODULE_ID}.powerPoints.temporary`]: 0,
    });
  }

  /** @returns {{current: number, temporary: number, maximum: number, available: number, inUse: boolean}} */
  toObject() {
    return {
      current: this.current,
      temporary: this.temporary,
      maximum: this.maximum,
      available: this.available,
      inUse: this.inUse,
    };
  }
}
