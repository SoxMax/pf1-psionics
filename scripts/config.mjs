import { MODULE_ID } from "./const.mjs";
import { DISCIPLINE_TO_SCHOOL } from "./data/disciplines.mjs";

/**
 * Register `pf1.config.psionics`. Call from the `init` hook
 * (PF1 reads config during its own init, which runs first).
 */
export function registerConfig() {
  const disciplines = {
    athanatism: "PF1-Psionics.Discipline.Athanatism",
    clairsentience: "PF1-Psionics.Discipline.Clairsentience",
    metacreativity: "PF1-Psionics.Discipline.Metacreativity",
    psychokinesis: "PF1-Psionics.Discipline.Psychokinesis",
    psychometabolism: "PF1-Psionics.Discipline.Psychometabolism",
    psychoportation: "PF1-Psionics.Discipline.Psychoportation",
    telepathy: "PF1-Psionics.Discipline.Telepathy",
  };

  const subdisciplines = {
    charm: "PF1.SpellSubschools.charm",
    compulsion: "PF1.SpellSubschools.compulsion",
    creation: "PF1.SpellSubschools.creation",
    healing: "PF1.SpellSubschools.healing",
    scrying: "PF1.SpellSubschools.scrying",
    teleportation: "PF1.SpellSubschools.teleportation",
  };

  const subdisciplineMap = {
    athanatism: [],
    clairsentience: ["scrying"],
    metacreativity: ["creation"],
    psychokinesis: [],
    psychometabolism: ["healing"],
    psychoportation: ["teleportation"],
    telepathy: ["charm", "compulsion"],
    misc: Object.keys(subdisciplines),
  };

  const powerLevels = {};
  for (let level = 0; level <= 9; level++) {
    powerLevels[level] = `PF1-Psionics.Powers.Levels.${level}`;
  }

  const activeEnergyTypes = {
    cold: "PF1.DamageTypes.cold.Label",
    electricity: "PF1.DamageTypes.electricity.Label",
    fire: "PF1.DamageTypes.fire.Label",
    sonic: "PF1.DamageTypes.sonic.Label",
  };

  const displays = {
    auditory: "PF1-Psionics.Powers.Display.Auditory",
    material: "PF1-Psionics.Powers.Display.Material",
    mental: "PF1-Psionics.Powers.Display.Mental",
    olfactory: "PF1-Psionics.Powers.Display.Olfactory",
    visual: "PF1-Psionics.Powers.Display.Visual",
  };

  const baseActorFilters = () => ({ actor: { exclude: ["haunt", "vehicle", "trap"] } });

  pf1.config.buffTargetCategories.psionics = {
    label: "PF1-Psionics.TabName",
    filters: baseActorFilters(),
  };

  pf1.config.buffTargets[`${MODULE_ID}.focus`] = {
    label: "PF1-Psionics.Focus.Singular",
    category: "psionics",
    sort: 260000,
    filters: baseActorFilters(),
  };

  pf1.config.buffTargets[`${MODULE_ID}.powerPoints`] = {
    label: "PF1-Psionics.PowerPoints.Singular",
    category: "psionics",
    sort: 261000,
    filters: baseActorFilters(),
  };

  // Transparency targets: `transparency.mjs` maps these to derived paths.
  const transparencyTargets = {
    manifesterLevel: { label: "PF1-Psionics.ManifesterLevel", sort: 261200, untyped: true },
    concentration: { label: "PF1.Concentration.Label", sort: 261100 },
    psionicDC: { label: "PF1-Psionics.PsionicDC", sort: 261300, untyped: true },
  };
  for (const [key, target] of Object.entries(transparencyTargets)) {
    pf1.config.buffTargets[`${MODULE_ID}.${key}`] = { ...target, category: "psionics", filters: baseActorFilters() };
  }

  // Alias for 0.x items. New content targets `spellResist`; hidden from the selector.
  pf1.config.buffTargets[`${MODULE_ID}.psionicResistance`] = {
    label: "PF1-Psionics.PsionicResistance",
    category: "defense",
    sort: 190500,
    internal: true,
    filters: baseActorFilters(),
  };

  // Discipline DC/CL targets apply to the equivalent spell school (transparency.mjs); a discipline
  // without one (psychoportation) would offer a target that changes nothing, so it gets none.
  for (const discipline of Object.keys(disciplines)) {
    if (!DISCIPLINE_TO_SCHOOL[discipline]) continue;
    const name = discipline.charAt(0).toUpperCase() + discipline.slice(1);
    pf1.config.buffTargets[`${MODULE_ID}.discipline.${discipline}.dc`] = {
      label: `PF1-Psionics.Discipline.DC.${name}`,
      category: "psionics",
      sort: 262000,
      untyped: true,
      filters: baseActorFilters(),
    };
    pf1.config.buffTargets[`${MODULE_ID}.discipline.${discipline}.cl`] = {
      label: `PF1-Psionics.Discipline.CL.${name}`,
      category: "psionics",
      sort: 263000,
      untyped: true,
      filters: baseActorFilters(),
    };
  }

  // Context-note targets used by the manifester CL / concentration rolls.
  pf1.config.contextNoteTargets[`${MODULE_ID}.cl`] = { label: "PF1.CasterLevel.Label", category: "spell" };
  pf1.config.contextNoteTargets[`${MODULE_ID}.concentration`] = { label: "PF1.Concentration.Label", category: "spell" };

  // Sheet sections. PF1's `setup` hook fills in `id`, `path`, `category` and localizes labels.
  // Combat: the section's type filter is narrowed to `showInCombat` powers by the actor sheet
  // override of `_applySectionFilter` (sheets/actor-psionics-tab.mjs).
  pf1.config.sheetSections.combat.power = {
    label: "PF1-Psionics.Powers.Plural",
    filters: [{ type: `${MODULE_ID}.power` }],
    sort: 8_100, // right after PF1's spells (8_000)
  };
  // Template for the per-level power sections on the Psionics tab (like PF1's `spells.spell`).
  pf1.config.sheetSections.psionics = {
    power: {
      label: "PF1-Psionics.Powers.Plural",
      browse: { category: "psionicPowers" },
    },
  };

  pf1.config.psionics = {
    disciplines,
    subdisciplines,
    subdisciplineMap,
    powerLevels,
    activeEnergyTypes,
    displays,
  };

  console.log(`${MODULE_ID} | config registered`);
}
