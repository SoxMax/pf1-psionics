import { MODULE_ID } from "../const.mjs";

const TEMPLATE_DIR = `modules/${MODULE_ID}/templates/power`;

/** @type {any} */
let PowerSheet;

const _loc = (/** @type {string} */ key) => game.i18n.localize(key);

/**
 * Build the PowerSheet class (AppV2 sheet for `pf1-psionics.power` items).
 *
 * Call from the `init` hook; PF1 classes only exist after the system's init.
 * Repeat calls return the same class.
 *
 * Base class: `ActionItemSheetPF`, not `SpellSheetPF`. SpellSheetPF's `_prepareContext` calls
 * `system.getProfile()` and reads spellcasting profile / spell point data, which PowerModel does
 * not have, and its sidebar and details templates are full of spell-only UI (components,
 * preparation, slots). ActionItemSheetPF gives the actions list, create/edit/duplicate/delete
 * action handling, links, changes and advanced tabs, which are what a power needs.
 *
 * Reused from PF1's spell sheet: the description template (generic; the description header
 * comes from `PowerModel#getDescription`). PF1's common header cannot be used: it includes
 * `headers/<item type>-header.hbs`, and the namespaced type has no such file.
 *
 * @returns {any} PowerSheet class
 */
export function definePowerSheet() {
  if (PowerSheet) return PowerSheet;

  const ActionItemSheetPF = pf1.applications.item.abstract.ActionItemSheetPF;
  const ItemSheetPF = pf1.applications.item.abstract.ItemSheetPF;

  PowerSheet = class PowerSheet extends ActionItemSheetPF {
    static DEFAULT_OPTIONS = {
      window: {
        icon: "fa-solid fa-brain",
      },
      actions: {
        editTraits: this._onEditTraits,
      },
    };

    static PARTS = {
      ...super.PARTS,
      header: {
        template: `${TEMPLATE_DIR}/header.hbs`,
        templates: [
          "systems/pf1/templates/internal/content-source-view.hbs",
          "systems/pf1/templates/items/parts/item-summary.hbs",
        ],
      },
      sidebar: {
        template: `${TEMPLATE_DIR}/sidebar.hbs`,
        templates: [...super.PARTS.sidebar.templates],
      },
      description: {
        ...super.PARTS.description,
        template: "systems/pf1/templates/items/tabs/spell-description.hbs",
        templates: [
          "systems/pf1/templates/items/parts/item-instructions.hbs",
          "systems/pf1/templates/items/description/spell-header.hbs",
        ],
      },
      details: {
        template: `${TEMPLATE_DIR}/details.hbs`,
        templates: [
          "systems/pf1/templates/items/parts/item-actions.hbs",
          "systems/pf1/templates/items/parts/item-action-summary.hbs",
          "systems/pf1/templates/items/parts/item-notes.hbs",
          "systems/pf1/templates/items/parts/item-tags.hbs",
          "systems/pf1/templates/items/parts/spell-descriptors.hbs",
        ],
        scrollable: [""],
      },
    };

    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      const item = this.item;
      const system = item.system;
      const actor = this.actor;

      // PF1's item-actions partial hides its limited-uses block for spells, where charges are
      // handled by the casting profile. Powers use the actor's power points the same way.
      context.isSpell = true;
      context.isAtWill = system.atWill;
      context.defaultChargeFormula = system.getDefaultChargeFormula();

      context.choices.disciplines = Object.entries(pf1.config.psionics.disciplines)
        .map(([value, label]) => ({ value, label: _loc(label) }));
      context.choices.levels = Object.entries(pf1.config.psionics.powerLevels)
        .map(([value, label]) => ({ value: Number(value), label: _loc(label) }));
      context.choices.manifestUnits = Object.entries(pf1.config.abilityActivationTypes)
        .map(([value, label]) => ({ value, label: _loc(label) }));

      // Free text (hidden) when the item is not on an actor
      if (actor) {
        const manifesters = actor.itemTypes[`${MODULE_ID}.manifester`]
          .map((m) => ({ value: m.system.identifier, label: m.name }))
          .sort((a, b) => pf1.utils.i18n.sortCollator.compare(a.label, b.label));
        // Keep a stale link selectable so saving the form does not silently blank it
        const stored = system._source.manifester;
        if (stored && !manifesters.some((m) => m.value === stored)) manifesters.push({ value: stored, label: stored });
        context.choices.manifesters = manifesters;
      }

      // PF1's sheet prepares `descriptors` (and `subschool`) traits; add `subdiscipline`
      if (!system.subdiscipline.empty) context.traits.subdiscipline = system.subdiscipline.clone({ sheet: true });

      return context;
    }

    /** @inheritDoc */
    _prepareDetails(context, options) {
      super._prepareDetails(context, options);

      // Learned-at class labels, same as PF1's spell sheet
      const classNames = pf1.utils.packs.classes;
      const entries = Object.entries(context.system.learnedAt?.class ?? {}).map(([id, level]) => ({
        id,
        label: classNames[id] || id,
        level,
      }));
      entries.sort((a, b) => pf1.utils.i18n.sortCollator.compare(a.label, b.label));
      context.labels.learnedAtClass = entries;
    }

    /**
     * Open the trait selector. `subdiscipline` is ours: PF1's handler only knows spell
     * subschools. Everything else (descriptors, ...) goes to PF1's handler.
     *
     * @this {any}
     * @param {PointerEvent} event
     * @param {HTMLElement} target
     */
    static _onEditTraits(event, target) {
      if (target.dataset.options !== "subdiscipline") {
        return ItemSheetPF._onTraitSelector.call(this, event, target);
      }

      event.preventDefault();
      if (!this.isSafeEditable) return;

      const system = this.item.system;
      const labelFor = (/** @type {string} */ key) => {
        const label = pf1.config.psionics.subdisciplines[key];
        return label ? _loc(label) : key;
      };

      // Valid for the discipline, plus anything already set so that it is not lost
      const keys = new Set([
        ...(pf1.config.psionics.subdisciplineMap[system.discipline] ?? []),
        ...system.subdiscipline.base,
      ]);
      const choices = [...keys].map((key) => ({
        value: key,
        label: labelFor(key),
        custom: !(key in pf1.config.psionics.subdisciplines),
      }));
      choices.sort((a, b) => pf1.utils.i18n.sortCollator.compare(a.label, b.label));

      const name = target.dataset.for;
      let app = Object.values(this.item.apps).find(
        (o) => o instanceof pf1.applications.TraitSelector && o.options.name === name,
      );
      app ??= new pf1.applications.TraitSelector({
        name,
        title: _loc(target.dataset.title),
        subject: "subdiscipline",
        hasCustom: target.dataset.hasCustom !== "false",
        choices,
        document: this.item,
      });
      app.render({ force: true, focus: true });
    }
  };

  return PowerSheet;
}

/** Register the sheet for power items. Call from `init`, after `definePowerSheet`. */
export function registerPowerSheet() {
  const sheet = definePowerSheet();
  foundry.applications.apps.DocumentSheetConfig.registerSheet(/** @type {any} */ (Item), MODULE_ID, sheet, {
    types: [`${MODULE_ID}.power`],
    makeDefault: true,
    label: "PF1-Psionics.Powers.SheetTitle",
  });
  return sheet;
}
