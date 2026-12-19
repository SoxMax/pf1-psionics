import { MODULE_ID } from "./const.mjs";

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
