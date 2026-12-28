import { MODULE_ID } from "../const.mjs";
import { defineFilters } from "./filters.mjs";

/** @type {any} */
let PsionicPowerBrowser;

/**
 * Define the psionic power compendium browser. Extends PF1's `CompendiumBrowser`, so call from
 * `init` (after PF1's own init) and keep the cached class.
 * @returns {any}
 */
export function definePsionicBrowser() {
  if (PsionicPowerBrowser) return PsionicPowerBrowser;

  const { CompendiumBrowser, filters: pf1Filters } = pf1.applications.compendiumBrowser;
  const filters = defineFilters();

  PsionicPowerBrowser = class PsionicPowerBrowser extends CompendiumBrowser {
    static typeName = "PF1-Psionics.Powers.Plural";

    static types = [`${MODULE_ID}.power`];

    static icon = "pf-icon pf-brain";

    static filterClasses = [
      pf1Filters.common.PackFilter,
      filters.DisciplineFilter,
      filters.SubdisciplineFilter,
      filters.DescriptorFilter,
      filters.ManifesterClassFilter,
      filters.PowerLevelFilter,
      pf1Filters.common.SourceFilter,
      pf1Filters.common.TagFilter,
    ];

    static sortOrders = {
      ...super.sortOrders,
      pl: {
        property: "system.level",
        label: "PF1-Psionics.Powers.Level",
        numeric: true,
      },
    };
  };

  return PsionicPowerBrowser;
}

/**
 * Register the browser with PF1. PF1 runs `registerDefault` in its init and builds
 * `pf1.applications.compendiums.*` in its own `ready`, so registering in this module's `init` is
 * early enough for both the sidebar buttons and the browser instance.
 */
export function registerPsionicBrowser() {
  const cls = definePsionicBrowser();
  pf1.applications.compendiumBrowser.CompendiumBrowser.BROWSERS.psionicPowers = cls;
}
