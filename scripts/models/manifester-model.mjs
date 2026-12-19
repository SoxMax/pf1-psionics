import { MODULE_ID } from "../const.mjs";
import { basePowerPoints } from "./power-points.mjs";
import { addManifesterPoints, manifesterKey } from "../actor/psionics-actor.mjs";

/** @type {any} */
let ManifesterModel;

/**
 * @param {string} base
 * @param {Set<string>} taken
 * @returns {string} base, or base + number (starting at 2) when taken
 */
function uniqueKey(base, taken) {
  let unique = base;
  for (let n = 2; taken.has(unique); n++) unique = `${base}${n}`;
  return unique;
}

const _loc = (/** @type {string} */ key) => game.i18n.localize(key);

/**
 * Build the ManifesterModel class (one item per manifesting class).
 *
 * Call from the `init` hook; PF1 classes only exist after the system's init.
 * Repeat calls return the same class.
 *
 * Base class choice: `pf1.models.item.abstract.BaseItemModel`, not plain
 * `TypeDataModel` (which PF1's SpellcastingModel uses). BaseItemModel gives
 * description, tags, links (class supplements) and the `changes` schema, so a
 * manifester can carry its own changes like a PF1 profile can. The item
 * document then builds `item.changes` for us.
 *
 * Prep cycle (mirrors SpellcastingModel):
 * - `_prepareDependentData()` runs from the actor's prepareEmbeddedDocuments,
 *   after `actor.classes` exists. Computes class level and the base `cl.total`.
 * - Actor changes are applied (Task 7 targets `cl.total` / `concentration.total`).
 * - `_finalizeData()` runs after changes. Computes concentration, PP max, ranges.
 *
 * @returns {any} ManifesterModel class
 */
