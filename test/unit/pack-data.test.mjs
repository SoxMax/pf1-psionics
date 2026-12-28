/**
 * Static checks over the compendium source (packs-source/**\/*.yaml): values PF1 v12 would reject,
 * ignore or drop on load. No Foundry needed; the PF1 key lists below are copied from the PF1 v12
 * source (`node tools/extract-pf1-source.mjs`, then module/config.mjs and the files named per list).
 * When PF1 adds keys, update the lists here.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { DISCIPLINE_TO_SCHOOL } from "../../scripts/data/disciplines.mjs";
import { CORE_VERSION } from "../../tools/scrapers/common.mjs";

const PACKS = path.join(import.meta.dirname, "../../packs-source");

// --- PF1 v12 config keys (module/config.mjs) -------------------------------------------------

/** `timePeriods` */
const TIME_PERIODS = ["inst", "turn", "round", "minute", "hour", "day", "week", "month", "year", "perm", "seeText", "spec"];

/** `distanceUnits` */
const DISTANCE_UNITS = ["none", "personal", "touch", "melee", "reach", "close", "medium", "long", "ft", "mi", "spec", "seeText", "unlimited"];

/** `abilityActivationTypes` */
const ACTIVATION_TYPES = ["nonaction", "passive", "free", "swift", "immediate", "move", "standard", "full", "attack", "aoo", "round", "minute", "hour", "special"];

/** `abilityTypes` */
const ABILITY_TYPES = ["na", "ex", "su", "sp"];

/** `racialTraitCategories` */
const RACIAL_TRAIT_CATEGORIES = ["defense", "featSkills", "magical", "movement", "senses", "offense", "other", "weakness"];

/** `buffTargets` keys */
const BUFF_TARGETS = [
  "acpA", "acpS", "mDexA", "mDexS", "str", "dex", "con", "int", "wis", "cha", "strMod", "dexMod", "conMod", "intMod",
  "wisMod", "chaMod", "strPen", "dexPen", "conPen", "intPen", "wisPen", "chaPen", "~strDrain", "~dexDrain", "~conDrain",
  "~intDrain", "~wisDrain", "~chaDrain", "carryStr", "carryMult", "size", "reach", "ageCategory", "ageCategoryPhysical",
  "ageCategoryMental", "skills", "unskills", "skill", "strSkills", "dexSkills", "conSkills", "intSkills", "wisSkills",
  "chaSkills", "allChecks", "strChecks", "dexChecks", "conChecks", "intChecks", "wisChecks", "chaChecks", "landSpeed",
  "climbSpeed", "swimSpeed", "burrowSpeed", "flySpeed", "allSpeeds", "flyManeuverability", "ac", "aac", "sac", "nac",
  "tac", "ffac", "bab", "~attackCore", "attack", "wattack", "sattack", "mattack", "nattack", "rattack", "tattack",
  "damage", "wdamage", "mwdamage", "rwdamage", "twdamage", "rdamage", "mdamage", "ndamage", "sdamage", "critConfirm",
  "allSavingThrows", "fort", "ref", "will", "vehicleSave", "cmb", "cmd", "ffcmd", "init", "mhp", "wounds", "vigor",
  "woundThreshold", "spellResist", "bonusFeats", "bonusSkillRanks", "cl", "castingClassLevel", "concentration", "dc",
  "asf", "senselv", "sensedv", "sensets", "sensebse", "sensebs", "sensels", "sensesc", "sensetr", "senseths",
  "skillAction", "abilityAction",
];

/**
 * Change targets with an id part, as models/actor/abstract/base-character-model.mjs
 * `getChangeTargets` parses them ("Complex targets"): `skill.<id>[.<sub>]`, `dc.school.<id>`, ...
 */
const DYNAMIC_CHANGE_TARGET = /^(skill\.~?[\w.]+|dc\.school\.\w+|cl\.(school|profile)\.\w+|concentration\.(action|profile)\.\w+|asf\.\w+|castingClassLevel\.\w+|cmb\.\w+|skillAction\.[\w.]+|abilityAction\.\w+\.\w+)$/;

/** Module change targets (scripts/config.mjs `pf1.config.buffTargets[...]`) */
const MODULE_CHANGE_TARGETS = [
  "pf1-psionics.focus",
  "pf1-psionics.powerPoints",
  "pf1-psionics.manifesterLevel",
  "pf1-psionics.concentration",
  "pf1-psionics.psionicDC",
  ...Object.entries(DISCIPLINE_TO_SCHOOL)
    .filter(([, school]) => school)
    .flatMap(([discipline]) => [`pf1-psionics.discipline.${discipline}.dc`, `pf1-psionics.discipline.${discipline}.cl`]),
];

