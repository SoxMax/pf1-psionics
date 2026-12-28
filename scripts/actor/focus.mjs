import { MODULE_ID } from "../const.mjs";

/**
 * Persisted psionic focus state, stored in actor flags.
 * The maximum is derived (see psionics-actor.mjs) and never stored.
 * @typedef {object} FocusFlag
 * @property {number} current
 */

/**
 * An actor's psionic focus. Obtain via `actor.psionics.focus`.
 */
export class Focus {
  /** @param {any} actor */
  constructor(actor) {
    this.actor = actor;
  }

  /** @type {number} */
  get current() {
    return this.actor.getFlag(MODULE_ID, "focus.current") ?? 0;
  }

  /** Derived: 1 with any power points, plus changes. @type {number} */
  get maximum() {
    return this.actor.system.psionics?.focus?.maximum ?? 0;
  }

  /** @type {boolean} */
  get isFocused() {
    return this.current > 0;
  }

  /** @type {boolean} */
  get inUse() {
    return this.maximum > 0;
  }

  canExpend() {
    return this.isFocused;
  }

  /** @returns {Promise<boolean>} false if not focused */
  async expend() {
    if (!this.isFocused) return false;
    await this.actor.update({ [`flags.${MODULE_ID}.focus.current`]: this.current - 1 });
    return true;
  }

  /** @returns {Promise<boolean>} false if already at maximum */
  async gain() {
    if (this.current >= this.maximum) return false;
    await this.actor.update({ [`flags.${MODULE_ID}.focus.current`]: this.current + 1 });
    return true;
  }

  /** @param {number} value clamped to [0, maximum] */
  async setCurrent(value) {
    const current = Math.min(this.maximum, Math.max(0, value));
    await this.actor.update({ [`flags.${MODULE_ID}.focus.current`]: current });
  }

  async restore() {
    await this.actor.update({ [`flags.${MODULE_ID}.focus.current`]: this.maximum });
  }

  /** @returns {{current: number, maximum: number, isFocused: boolean, inUse: boolean}} */
  toObject() {
    return { current: this.current, maximum: this.maximum, isFocused: this.isFocused, inUse: this.inUse };
  }
}
