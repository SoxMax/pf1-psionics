import { MODULE_ID } from "../const.mjs";

const TEMPLATE_DIR = `modules/${MODULE_ID}/templates/manifester`;

/** @type {any} */
let ManifesterSheet;

/**
 * Build the ManifesterSheet class (AppV2 sheet for `pf1-psionics.manifester` items).
 *
 * Call from the `init` hook; PF1 classes only exist after the system's init.
 * Repeat calls return the same class.
 *
 * Extends PF1's ItemSheetPF and reuses its main layout, description, changes, links and
 * advanced parts. Overridden: header, sidebar and details (manifester fields).
 * PF1's own sheets use `SHEET_CONFIG`; this module registers explicitly (see `registerManifesterSheet`).
 *
 * @returns {any} ManifesterSheet class
 */
export function defineManifesterSheet() {
  if (ManifesterSheet) return ManifesterSheet;

  const ItemSheetPF = pf1.applications.item.abstract.ItemSheetPF;

  ManifesterSheet = class ManifesterSheet extends ItemSheetPF {
    static DEFAULT_OPTIONS = {
      window: {
        icon: "fa-solid fa-brain",
      },
      actions: {
        rollCasterLevel: this._onRollCasterLevel,
        rollConcentration: this._onRollConcentration,
      },
    };

    static PARTS = {
      ...super.PARTS,
      header: {
        template: `${TEMPLATE_DIR}/header.hbs`,
        templates: ["systems/pf1/templates/internal/content-source-view.hbs"],
      },
      sidebar: {
        template: `${TEMPLATE_DIR}/sidebar.hbs`,
        templates: [...super.PARTS.sidebar.templates],
      },
      description: {
        ...super.PARTS.description,
        template: "systems/pf1/templates/items/tabs/immaterial-description.hbs",
        templates: ["systems/pf1/templates/items/parts/item-instructions.hbs"],
      },
      details: {
        template: `${TEMPLATE_DIR}/details.hbs`,
        scrollable: [""],
      },
    };

    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      const actor = this.item.actor;
      const system = this.item.system;

      context.choices.progression = ["high", "med", "low"].map((key) => ({
        value: key,
        label: game.i18n.localize(`PF1-Psionics.Manifester.Progressions.${key}`),
      }));

      context.choices.abilities = Object.entries(pf1.config.abilities).map(([value, label]) => ({ value, label }));

      // Free text input (no list) when the item is not on an actor
      if (actor) {
        const collator = pf1.utils.i18n.sortCollator;
        const classes = actor.itemTypes.class
          .map((cls) => ({ value: cls.system.tag, label: `${cls.name} (${cls.system.level})` }))
          .sort((a, b) => collator.compare(a.label, b.label));
        const hd = actor.system.attributes?.hd?.total ?? 0;
        classes.unshift({ value: "_hd", label: `${game.i18n.localize("PF1.HitDie.one")} (${hd})` });

        // Keep a stale class tag selectable so saving the form does not silently blank it
        const stored = system._source.class;
        if (stored && !classes.some((c) => c.value === stored)) classes.push({ value: stored, label: stored });
        context.choices.classes = classes;
      }

      return context;
    }

    /**
     * @this {any}
     * @param {PointerEvent} event
     * @returns {Promise<any>}
     */
    static async _onRollCasterLevel(event) {
      return this.item.system.rollCasterLevel({ event });
    }

    /**
     * @this {any}
     * @param {PointerEvent} event
     * @returns {Promise<any>}
     */
    static async _onRollConcentration(event) {
      return this.item.system.rollConcentration({ event });
    }
  };

  return ManifesterSheet;
}

/** Register the sheet for manifester items. Call from `init`, after `defineManifesterSheet`. */
export function registerManifesterSheet() {
  const sheet = defineManifesterSheet();
  foundry.applications.apps.DocumentSheetConfig.registerSheet(/** @type {any} */ (Item), MODULE_ID, sheet, {
    types: [`${MODULE_ID}.manifester`],
    makeDefault: true,
    label: "PF1-Psionics.Manifester.SheetTitle",
  });
  return sheet;
}