/** `contextNoteTargets` keys, plus the module's (scripts/config.mjs) */
const CONTEXT_NOTE_TARGETS = [
  "attack", "critical", "effect", "melee", "meleeWeapon", "meleeSpell", "ranged", "rangedWeapon", "rangedSpell", "cmb",
  "allSavingThrows", "fort", "ref", "will", "skills", "strSkills", "dexSkills", "conSkills", "intSkills", "wisSkills",
  "chaSkills", "allChecks", "strChecks", "dexChecks", "conChecks", "intChecks", "wisChecks", "chaChecks", "spellEffect",
  "concentration", "cl", "ac", "cmd", "sr", "init", "landSpeed", "climbSpeed", "swimSpeed", "burrowSpeed", "flySpeed",
  "allSpeeds", "pf1-psionics.cl", "pf1-psionics.concentration",
];

/**
 * Note contexts PF1 builds from ids: documents/actor.mjs `getContextNotes`, models/item/skill-model.mjs,
 * components/action-use.mjs (`dc.school.<school>`, `cl.school.<school>` for spell school notes)
 */
const DYNAMIC_NOTE_TARGET = /^(skill\.[\w.]+|skillAction\.[\w.]+|abilityAction\.\w+\.\w+|(cl|concentration)\.profile\.\w+|concentration\.action\.\w+|(dc|cl)\.school\.\w+)$/;

// --- Pack data -------------------------------------------------------------------------------

/**
 * @param {string} dir
 * @returns {string[]}
 */
function listYaml(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return listYaml(file);
    return entry.name.endsWith(".yaml") ? [file] : [];
  });
}

const docs = listYaml(PACKS).map((file) => ({
  file: path.relative(PACKS, file),
  doc: /** @type {any} */ (yaml.load(fs.readFileSync(file, "utf8"))),
}));

const itemDocs = docs.filter(({ doc }) => String(doc?._key ?? "").startsWith("!items!"));

/** Every string in a value, depth first */
function* strings(value) {
  if (typeof value === "string") yield value;
  else if (Array.isArray(value)) for (const entry of value) yield* strings(entry);
  else if (value && typeof value === "object") for (const entry of Object.values(value)) yield* strings(entry);
}

/**
 * Run `check` over every item; it returns problem descriptions. The test fails listing them per file.
 * @param {(doc: any) => string[]} check
 */
function expectNoProblems(check) {
  const problems = itemDocs.flatMap(({ file, doc }) => check(doc).map((problem) => `${file}: ${problem}`));
  expect(problems, `\n${problems.join("\n")}\n`).toEqual([]);
}

const actionsOf = (doc) => Object.values(doc.system?.actions ?? {});