export function defineManifesterModel() {
  if (ManifesterModel) return ManifesterModel;

  const BaseItemModel = pf1.models.item.abstract.BaseItemModel;

  ManifesterModel = class ManifesterModel extends BaseItemModel {
    /**
     * @internal
     */
    static metadata = Object.freeze({
      ...super.metadata,
      type: `${MODULE_ID}.manifester`,
      label: `TYPES.Item.${MODULE_ID}.manifester`,
    });

    static defineSchema() {
      const fields = foundry.data.fields;
      const FormulaField = pf1.models.fields.FormulaField;
      const derivedNumber = (initial = 0) => new fields.NumberField({ integer: true, initial, nullable: false, persisted: false });

      const schema = {
        ...super.defineSchema(),
        identifier: new fields.StringField({ blank: true, required: false, nullable: false, initial: "" }),
        class: new fields.StringField({ blank: true, required: false, nullable: false, initial: "" }),
        classOffset: new FormulaField({ label: "PF1-Psionics.Manifester.ClassOffset" }),
        ability: new fields.StringField({ blank: true, nullable: false, initial: "int" }),
        progression: new fields.StringField({ blank: false, nullable: false, initial: "high" }),
        cl: new fields.SchemaField({
          formula: new FormulaField({ label: "PF1-Psionics.Manifester.CLFormula" }),
          class: derivedNumber(),
          total: derivedNumber(),
        }),
        concentration: new fields.SchemaField({
          formula: new FormulaField({ label: "PF1-Psionics.Manifester.ConcentrationFormula" }),
          total: derivedNumber(),
        }),
        dc: new fields.SchemaField({
          formula: new FormulaField({ label: "PF1-Psionics.Manifester.DCFormula", initial: "10 + @sl + @ablMod" }),
        }),
        powerPoints: new fields.SchemaField({
          auto: new fields.BooleanField({ initial: true }),
          formula: new FormulaField({ label: "PF1-Psionics.Manifester.PowerPointsFormula" }),
          max: derivedNumber(),
        }),
        talents: new fields.BooleanField({ initial: true }),
      };

      // Manifesters are configuration, not a subtype of anything
      delete schema.subType;

      return schema;
    }

    /**
     * Tolerates leftover/partial data. Nothing to rename yet.
     */
    static migrateData(source, ...args) {
      return super.migrateData(source, ...args);
    }

    /**
     * Keys used by the actor's other manifesters.
     * @param {string} [exceptId] Item id to leave out (the one being created/updated)
     * @returns {Set<string>}
     */
    _takenIdentifiers(exceptId) {
      return new Set(
        this.actor.itemTypes[`${MODULE_ID}.manifester`]
          .filter((other) => other.id !== exceptId)
          .map((other) => manifesterKey(other)),
      );
    }

    /**
     * Give a new manifester an identifier that is unique on its actor.
     * Blank identifier -> slug of the name (same rule as `manifesterKey`); on collision
     * with another manifester, a number suffix is added (`psion`, `psion2`, ...).
     * Done here so the actor's identifier map never has two manifesters under one key.
     *
     * Siblings in the same `createEmbeddedDocuments` call are not on the actor yet. Foundry
     * passes the same operation object (`options`) to every sibling's `_preCreate`, so
     * identifiers handed out in this batch are recorded on it. The part after the `await`
     * runs without yielding, so siblings reserve their identifiers one at a time.
     */
    async _preCreate(data, options, user) {
      const result = await super._preCreate(data, options, user);
      if (result === false) return false;

      const actor = this.actor;
      if (!actor) return;

      const batch = (options._psionicsIdentifiers ??= new Set());
      const taken = this._takenIdentifiers(this.parent.id);
      for (const id of batch) taken.add(id);

      const unique = uniqueKey(this.identifier || pf1.utils.createTag(this.parent.name), taken);
      batch.add(unique);

      if (unique !== this.identifier) this.parent.updateSource({ "system.identifier": unique });
    }

    /**
     * Editing the identifier to one another manifester already uses gets a number suffix.
     */
    async _preUpdate(changed, options, user) {
      const result = await super._preUpdate(changed, options, user);
      if (result === false) return false;

      const wanted = changed.system?.identifier;
      if (!wanted || !this.actor) return;

      const unique = uniqueKey(wanted, this._takenIdentifiers(this.parent.id));
      if (unique !== wanted) foundry.utils.setProperty(changed, "system.identifier", unique);
    }

    prepareBaseData() {
      super.prepareBaseData();

      this.classLevel = 0;
      this.cl.woundPenalty = 0;
      this.range = { close: 0, medium: 0, long: 0 };
    }

    /** The owning actor, if any. */
    get actor() {
      return this.parent?.actor ?? null;
    }

    /**
     * Raw level of the associated class (or HD) with the offset applied, clamped to 0-20.
     * @returns {number}
     */
    _computeClassLevel() {
      const actor = this.actor;
      if (!actor) return 0;

      let level = 0;
      if (this.class === "_hd") level = actor.system?.attributes?.hd?.total ?? 0;
      else if (this.class) level = actor.classes?.[this.class]?.unlevel ?? 0;

      const offset = this._rollFormula(this.classOffset, this._baseRollData());
      return Math.min(20, Math.max(0, level + offset));
    }

    /**
     * Minimal roll data for the dependent stage. Full `actor.getRollData()` is not
     * safe here: ability modifiers and other derived values do not exist yet.
     * @returns {Record<string, any>}
     */
    _baseRollData() {
      const actor = this.actor;
      const rollData = {
        attributes: actor?.system?.attributes ?? {},
        classes: actor?.classes ?? {},
      };
      this._addClassRollData(rollData);
      return rollData;
    }

    /**
     * @param {Record<string, any>} rollData
     */
    _addClassRollData(rollData) {
      if (this.class === "_hd") {
        rollData.class = { level: rollData.attributes?.hd?.total ?? 0 };
      }
      else rollData.class = rollData.classes?.[this.class] ?? {};
    }

    /**
     * @param {string} formula
     * @param {Record<string, any>} rollData
     * @returns {number} 0 for empty or non-deterministic (dice) formulas, as in 0.x
     */
    _rollFormula(formula, rollData) {
      if (!formula) return 0;
      const roll = /** @type {any} */ (RollPF).safeRollSync(formula, rollData, undefined, undefined, { minimize: true });
      if (!roll.isDeterministic) return 0;
      return Number.isFinite(roll.total) ? roll.total : 0;
    }

    /**
     * Class level and base CL. Runs after `actor.classes` is ready, before changes.
     */
    _prepareDependentData() {
      // Item.prepareData also runs this for actor-less items; nothing to derive then.
      if (!this.actor) return;

      this.classLevel = this._computeClassLevel();
      this.cl.class = this.classLevel;

      const rollData = this._baseRollData();
      const bonus = this._rollFormula(this.cl.formula, rollData);
      const energyDrain = rollData.attributes?.energyDrain ?? 0;
      this.cl.total = Math.max(0, this.classLevel + bonus - energyDrain);

      // Concentration is computed in `_finalizeData`; changes targeting `concentration.total`
      // accumulate here first (starting from 0) and are kept as the bonus on top of the base.
      this.concentration.total = 0;
    }

    /**
     * Concentration, power points, ranges. Runs after actor changes are applied.
     */
    _finalizeData() {
      const actor = this.actor;
      if (!actor) return;

      this._applyWoundThreshold();

      const rollData = this.getRollData();
      const abilityMod = actor.system?.abilities?.[this.ability]?.mod ?? 0;

      const concentrationBonus = this._rollFormula(this.concentration.formula, rollData);
      // `concentration.total` currently holds the change sum (see `_prepareDependentData`)
      this.concentration.total += this.cl.total + abilityMod + concentrationBonus;

      const tablePoints = basePowerPoints({
        progression: this.progression,
        classLevel: this.classLevel,
        abilityMod,
        auto: this.powerPoints.auto,
      });
      const ppBonus = this._rollFormula(this.powerPoints.formula, rollData);
      this.powerPoints.max = Math.max(0, tablePoints + ppBonus);

      // Only real embedded items count. ItemPF.prepareData also finalizes temporary/fake-id
      // items that carry an actor; those must not add to the pool.
      const isEmbedded = actor.items.get(this.parent?.id) === this.parent;
      if (isEmbedded) addManifesterPoints(actor, this.powerPoints.max);

      const cl = this.cl.total;
      this.range = {
        close: pf1.utils.calculateRange(null, "close", { cl })[0],
        medium: pf1.utils.calculateRange(null, "medium", { cl })[0],
        long: pf1.utils.calculateRange(null, "long", { cl })[0],
      };
    }

    /**
     * Apply the actor's wound threshold penalty to CL, as PF1's SpellcastingModel does
     * (PF1 skips "cl" in its generic wound-threshold pass and leaves it to spellcasting).
     * Records the amount actually removed in `cl.woundPenalty`; CL never drops below 1.
     */
    _applyWoundThreshold() {
      const penalty = this.actor.system?.attributes?.woundThresholds?.penalty || 0;
      const clTotal = this.cl.total;
      if (clTotal <= 0 || penalty === 0) return;
      if (!pf1.config.woundThresholdChangeTargets.includes("cl")) return;

      const newCL = Math.max(1, clTotal - penalty);
      this.cl.woundPenalty = clTotal - newCL;
      this.cl.total = newCL;
    }

    /**
     * Wound threshold note and labelled penalty part for a roll, or null when not applicable.
     * @returns {{note: {text: string}, part: string}|null}
     */
    _woundThresholdRollParts() {
      const penalty = this.cl.woundPenalty || 0;
      if (!penalty) return null;
      const wt = this.actor.getWoundThresholdData();
      if (!wt.valid) return null;

      const label = _loc(pf1.config.woundThresholdConditions[wt.level]);
      return { note: { text: label }, part: pf1.utils.formula.combineFlavor(-penalty, label) };
    }

    /**
     * Change-derived parts for a derived path, plus the base remainder.
     *
     * The derived total already includes the changes, but `actor.getSourceDetails`
     * only lists change sources. To keep the roll formula equal to the total, the
     * base is total - sum(highest changes), and the change parts follow it.
     *
     * `getHighestChanges` drops "set" changes. A set change replaces the base, so the
     * remainder is then labelled with that change's name instead of the default label.
     * Change values are coerced with Number(); formulas that did not resolve count as 0.
     *
     * @param {string} path Derived path, e.g. `system.psionics.manifesters.psion.cl.total`
     * @param {number} total Derived total at that path
     * @param {number} [alreadyCounted] Part of the total counted elsewhere (CL inside concentration)
     * @returns {{base: number, baseLabel: string|null, changeParts: string[]}}
     */
    _changeParts(path, total, alreadyCounted = 0) {
      const pathChanges = this.actor.getPathChanges(path);
      const changes = pf1.utils.changes.getHighestChanges(pathChanges);
      const changeSum = changes.reduce((sum, c) => sum + (Number(c.value) || 0), 0);

      const setChange = pathChanges.findLast((c) => c.isActive && c.operator === "set");
      const baseLabel = setChange ? (setChange.flavor || setChange.parent?.name || null) : null;

      return {
        base: total - alreadyCounted - changeSum,
        baseLabel,
        changeParts: changes.map((c) => c.formulaPart),
      };
    }

    /**
     * Shared roll setup for CL and concentration checks.
     * @param {"cl"|"concentration"} kind
     * @param {Record<string, any>} options
     * @param {string[]} parts
     * @param {string} flavor
     * @returns {Promise<Record<string, any>>} Roll options for `pf1.dice.d20Roll`
     */
    async _buildRollOptions(kind, options, parts, flavor) {
      const actor = this.actor;
      const rollData = options.rollData ? { ...options.rollData } : this.getRollData();
      const id = this.identifier;

      // Generic PF1 spell notes (so existing notes apply) plus psionic ones.
      const noteTargets = [`spell.${kind}.${id}`, `${MODULE_ID}.${kind}`, `${MODULE_ID}.${kind}.${id}`];
      const generic = [];
      for (const target of noteTargets) {
        generic.push(...await actor.getContextNotesParsed(target, { rollData }));
      }

      const wound = this._woundThresholdRollParts();
      if (wound) generic.push(wound.note);

      const token = options.token ?? actor.token;
      return {
        ...options,
        parts,
        rollData,
        subject: { core: kind, manifester: id },
        flavor,
        notes: { generic },
        speaker: ChatMessage.getSpeaker({ actor, token }),
      };
    }

    /**
     * Roll a caster level check: d20 + CL total.
     * Hooks (args mirror PF1's spellcasting profile rolls): `pf1.roll.cl.configure`
     * `(actor, manifester, rollOptions)`, cancellable by returning false;
     * `pf1.roll.cl` `(actor, manifester, result)`.
     *
     * Wound thresholds: `cl.woundPenalty` (see `_applyWoundThreshold`) adds a note and a negative part.
     *
     * @param {Record<string, any>} [options] Roll options (`skipDialog`, `chatMessage`, `dice`, `rollData`...)
     * @returns {Promise<{roll: any, message: any}|null>} null when cancelled
     */
    async rollCasterLevel(options = {}) {
      options.skipDialog ??= pf1.utils.internal.getSkipDialog("skipRollDialogs", options.event?.shiftKey);
      const actor = this.actor;
      if (!actor) return null;

      const path = `system.psionics.manifesters.${this.identifier}.cl.total`;
      // CL total already has the wound penalty removed; show it as its own part instead
      const woundPenalty = this.cl.woundPenalty || 0;
      const { base, baseLabel, changeParts } = this._changeParts(path, this.cl.total + woundPenalty);

      /** @type {string[]} */
      const parts = [];
      const rollOptions = await this._buildRollOptions("cl", options, parts, _loc("PF1.CasterLevel.Check"));

      if (/** @type {any} */ (Hooks).call("pf1.roll.cl.configure", actor, this, rollOptions) === false) return null;

      if (!rollOptions.skipDialog) {
        const formData = await pf1.dice.dialog.prompt({
          ...rollOptions,
          rollTermFormula: rollOptions.dice,
          classes: ["roll-caster-level"],
        });
        if (formData === null) return null;
        rollOptions.formData = formData;
      }

      // Parts are added after the dialog, as PF1 does, so hooks and dialog see the bare options.
      if (base) parts.push(pf1.utils.formula.combineFlavor(base, baseLabel ?? _loc("PF1.CasterLevel.Label")));
      parts.push(...changeParts);
      const wound = this._woundThresholdRollParts();
      if (wound) parts.push(wound.part);

      const result = await pf1.dice.d20Roll(rollOptions);
      if (result) /** @type {any} */ (Hooks).callAll("pf1.roll.cl", actor, this, result);
      return result ?? null;
    }

    /**
     * Roll a concentration check: d20 + CL + manifesting ability modifier + bonuses.
     * Hooks: `pf1.roll.concentration.configure` `(actor, manifester, rollOptions)`,
     * cancellable by returning false; `pf1.roll.concentration` `(actor, manifester, result)`.
     *
     * Parts: CL total, ability mod, any remaining base (the concentration formula bonus),
     * then changes targeting `concentration.total`, so the formula sums to the derived total.
     *
     * @param {Record<string, any>} [options] Roll options (`skipDialog`, `chatMessage`, `dice`, `rollData`...)
     * @returns {Promise<{roll: any, message: any}|null>} null when cancelled
     */
    async rollConcentration(options = {}) {
      options.skipDialog ??= pf1.utils.internal.getSkipDialog("skipRollDialogs", options.event?.shiftKey);
      const actor = this.actor;
      if (!actor) return null;

      const abilityMod = actor.system?.abilities?.[this.ability]?.mod ?? 0;
      const path = `system.psionics.manifesters.${this.identifier}.concentration.total`;
      const woundPenalty = this.cl.woundPenalty || 0;
      const preWoundCL = this.cl.total + woundPenalty;
      const { base, baseLabel, changeParts } = this._changeParts(path, this.concentration.total + woundPenalty, preWoundCL + abilityMod);

      /** @type {string[]} */
      const parts = [];
      const rollOptions = await this._buildRollOptions("concentration", options, parts, _loc("PF1.Concentration.Check.Label"));

      if (/** @type {any} */ (Hooks).call("pf1.roll.concentration.configure", actor, this, rollOptions) === false) return null;

      if (!rollOptions.skipDialog) {
        const formData = await pf1.dice.dialog.prompt({
          ...rollOptions,
          rollTermFormula: rollOptions.dice,
          classes: ["roll-concentration"],
        });
        if (formData === null) return null;
        rollOptions.formData = formData;
      }

      parts.push(pf1.utils.formula.combineFlavor(preWoundCL, _loc("PF1.CasterLevel.Label")));
      if (abilityMod) parts.push(pf1.utils.formula.combineFlavor(abilityMod, pf1.config.abilities[this.ability] ?? this.ability));
      if (base) parts.push(pf1.utils.formula.combineFlavor(base, baseLabel ?? _loc("PF1-Psionics.Manifester.ConcentrationFormula")));
      parts.push(...changeParts);
      const wound = this._woundThresholdRollParts();
      if (wound) parts.push(wound.part);

      const result = await pf1.dice.d20Roll(rollOptions);
      if (result) /** @type {any} */ (Hooks).callAll("pf1.roll.concentration", actor, this, result);
      return result ?? null;
    }

    /**
     * Roll data for formulas: actor roll data plus `@class`, `@cl`, `@ablMod`.
     * @param {object} [options]
     * @returns {Record<string, any>}
     */
    getRollData(options) {
      const result = { ...this.actor?.getRollData(options) };
      this.augmentRollData(result);
      return result;
    }

    /**
     * Add the manifester's own values (`@cl`, `@ablMod`, `@class`) to roll data. Powers use this too.
     * @param {Record<string, any>} result
     */
    augmentRollData(result) {
      this._addClassRollData(result);
      result.cl = this.cl.total;
      result.ablMod = result.abilities?.[this.ability]?.mod ?? 0;
    }
  };

  return ManifesterModel;
}
