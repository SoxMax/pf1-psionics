import { MODULE_ID } from "../const.mjs";

/** @type {any} */
let PowerModel;

/**
 * Build the PowerModel class.
 *
 * PF1 classes only exist after the system's init, so the class cannot be
 * declared at module top level. Call this from the `init` hook; repeat calls
 * return the same class.
 *
 * Runtime base-class path: `pf1.models.item.abstract.ActionItemModel`
 * (the `abstract` namespace is exported from pf1's models/item/_module.mjs).
 *
 * @returns {any} PowerModel class
 */
export function definePowerModel() {
  if (PowerModel) return PowerModel;

  const ActionItemModel = pf1.models.item.abstract.ActionItemModel;

  PowerModel = class PowerModel extends ActionItemModel {
    /**
     * @internal
     */
    static metadata = Object.freeze({
      ...super.metadata,
      type: `${MODULE_ID}.power`,
      label: `TYPES.Item.${MODULE_ID}.power`,
    });

    static defineSchema() {
      const fields = foundry.data.fields;
      const optional = { required: false, initial: undefined };

      const validateKey = (/** @type {string} */ key) => {
        if (!/^[a-z][a-z0-9\s]+$/i.test(key)) {
          throw new Error("Key must not contain special characters");
        }
      };

      const schema = {
        // Powers have no changes, like spells
        ...super.defineSchema({ changes: false }),
        level: new fields.NumberField({ min: 0, max: 9, integer: true, nullable: false, initial: 1, required: true }),
        discipline: new fields.StringField({ blank: false, required: true, initial: "athanatism" }),
        // Same trait pattern as SpellModel.subschool / .descriptors
        subdiscipline: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
        descriptors: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
        display: new fields.SchemaField({
          auditory: new fields.BooleanField({ initial: false }),
          material: new fields.BooleanField({ initial: false }),
          mental: new fields.BooleanField({ initial: false }),
          olfactory: new fields.BooleanField({ initial: false }),
          visual: new fields.BooleanField({ initial: false }),
        }),
        manifestTime: new fields.SchemaField({
          value: new fields.NumberField({ min: 0, nullable: false, initial: 1 }),
          units: new fields.StringField({ blank: false, initial: "standard" }),
        }),
        learnedAt: new fields.SchemaField(
          {
            class: new fields.TypedObjectField(
              new fields.NumberField({ integer: true, min: 0, nullable: false, required: true }),
              { ...optional, validateKey },
            ),
          },
          { ...optional },
        ),
        manifester: new fields.StringField({ initial: "" }),
        pr: new fields.BooleanField({ initial: true }),
        modifiers: new fields.SchemaField({
          cl: new fields.NumberField({ integer: true, nullable: false, initial: 0 }),
          sl: new fields.NumberField({ integer: true, nullable: false, initial: 0 }),
        }),
        atWill: new fields.BooleanField({ initial: false }),
      };

      // Powers don't have the following (same as SpellModel)
      delete schema.subType;
      delete schema.tag;

      return schema;
    }

    /**
     * Tolerates leftover 0.x data.
     */
    static migrateData(source, ...args) {
      // 0.x typo/spelling fixes
      if (source.manifestor !== undefined) {
        source.manifester ||= source.manifestor;
        delete source.manifestor;
      }
      if (source.display && "olefactory" in source.display) {
        source.display.olfactory ??= source.display.olefactory;
        delete source.display.olefactory;
      }
      // 0.x stored subdiscipline/descriptors as arrays or objects; SetField accepts arrays only
      for (const key of ["subdiscipline", "descriptors"]) {
        const value = source[key];
        if (value && !Array.isArray(value) && !(value instanceof Set) && typeof value === "object") {
          source[key] = [...(value.base ?? []), ...(value.custom ?? [])];
        }
        else if (typeof value === "string") {
          source[key] = value ? [value] : [];
        }
      }
      // 0.x level could be a string
      if (typeof source.level === "string") source.level = parseInt(source.level) || 0;

      return super.migrateData(source, ...args);
    }

    prepareBaseData() {
      super.prepareBaseData();

      this.subdiscipline ??= new Set();
      this.descriptors ??= new Set();
      this.learnedAt ??= {};
      this.learnedAt.class ??= {};
    }

    /**
     * PF1 wraps `descriptors` in a Trait ({base, standard, custom}) using spell descriptor labels.
     * Do the same for `subdiscipline` with psionic subdiscipline labels.
     */
    _prepareTraits() {
      super._prepareTraits();

      const labels = {};
      for (const [id, key] of Object.entries(pf1.config.psionics.subdisciplines)) {
        labels[id] = game.i18n.localize(key);
      }
      this.subdiscipline = new pf1.components.Trait(this.subdiscipline, labels);
    }
  };

  return PowerModel;
}