describe("pack data is valid PF1 v12 data", () => {
  it("found the packs", () => {
    expect(itemDocs.length).toBeGreaterThan(500);
  });

  it("every _id is a 16 character string (an unquoted all-digit id loads as a number)", () => {
    const bad = docs.filter(({ doc }) => doc?._id !== undefined && !/^[A-Za-z0-9]{16}$/.test(String(doc._id)) || typeof doc?._id === "number");
    expect(bad.map(({ file }) => file)).toEqual([]);
  });

  it("the classes pack indexes a class first, or PF1 leaves it out of its class name cache", () => {
    // Foundry indexes a pack in document id order and PF1 checks only the first entry's type.
    const inPack = itemDocs.filter(({ file }) => file.startsWith("classes/"));
    const first = inPack.map(({ doc }) => doc).sort((a, b) => (a._id < b._id ? -1 : 1))[0];
    expect(first.type).toBe("class");
  });

  it("a class lists its manifester first among its supplements", () => {
    const manifesterIds = new Set(itemDocs.filter(({ doc }) => doc.type === "pf1-psionics.manifester").map(({ doc }) => String(doc._id)));
    const classes = itemDocs.filter(({ doc }) => doc.type === "class");
    const problems = classes.flatMap(({ file, doc }) => {
      const uuids = (doc.system.links?.supplements ?? []).map((link) => link.uuid);
      const ownManifester = uuids.find((uuid) => manifesterIds.has(uuid.split(".").at(-1)));
      return ownManifester && uuids[0] !== ownManifester ? [file] : [];
    });
    expect(problems).toEqual([]);
  });

  it("actions, changes and action conditionals are id-keyed records, not arrays (v12 blocks updates otherwise)", () => {
    expectNoProblems((doc) => {
      const problems = [];
      if (Array.isArray(doc.system?.actions)) problems.push("system.actions is an array");
      if (Array.isArray(doc.system?.changes)) problems.push("system.changes is an array");
      for (const action of actionsOf(doc)) {
        if (Array.isArray(action.conditionals)) problems.push(`action "${action.name}" conditionals is an array`);
      }
      return problems;
    });
  });

  it(`_stats.coreVersion is ${CORE_VERSION}`, () => {
    const problems = docs
      .filter(({ doc }) => doc?._stats && doc._stats.coreVersion !== CORE_VERSION)
      .map(({ file, doc }) => `${file}: ${doc._stats.coreVersion}`);
    expect(problems, `\n${problems.join("\n")}\n`).toEqual([]);
  });

  it("action duration units are PF1 timePeriods (no conc)", () => {
    expectNoProblems((doc) => actionsOf(doc)
      .filter((action) => action.duration?.units && !TIME_PERIODS.includes(action.duration.units))
      .map((action) => `action "${action.name}" duration units "${action.duration.units}"`));
  });

  it("action range units are PF1 distanceUnits (no med)", () => {
    expectNoProblems((doc) => actionsOf(doc)
      .filter((action) => action.range?.units && !DISTANCE_UNITS.includes(action.range.units))
      .map((action) => `action "${action.name}" range units "${action.range.units}"`));
  });

  it("activation and manifestTime units are PF1 abilityActivationTypes (no fullRound)", () => {
    expectNoProblems((doc) => {
      const problems = actionsOf(doc)
        .filter((action) => action.activation?.type && !ACTIVATION_TYPES.includes(action.activation.type))
        .map((action) => `action "${action.name}" activation "${action.activation.type}"`);
      const manifestTime = doc.system?.manifestTime?.units;
      if (manifestTime && !ACTIVATION_TYPES.includes(manifestTime)) problems.push(`manifestTime "${manifestTime}"`);
      return problems;
    });
  });

  it("timed ranges and durations have formula values, not prose", () => {
    // ft/mi ranges and round..day durations are rolled; prose belongs in units "spec"
    const isProse = (value) => {
      const words = String(value ?? "").replace(/@[\w.]+/g, "").replace(/\b(floor|ceil|round|max|min|ifelse|abs)\(/g, "(");
      return /[a-z]{2,}/i.test(words);
    };
    expectNoProblems((doc) => actionsOf(doc).flatMap((action) => {
      const problems = [];
      if (["ft", "mi"].includes(action.range?.units) && isProse(action.range.value)) {
        problems.push(`action "${action.name}" range ${action.range.units} "${action.range.value}"`);
      }
      if (["round", "minute", "hour", "day"].includes(action.duration?.units) && isProse(action.duration.value)) {
        problems.push(`action "${action.name}" duration ${action.duration.units} "${action.duration.value}"`);
      }
      return problems;
    }));
  });

  it("change targets are PF1 buffTargets, dynamic PF1 targets or module targets", () => {
    const isValid = (target) => BUFF_TARGETS.includes(target) || MODULE_CHANGE_TARGETS.includes(target) || DYNAMIC_CHANGE_TARGET.test(target);
    expectNoProblems((doc) => Object.values(doc.system?.changes ?? {})
      .filter((change) => !isValid(change.target))
      .map((change) => `change target "${change.target}"`));
  });

  it("context note targets are PF1 contextNoteTargets, dynamic note contexts or module targets", () => {
    const isValid = (target) => CONTEXT_NOTE_TARGETS.includes(target) || DYNAMIC_NOTE_TARGET.test(target);
    expectNoProblems((doc) => Object.values(doc.system?.contextNotes ?? {})
      .filter((note) => !isValid(note.target))
      .map((note) => `context note target "${note.target}"`));
  });

  it("sources have no blank strings (SourceModel string fields are blank: false)", () => {
    expectNoProblems((doc) => (doc.system?.sources ?? []).flatMap((source, index) => Object.entries(source)
      .filter(([, value]) => value === "" || value === null)
      .map(([key]) => `sources[${index}].${key} is blank`)));
  });

  it("sources have no date key (SourceModel has release, date is dropped on load)", () => {
    expectNoProblems((doc) => (doc.system?.sources ?? [])
      .map((source, index) => ("date" in source ? `sources[${index}].date ${source.date}` : null))
      .filter(Boolean));
  });

  it("no relative wiki links, private-host links or leaked [[Category:]] markup", () => {
    const bad = /href="\/wiki|172\.26\.135\.170|\[\[Category:/;
    expectNoProblems((doc) => [...strings(doc.system)].filter((text) => bad.test(text)).map((text) => `"${text.match(bad)[0]}" in "${text.slice(0, 80)}..."`));
  });

  it("abilityType is a PF1 abilityTypes key when present", () => {
    expectNoProblems((doc) => {
      const abilityType = doc.system?.abilityType;
      return abilityType !== undefined && !ABILITY_TYPES.includes(abilityType) ? [`abilityType "${abilityType}"`] : [];
    });
  });

  it("racial trait categories are PF1 racialTraitCategories", () => {
    expectNoProblems((doc) => {
      const category = doc.system?.traitCategory;
      return category !== undefined && !RACIAL_TRAIT_CATEGORIES.includes(category) ? [`traitCategory "${category}"`] : [];
    });
  });

  it("tags have no hyphens (PF1 createTag output)", () => {
    expectNoProblems((doc) => [doc.system?.tag, ...(doc.system?.tags ?? [])]
      .filter((tag) => typeof tag === "string" && tag.includes("-"))
      .map((tag) => `tag "${tag}"`));
  });

  it("inline roll brackets [[ ]] are balanced", () => {
    const count = (text, token) => text.split(token).length - 1;
    expectNoProblems((doc) => [...strings(doc.system)]
      .filter((text) => count(text, "[[") !== count(text, "]]"))
      .map((text) => `unbalanced [[ ]] in "${text.slice(0, 80)}..."`));
  });
});
