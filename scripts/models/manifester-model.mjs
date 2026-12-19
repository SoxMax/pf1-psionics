import { MODULE_ID } from "../const.mjs";
import { basePowerPoints } from "./power-points.mjs";
import { addManifesterPoints } from "../actor/psionics-actor.mjs";

/** @type {any} */
let ManifesterModel;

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

    prepareBaseData() {
      super.prepareBaseData();

      this.classLevel = 0;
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
    }

    /**
     * Concentration, power points, ranges. Runs after actor changes are applied.
     */
    _finalizeData() {
      const actor = this.actor;
      if (!actor) return;

      const rollData = this.getRollData();
      const abilityMod = actor.system?.abilities?.[this.ability]?.mod ?? 0;

      const concentrationBonus = this._rollFormula(this.concentration.formula, rollData);
      this.concentration.total = this.cl.total + abilityMod + concentrationBonus;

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
     * Roll data for formulas: actor roll data plus `@class`, `@cl`, `@ablMod`.
     * @param {object} [options]
     * @returns {Record<string, any>}
     */
    getRollData(options) {
      const result = { ...this.actor?.getRollData(options) };
      this._addClassRollData(result);
      result.cl = this.cl.total;
      result.ablMod = result.abilities?.[this.ability]?.mod ?? 0;
      return result;
    }
  };

  return ManifesterModel;
}
