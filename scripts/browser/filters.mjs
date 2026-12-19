import { MODULE_ID } from "../const.mjs";

const POWER_TYPE = `${MODULE_ID}.power`;

const _loc = (/** @type {string} */ key) => game.i18n.localize(key);

/**
 * Add config choices (key -> loc key) to a filter's observed choices, with localized labels.
 * PF1's checkbox template prints `label` as is, so config values must be localized here.
 * @param {any} filter CheckboxFilter instance
 * @param {Record<string, string>} config
 */
function addConfigChoices(filter, config) {
  const choices = filter.constructor.getChoicesFromConfig(config);
  for (const choice of choices) {
    filter.choices.set(choice.key, { key: choice.key, label: _loc(choice.label) });
  }
}

/** @type {Record<string, any> | undefined} */
let filters;

/**
 * Define the psionic browser filters. The classes extend PF1's `CheckboxFilter`, which exists once
 * PF1 has initialized, so this is called from `init` and cached.
 * @returns {Record<string, any>}
 */
export function defineFilters() {
  if (filters) return filters;
  const CheckboxFilter = pf1.applications.compendiumBrowser.filters.CheckboxFilter;
  const OR = CheckboxFilter.BOOLEAN_OPERATOR.OR;

  class PowerLevelFilter extends CheckboxFilter {
    static id = "level";
    static label = "PF1-Psionics.Powers.Level";
    static indexField = "system.level";
    static type = POWER_TYPE;
    static autoSort = false; // keep talents first

    prepareChoices() {
      this.choices = new foundry.utils.Collection();
      for (const [key, label] of Object.entries(pf1.config.psionics.powerLevels)) {
        // Collection key stays a string (render filters use it); the choice key is numeric to
        // match the numeric `system.level` (matching is `===`)
        this.choices.set(key, { key: Number(key), label: _loc(label) });
      }
    }

    /**
     * Same as PF1's spell level filter: when a "learned at" filter (manifesting class) is active,
     * match the level the selected class learns the power at, else the power's own level.
     */
    applyFilter(entry) {
      const learnedAtFilters = this.compendiumBrowser.filters.filter(
        (filter) => filter.active && filter.constructor.indexField.startsWith("system.learnedAt."),
      );
      if (learnedAtFilters.length === 0) return super.applyFilter(entry);

      const activeLevels = this.choices.filter((choice) => choice.active);
      if (activeLevels.length === 0) return true;

      return learnedAtFilters.some((filter) => {
        const learnedAt = foundry.utils.getProperty(entry, filter.constructor.indexField) ?? {};
        const activeClasses = filter.choices.filter((choice) => choice.active);
        return activeClasses.some((classChoice) => {
          const learnedLevel = learnedAt[classChoice.key];
          return activeLevels.some((levelChoice) => levelChoice.key === learnedLevel);
        });
      });
    }
  }

  class DisciplineFilter extends CheckboxFilter {
    static id = "discipline";
    static label = "PF1-Psionics.Discipline.Singular";
    static indexField = "system.discipline";
    static type = POWER_TYPE;

    prepareChoices() {
      this.choices = new foundry.utils.Collection();
      addConfigChoices(this, pf1.config.psionics.disciplines);
    }
  }

  class SubdisciplineFilter extends CheckboxFilter {
    static id = "subdiscipline";
    static label = "PF1-Psionics.Subdiscipline.Singular";
    static indexField = "system.subdiscipline";
    static type = POWER_TYPE;
    static booleanOperator = OR;

    prepareChoices() {
      super.prepareChoices();
      addConfigChoices(this, pf1.config.psionics.subdisciplines);
    }
  }

  class DescriptorFilter extends CheckboxFilter {
    static id = "descriptor";
    static label = "PF1.Descriptor";
    static indexField = "system.descriptors";
    static type = POWER_TYPE;
    static booleanOperator = OR;

    prepareChoices() {
      super.prepareChoices();
      addConfigChoices(this, pf1.config.spellDescriptors);
    }
  }

  class ManifesterClassFilter extends CheckboxFilter {
    static id = "class";
    static label = "PF1-Psionics.ManifestingClass";
    static indexField = "system.learnedAt.class";
    static type = POWER_TYPE;
    static booleanOperator = OR;

    async prepareChoices() {
      super.prepareChoices();
      // Show class names instead of identifiers
      const classNames = pf1.utils.packs.classes ?? await pf1.utils.packs.generateClassCache();
      for (const [key, choice] of this.choices.entries()) {
        const name = classNames[choice.key];
        if (name) this.choices.set(key, { key: choice.key, label: name });
      }
    }
  }

  filters = { PowerLevelFilter, DisciplineFilter, SubdisciplineFilter, DescriptorFilter, ManifesterClassFilter };
  return filters;
}
