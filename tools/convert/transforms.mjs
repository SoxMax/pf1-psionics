/**
 * 0.x -> 1.0 (PF1 v12) content conversion transforms.
 *
 * Pure functions over parsed YAML documents: no Foundry globals, no file access, inputs are never
 * mutated, generated ids are deterministic (hash of document id + path) so reruns give the same
 * output. Used by the one-shot pack conversion (Task 17) and by the scrapers (Task 18).
 *
 * Every function that can find something to review returns `{ doc, warnings }`. A warning is a
 * string `"<kind>: <document name>: <detail>"`, so callers can group by kind.
 *
 * Shapes follow the PF1 v12 data models (paths relative to the PF1 source `module/`):
 * - actions / changes / contextNotes / scriptCalls records: models/item/abstract/action-item-model.mjs
 *   and base-item-model.mjs `migrateData` (array input sets `system._pending`, which blocks updates)
 * - action fields: models/components/action.mjs `migrateData` (~315-470)
 * - conditionals / modifiers: models/components/conditional.mjs, conditional-modifier.mjs
 * - class supplements: models/item/class-model.mjs `migrateData` (~187-241) and
 *   migration/item-migration.mjs `_migrateClassAssociationsToSupplements`
 * - skill ids: migration/migration-data.mjs `OLD_SKILL_DATA`, utils/compatibility.mjs (see skill-ids.mjs)
 */

import { createHash } from "node:crypto";
import { getSkillId, replaceSkillPaths } from "./skill-ids.mjs";

const MODULE_ID = "pf1-psionics";

/** Foundry core version stamped on converted and scraped documents (`_stats.coreVersion`) */
export const CORE_VERSION = "14.371";
const POWER_TYPE = `${MODULE_ID}.power`;
const MANIFESTER_TYPE = `${MODULE_ID}.manifester`;

/** Foundry `CONST.SORT_INTEGER_DENSITY`, used by PF1 for action sort values */
const SORT_DENSITY = 100000;

/** `pf1.config.psionics.subdisciplines` keys (scripts/config.mjs) */
export const SUBDISCIPLINE_KEYS = ["charm", "compulsion", "creation", "healing", "scrying", "teleportation"];

/** PF1 v12 `pf1.config.spellDescriptors` keys (module/config.mjs ~2551) */
export const SPELL_DESCRIPTOR_KEYS = [
  "acid", "air", "chaotic", "cold", "curse", "darkness", "death", "disease", "draconic", "earth",
  "electricity", "emotion", "evil", "fear", "fire", "force", "good", "languageDependent", "lawful",
  "light", "meditative", "mindAffecting", "pain", "poison", "ruse", "shadow", "sonic", "water",
];

/**
 * @typedef {object} ConvertContext
 * @property {Record<string, string> | Map<string, string>} [buffUuidsByName] Our buffs: name -> UUID
 *   (`Compendium.pf1-psionics.buffs.Item.<id>`). `@Apply` links to them are written by name
 * @property {string[]} [subdisciplineKeys] Defaults to SUBDISCIPLINE_KEYS
 * @property {string[]} [descriptorKeys] Defaults to SPELL_DESCRIPTOR_KEYS
 */

/**
 * @typedef {object} ConvertResult
 * @property {any} doc Converted document (a new object)
 * @property {string[]} warnings `"<kind>: <document name>: <detail>"`
 */

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/**
 * Same result as PF1 v12 `pf1.utils.createTag(str)` with default options (utils/lib.mjs).
 * @param {string} str
 * @returns {string}
 */
export function createTag(str) {
  if (typeof str !== "string") return "";

  str = str
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .replaceAll(/[^a-zA-Z0-9_\s]/g, "")
    .trim();
  str = str.replace(/^\d+/, "");
  if (!str) return "";

  // Already looks like a tag
  if (/^[a-z][A-Za-z0-9_]+$/.test(str)) return str;

  return str
    .split(/\s+/)
    .map((word, index) => {
      word = word.toLowerCase();
      if (index > 0) return word.slice(0, 1).toUpperCase() + word.slice(1);
      return word;
    })
    .join("");
}

const ID_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/**
 * Deterministic alphanumeric id from a seed string.
 * @param {string} seed
 * @param {number} [length=16]
 * @returns {string}
 */
export function stableId(seed, length = 16) {
  const hash = createHash("sha256").update(seed).digest();
  let id = "";
  for (let i = 0; i < length; i++) id += ID_CHARS[hash[i] % ID_CHARS.length];
  return id;
}

/** Foundry document id: 16 alphanumeric characters */
const isFoundryId = (id) => typeof id === "string" && /^[a-zA-Z0-9]{16}$/.test(id);

/** What PF1's IDField accepts (models/fields/id-field.mjs) */
const isRecordKey = (id) => typeof id === "string" && /^[a-z\d_-]+$/i.test(id);

/**
 * `preferred` if usable and free, else a generated id not in `taken`.
 * @param {Set<string>} taken
 * @param {any} preferred
 * @param {string} seed
 * @param {number} length
 * @param {(id: any) => boolean} [isValid]
 * @returns {string}
 */
function pickId(taken, preferred, seed, length, isValid = isRecordKey) {
  if (isValid(preferred) && !taken.has(preferred)) return preferred;
  let id = stableId(seed, length);
  for (let n = 1; taken.has(id); n++) id = stableId(`${seed}#${n}`, length);
  return id;
}

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Apply `fn` to every string inside `value` (objects and arrays are rebuilt).
 * @param {any} value
 * @param {(text: string) => string} fn
 * @returns {any}
 */
function mapStrings(value, fn) {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map((entry) => mapStrings(entry, fn));
  if (isPlainObject(value)) {
    const result = {};
    for (const [key, entry] of Object.entries(value)) result[key] = mapStrings(entry, fn);
    return result;
  }
  return value;
}

/** Lowercase, letters and digits only: "mind-affecting" and "mindAffecting" compare equal */
const looseKey = (text) => String(text).toLowerCase().replaceAll(/[^a-z0-9]/g, "");

/**
 * Warning collector for one document.
 * @param {string[]} warnings
 * @param {string} docName
 * @returns {(kind: string, detail: string) => void}
 */
function warner(warnings, docName) {
  return (kind, detail) => warnings.push(`${kind}: ${docName}: ${detail}`);
}

/**
 * Re-file warnings from `rewriteLinks` (`"<kind>: <detail>"`) under the document.
 * @param {string[]} linkWarnings
 * @param {(kind: string, detail: string) => void} warn
 */
function refileWarnings(linkWarnings, warn) {
  for (const entry of linkWarnings) {
    const split = entry.indexOf(": ");
    warn(entry.slice(0, split), entry.slice(split + 2));
  }
}

// ---------------------------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------------------------

// Same patterns as the 0.x enrichers (scripts/hooks/enrichers/*.mjs on main) and PF1's own.
// Also matches native `@Apply[<name>...]`, so name links to our buffs become UUID links too.
const APPLY = /@(?<psionic>Psionic)?Apply\[(?<ident>.*?)(?:;(?<options>.*?))?\](?:\{(?<label>.*?)})?/g;
const PSIONIC_CONDITION = /@PsionicCondition\[(?<condition>\w+)(?:;(?<options>.*?))?](?:\{(?<label>.*?)})?/g;
const PSIONIC_BROWSE = /@PsionicBrowse\[(?<category>\w+)(?:;(?<options>.*?))?](?:\{(?<label>.*?)})?/g;

/**
 * Our buff's exact name for a link target: a buff name (any case) or our buff's UUID.
 * @param {ConvertContext["buffUuidsByName"]} table
 * @param {string} ident
 * @returns {string | undefined}
 */
function lookupBuffName(table, ident) {
  if (!table) return undefined;
  const entries = table instanceof Map ? [...table.entries()] : Object.entries(table);
  const exact = entries.find(([name, uuid]) => name === ident || uuid === ident);
  if (exact) return exact[0];
  const lower = ident.toLowerCase();
  return entries.find(([name]) => name.toLowerCase() === lower)?.[0];
}

/**
 * Rewrite 0.x psionic enricher links to PF1 v12 native ones:
 * - `@PsionicApply[<buff name>;opts]{label}` -> `@Apply[<buff name>;opts]{label}` with our buff's exact
 *   name (options text kept verbatim, camelCase `dFlags.*` included). Unknown buff names are left as
 *   they are, with a warning.
 * - native `@Apply[<our buff's name or UUID>...]` gets our buff's exact name too (PF1 resolves names
 *   through the world items, then world, module and system packs); other native `@Apply` links are
 *   left alone
 * - `@PsionicCondition[...]` -> `@Condition[...]` (same option syntax as PF1's enricher)
 * - `@PsionicBrowse[...]{label}` -> `@Browse[...]{label}`, with stray `[`/`]` removed from the label
 * @param {string} text
 * @param {ConvertContext} [ctx]
 * @param {string[]} [warnings] Receives `"apply-unresolved: <name>"`
 * @returns {string}
 */
export function rewriteLinks(text, ctx = {}, warnings = []) {
  if (typeof text !== "string" || !/@Psionic|@Apply\[/.test(text)) return text;

  text = text.replaceAll(APPLY, (match, psionic, ident, options, label) => {
    const target = ident.trim();
    const name = lookupBuffName(ctx.buffUuidsByName, target);
    if (!name) {
      if (psionic) warnings.push(`apply-unresolved: ${target}`);
      return match;
    }
    const optionText = options !== undefined ? `;${options}` : "";
    const labelText = label !== undefined ? `{${label}}` : "";
    return `@Apply[${name}${optionText}]${labelText}`;
  });

  text = text.replaceAll(PSIONIC_CONDITION, (match) => match.replace("@PsionicCondition[", "@Condition["));

  text = text.replaceAll(PSIONIC_BROWSE, (match, category, options, label) => {
    const optionText = options !== undefined ? `;${options}` : "";
    const cleanLabel = label?.replaceAll(/[[\]]/g, "").replaceAll(/\s+/g, " ").trim();
    const labelText = cleanLabel ? `{${cleanLabel}}` : "";
    return `@Browse[${category}${optionText}]${labelText}`;
  });

  return text;
}

// ---------------------------------------------------------------------------------------------
// Shared item pieces
// ---------------------------------------------------------------------------------------------

/**
 * Skill / resistance change and note targets.
 * `skill.per` -> `skill.perception`, `skill.crf.subSkills.alchemy` -> `skill.craft.alchemy`,
 * `pf1-psionics.psionicResistance` -> `spellResist`.
 * @param {string} target
 * @returns {string}
 */
export function convertTarget(target) {
  if (typeof target !== "string") return target;
  if (target === `${MODULE_ID}.psionicResistance`) return "spellResist";
  if (!target.startsWith("skill.")) return target;

  let id = target.slice("skill.".length).replace(".subSkills.", ".");
  const noSubskills = id.startsWith("~");
  if (noSubskills) id = id.slice(1);
  const newId = getSkillId(id);
  return `skill.${noSubskills ? "~" : ""}${newId}`;
}

/**
 * 0.x change targets PF1 v12 renamed (config.mjs `buffTargets`: the saves are `fort`/`ref`/`will`).
 * `eres.<type>` is handled separately: v12 has no energy resistance change target.
 */
const CHANGE_TARGET_RENAMES = { fortSave: "fort", refSave: "ref", willSave: "will" };

/**
 * 0.x context note targets that are not v12 `contextNoteTargets` keys (config.mjs ~3465), mapped to
 * the closest one. v12 has no damage-only target, so damage notes go to all attacks.
 */
const NOTE_TARGET_RENAMES = {
  ...CHANGE_TARGET_RENAMES,
  savingThrow: "allSavingThrows",
  skill: "skills",
  damage: "attack",
};

/** PF1 v12 `pf1.config.effectDurations` keys: the duration units a buff accepts */
const BUFF_DURATION_UNITS = ["turn", "round", "minute", "hour", "combat"];

/**
 * @param {string} target
 * @returns {string}
 */
const convertChangeTarget = (target) => CHANGE_TARGET_RENAMES[target] ?? convertTarget(target);

/**
 * @param {string} target
 * @returns {string}
 */
const convertNoteTarget = (target) => NOTE_TARGET_RENAMES[target] ?? convertTarget(target);

/**
 * Array (or record) of entries -> record keyed by id. Existing valid ids are kept.
 * @param {any} list
 * @param {object} options
 * @param {string} options.seed
 * @param {number} options.length Generated id length
 * @param {boolean} options.storeId Whether entries carry their own `_id`
 * @returns {Record<string, any>}
 */
function toRecord(list, { seed, length, storeId }) {
  if (isPlainObject(list)) return list;
  const record = {};
  const taken = new Set();
  for (const [index, entry] of (list ?? []).entries()) {
    const id = pickId(taken, entry?._id, `${seed}.${index}`, length);
    taken.add(id);
    record[id] = storeId ? { ...entry, _id: id } : entry;
  }
  return record;
}

/**
 * Map of booleans (or array) -> array of keys that are true.
 * @param {any} value
 * @returns {string[]}
 */
const trueKeys = (value) => (Array.isArray(value) ? value : Object.keys(value).filter((key) => value[key]));

/**
 * Fields every item type shares (BaseItemModel / ActionItemModel). Mutates `system`.
 * @param {any} system
 * @param {string} docId
 * @param {(kind: string, detail: string) => void} warn
 */
function convertCommonSystem(system, docId, warn) {
  // Context notes: no _id inside (models/components/context-note.mjs), PF1 uses 8-character keys
  if (system.contextNotes !== undefined) {
    const notes = toRecord(system.contextNotes, { seed: `${docId}.contextNote`, length: 8, storeId: false });
    for (const note of Object.values(notes)) {
      if (note?.target !== undefined) note.target = convertNoteTarget(note.target);
      if (note?.target === "misc") warn("note-target-misc", "context note target \"misc\" is not a PF1 target; pick a real one");
    }
    system.contextNotes = notes;
  }

  if (system.scriptCalls !== undefined) {
    system.scriptCalls = toRecord(system.scriptCalls, { seed: `${docId}.scriptCall`, length: 8, storeId: true });
  }

  // Item-level attack/effect notes -> notes record (ActionItemModel.migrateData)
  if (system.attackNotes !== undefined || system.effectNotes !== undefined) {
    system.notes = isPlainObject(system.notes) ? system.notes : {};
    const taken = new Set(Object.keys(system.notes));
    const add = (text, type, index) => {
      const id = pickId(taken, undefined, `${docId}.note.${type}.${index}`, 16);
      taken.add(id);
      system.notes[id] = { text, type };
    };
    (system.attackNotes ?? []).forEach((text, index) => add(text, "footer", index));
    (system.effectNotes ?? []).forEach((text, index) => add(text, "effect", index));
    delete system.attackNotes;
    delete system.effectNotes;
  }

  // Dictionary/boolean flags (BaseItemModel.migrateData)
  if (system.flags) {
    if (system.flags.boolean !== undefined && !Array.isArray(system.flags.boolean)) {
      system.flags.boolean = trueKeys(system.flags.boolean);
    }
    if (Array.isArray(system.flags.dictionary)) {
      system.flags.dictionary = Object.fromEntries(system.flags.dictionary);
    }
  }

  // Change flags: Record<string, boolean> -> string[] (BaseItemModel.migrateData)
  if (system.changeFlags !== undefined && !Array.isArray(system.changeFlags)) {
    const flags = trueKeys(system.changeFlags);
    if (flags.includes("noEncumbrance")) {
      flags.splice(flags.indexOf("noEncumbrance"), 1, "noMediumEncumbrance", "noHeavyEncumbrance");
    }
    const unique = [...new Set(flags)];
    if (unique.length) system.changeFlags = unique;
    else delete system.changeFlags;
  }

  // Class skills: Record<string, boolean> -> new skill ids (BaseItemModel.migrateData + _migrateLegacyIds)
  if (system.classSkills !== undefined) {
    const skills = trueKeys(system.classSkills).map((id) => getSkillId(id));
    if (skills.length) system.classSkills = skills;
    else delete system.classSkills;
  }

  if (system.actions !== undefined) {
    system.actions = convertActions(system.actions, docId, warn);
  }
}

/**
 * Declare every dictionary flag the item's data references (`@item.dFlags.X`) with default 0, so
 * buffs applied without augments evaluate cleanly and the apply hook has camelCase keys to match.
 * Fixes bare `@augmentX` references (not valid roll data) to `@item.dFlags.augmentX`.
 * Mutates `system`.
 * @param {any} system
 * @param {(kind: string, detail: string) => void} warn
 */
function declareDictionaryFlags(system, warn) {
  const dictionary = system.flags?.dictionary ?? {};

  // Bare dictionary flag references, e.g. `sizeRoll(1, 4, @size+@augmentBonus)`. Only `augment*`
  // keys, to stay clear of real roll data names.
  const bareKeys = Object.keys(dictionary).filter((key) => /^augment[A-Z]\w*$/.test(key));
  for (const key of bareKeys) {
    const bare = new RegExp(`@${key}\\b`, "g");
    let fixed = false;
    const rewritten = mapStrings(system, (text) => {
      if (!bare.test(text)) return text;
      bare.lastIndex = 0;
      fixed = true;
      return text.replaceAll(bare, `@item.dFlags.${key}`);
    });
    if (fixed) {
      Object.assign(system, rewritten);
      warn("bare-dflag", `@${key} -> @item.dFlags.${key}`);
    }
  }

  const text = JSON.stringify(system);
  const referenced = new Set([...text.matchAll(/@item\.dFlags\.(\w+)/g)].map((match) => match[1]));
  if (referenced.size) {
    system.flags ??= {};
    system.flags.dictionary ??= {};
    for (const key of referenced) system.flags.dictionary[key] ??= 0;
  }

  const booleans = new Set(system.flags?.boolean ?? []);
  for (const match of text.matchAll(/@item\.bFlags\.(\w+)/g)) {
    if (!booleans.has(match[1])) warn("bflag-undeclared", match[1]);
  }
}

// ---------------------------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------------------------

/**
 * PF1 `_migrateConditionalModifier` (migration/action-migration.mjs). Mutates `modifier`.
 * @param {any} modifier
 */
function fixModifier(modifier) {
  if (modifier.target === "effect" && ["dc", "cl"].includes(modifier.subTarget)) {
    modifier.target = modifier.subTarget;
    delete modifier.subTarget;
  }
  if (modifier.target === "misc" && modifier.subTarget === "charges") {
    modifier.target = "charges";
    delete modifier.subTarget;
  }
  if (["cl", "dc"].includes(modifier.target)) delete modifier.subTarget;
}

/**
 * @param {any} actions Array (0.x) or record
 * @param {string} docId
 * @param {(kind: string, detail: string) => void} warn
 * @returns {Record<string, any>}
 */
function convertActions(actions, docId, warn) {
  const isArray = Array.isArray(actions);
  const list = isArray ? actions : Object.values(actions ?? {});
  const record = {};
  const taken = new Set();
  for (const [index, action] of list.entries()) {
    const id = pickId(taken, action?._id, `${docId}.action.${index}`, 16);
    taken.add(id);
    const sort = isArray ? index * SORT_DENSITY : (action.sort ?? index * SORT_DENSITY);
    record[id] = convertAction({ ...action, _id: id, sort }, docId, warn);
  }
  return record;
}

/**
 * Unchained Action Economy equivalent of a standard activation, as PF1's own
 * core spells map them: standard -> action (2), round/full N -> action (3N),
 * swift/move -> action (1), immediate -> reaction; the rest keep type and cost.
 * @param {{type?: string, cost?: number}} activation
 * @returns {{type: string, cost: number}}
 */
export function unchainedActivation(activation) {
  const type = activation?.type;
  const cost = activation?.cost || 1;
  if (type === "standard") return { type: "action", cost: 2 };
  if (type === "round" || type === "full") return { type: "action", cost: 3 * cost };
  if (type === "swift" || type === "move") return { type: "action", cost: 1 };
  if (type === "immediate") return { type: "reaction", cost: 1 };
  if (type === "free") return { type: "free", cost: 1 };
  return { type: type ?? "nonaction", cost };
}

/**
 * One action, PF1 v12 shape. `action` is already a private copy.
 * @param {any} action
 * @param {string} docId
 * @param {(kind: string, detail: string) => void} warn
 * @returns {any}
 */
function convertAction(action, docId, warn) {
  // Activation: PF1 key is `full` (not fullRound), cost minimum is 1, then derive unchained
  if (action.activation) {
    const activation = action.activation;
    if (activation.type === "fullRound") activation.type = "full";
    if (activation.cost === 0) delete activation.cost;
    activation.unchained = unchainedActivation(activation);
  }

  // Uses (Action.migrateData)
  if (action.uses) {
    const uses = action.uses;
    if (uses.autoDeductCharges === false) uses.cost = "0";
    else if (uses.autoDeductCharges === true) uses.cost = "1";
    if (uses.autoDeductChargesCost !== undefined) uses.cost ??= uses.autoDeductChargesCost;
    delete uses.autoDeductCharges;
    delete uses.autoDeductChargesCost;
    if (Object.keys(uses).length === 0) delete action.uses;
  }

  // measureTemplate -> areaTemplate (Action.migrateData, @since PF1 v12)
  if (action.measureTemplate) {
    action.areaTemplate ??= action.measureTemplate;
    delete action.measureTemplate;
  }
  if (action.areaTemplate) {
    const template = action.areaTemplate;
    if (template.customColor) template.color ||= template.customColor;
    if (template.customTexture) template.texture ||= template.customTexture;
    if (template.area) template.expansion ??= template.area;
    for (const key of ["customColor", "customTexture", "overrideColor", "overrideTexture", "area"]) {
      delete template[key];
    }
    if (template.type === "ray") template.type = "line";
    else if (template.type === "rect") template.type = "rectangle";
  }

  // Action attack/effect notes (Action.migrateData, @since v11)
  if (action.effectNotes || action.attackNotes) {
    action.notes ??= {};
    if (action.effectNotes && !action.notes.effect?.length) action.notes.effect = action.effectNotes;
    if (action.attackNotes && !action.notes.footer?.length) action.notes.footer = action.attackNotes;
    delete action.effectNotes;
    delete action.attackNotes;
  }

  // Conditionals and modifiers -> records (Conditional / Action migrateData, @since PF1 v12)
  const conditionals = toRecord(action.conditionals, {
    seed: `${docId}.${action._id}.conditional`,
    length: 16,
    storeId: true,
  });
  for (const [condId, conditional] of Object.entries(conditionals)) {
    const modifiers = toRecord(conditional.modifiers, {
      seed: `${docId}.${action._id}.${condId}.modifier`,
      length: 16,
      storeId: true,
    });
    for (const modifier of Object.values(modifiers)) fixModifier(modifier);
    conditionals[condId] = { ...conditional, modifiers };
  }
  action.conditionals = conditionals;

  if (Array.isArray(action.augments)) {
    convertAugments(action, action.augments, docId, warn);
  }
  delete action.augments;

  if (Object.keys(action.conditionals).length === 0) delete action.conditionals;

  return action;
}

/**
 * Scaled formula for a numeric bonus: `N*@augments.tag`, fractions floored (0.x summed the
 * bonus per use, then floored the total).
 * @param {any} value
 * @param {string} tag
 * @returns {string | null}
 */
function scaledNumber(value, tag) {
  const number = Number(value);
  if (value === "" || value === null || !Number.isFinite(number)) return null;
  if (Number.isInteger(number)) return `${number} * @augments.${tag}`;
  return `floor(${number} * @augments.${tag})`;
}

/**
 * Scaled formula for a 0.x `damageBonus`: `1dN` -> `(@augments.tag)dN`, `2d6` -> `(2*@augments.tag)d6`,
 * `10` -> `10*@augments.tag`.
 * @param {any} value
 * @param {string} tag
 * @returns {string | null}
 */
function scaledDamage(value, tag) {
  const text = String(value).replaceAll(/\s+/g, "");
  const dice = /^(\d+)d(\d+)$/.exec(text);
  if (dice) {
    const count = Number(dice[1]);
    if (count === 1) return `(@augments.${tag})d${dice[2]}`;
    return `(${count} * @augments.${tag})d${dice[2]}`;
  }
  if (/^\d+$/.test(text)) return `${Number(text)} * @augments.${tag}`;
  return null;
}

/**
 * 0.x augments -> conditionals (modifiers per the spec conversion table, plus a `charges`
 * modifier for the PP cost) and metadata in `action.flags["pf1-psionics"].augments[conditionalId]`.
 * Mutates `action`.
 * @param {any} action
 * @param {any[]} augments
 * @param {string} docId
 * @param {(kind: string, detail: string) => void} warn
 */
function convertAugments(action, augments, docId, warn) {
  const where = `action "${action.name ?? action._id}"`;
  const damageParts = action.damage?.parts ?? [];
  const damageFormulas = damageParts.map((part) => String(part?.formula ?? "")).join(" ");
  const damageTypes = [...(damageParts[0]?.types ?? [])];
  const saveDC = String(action.save?.dc ?? "");

  action.flags = isPlainObject(action.flags) ? action.flags : {};
  action.flags[MODULE_ID] ??= {};
  action.flags[MODULE_ID].augments ??= {};
  const metadata = action.flags[MODULE_ID].augments;

  const tags = new Set();
  for (const [index, augment] of augments.entries()) {
    const taken = new Set(Object.keys(action.conditionals));
    const id = pickId(taken, augment._id, `${docId}.${action._id}.augment.${index}`, 16, isFoundryId);
    // The runtime key is always createTag(conditional name), so the name must yield one
    let name = augment.name || `Augment ${index + 1}`;
    let tag = createTag(name);
    if (!tag) {
      name = `Augment ${index + 1}`;
      tag = createTag(name);
      warn("augment-tag", `${where}: no tag from name "${augment.name}", renamed to "${name}"`);
    }
    if (augment.tag && augment.tag !== tag) {
      warn("augment-tag-name", `${where}: 0.x tag "${augment.tag}" differs from name "${name}" (@augments.${tag}); rename the augment`);
    }
    if (tags.has(tag)) warn("augment-duplicate-tag", `${where}: @augments.${tag} used by two augments`);
    tags.add(tag);

    const modifiers = {};
    const addModifier = (kind, data) => {
      const modifierId = stableId(`${docId}.${action._id}.${id}.${kind}`);
      modifiers[modifierId] = { _id: modifierId, ...data };
    };

    const effectNotes = [...(augment.effectNotes ?? [])];
    const footerNotes = [...(augment.footerNotes ?? [])];
    const augmentWhere = `${where}, augment "${name}"`;

    for (const [effect, value] of Object.entries(augment.effects ?? {})) {
      if (value === null || value === undefined || value === "") continue;
      switch (effect) {
        case "damageBonus": {
          const formula = scaledDamage(value, tag);
          if (!formula) {
            warn("augment-effect-unmatched", `${augmentWhere}: damageBonus "${value}"`);
            break;
          }
          const modifier = { formula, target: "damage", subTarget: "allDamage" };
          if (damageTypes.length) modifier.damageType = [...damageTypes];
          else warn("damage-type-missing", `${augmentWhere}: damage modifier "${formula}" has no damage type`);
          addModifier("damage", modifier);
          if (damageFormulas.includes(`@augments.${tag}`)) {
            warn("augment-double-count", `${augmentWhere}: damage formula already uses @augments.${tag} and damageBonus adds "${value}"`);
          }
          break;
        }
        case "dcBonus":
        case "clBonus": {
          const target = effect === "dcBonus" ? "dc" : "cl";
          const formula = scaledNumber(value, tag);
          if (!formula) {
            warn("augment-effect-unmatched", `${augmentWhere}: ${effect} "${value}"`);
            break;
          }
          addModifier(target, { formula, target });
          if (target === "dc" && saveDC.includes(`@augments.${tag}`)) {
            warn("augment-double-count", `${augmentWhere}: save DC already uses @augments.${tag} and dcBonus adds ${value}`);
          }
          break;
        }
        case "durationMultiplier":
          if (Number(value) !== 1) {
            warn("augment-duration-multiplier", `${augmentWhere}: x${value} per use dropped; rewrite the duration formula with @augments.${tag}`);
          }
          break;
        case "damageMult":
          if (Number(value) !== 1) warn("augment-damage-mult", `${augmentWhere}: damageMult ${value} dropped`);
          break;
        case "special":
          effectNotes.push(String(value));
          warn("augment-special", `${augmentWhere}: "special" moved to effect notes; review`);
          break;
        default:
          warn("augment-effect-unknown", `${augmentWhere}: ${effect}=${JSON.stringify(value)}`);
      }
    }

    const cost = Number(augment.cost) || 0;
    addModifier("charges", { formula: `${cost} * @augments.${tag}`, target: "charges" });

    action.conditionals[id] = { _id: id, name, modifiers };
    metadata[id] = {
      cost,
      maxUses: augment.maxUses ?? null,
      requiresFocus: augment.requiresFocus === true,
      effectNotes,
      footerNotes,
    };
  }

  foldAugmentEffects(action, warn);
}

/**
 * Move augment effects into the action's own formulas: the augment editor shows no effects, so an
 * augment conditional keeps only its `charges` modifier. `dc` effects join the save DC offset,
 * `damage` effects the damage part of the same type (or a new part). Other targets stay, with a
 * warning. Mutates `action` (v12 source).
 * @param {any} action
 * @param {(kind: string, detail: string) => void} warn
 */
export function foldAugmentEffects(action, warn) {
  const where = `action "${action.name ?? action._id}"`;
  const augmentIds = Object.keys(action.flags?.[MODULE_ID]?.augments ?? {});
  const join = (/** @type {unknown} */ old, /** @type {string} */ formula) => (old ? `${old} + ${formula}` : formula);

  for (const id of augmentIds) {
    const modifiers = action.conditionals?.[id]?.modifiers ?? {};
    for (const [modifierId, modifier] of Object.entries(modifiers)) {
      if (modifier.target === "charges") continue;

      if (modifier.target === "dc") {
        action.save = isPlainObject(action.save) ? action.save : {};
        action.save.dc = join(action.save.dc, modifier.formula);
      }
      else if (modifier.target === "damage") {
        action.damage = isPlainObject(action.damage) ? action.damage : {};
        action.damage.parts = Array.isArray(action.damage.parts) ? action.damage.parts : [];
        const parts = action.damage.parts;
        const types = Array.isArray(modifier.damageType) ? modifier.damageType : [];
        const sameTypes = (/** @type {any} */ part) => {
          const partTypes = [...(part.types ?? [])];
          return partTypes.length === types.length && types.every((type) => partTypes.includes(type));
        };
        const part = types.length ? parts.find(sameTypes) : parts[0];
        if (part) part.formula = join(part.formula, modifier.formula);
        else parts.push({ formula: modifier.formula, types: [...types] });
      }
      else {
        warn("augment-effect-unfolded", `${where}, augment "${action.conditionals[id].name}": ${modifier.target} "${modifier.formula}" kept on the conditional`);
        continue;
      }
      delete modifiers[modifierId];
    }
  }
}

/**
 * Keys of an action's augments: `createTag(conditional name)`, as the runtime derives them.
 * @param {any} action
 * @returns {Set<string>}
 */
function augmentTags(action) {
  const ids = Object.keys(action.flags?.[MODULE_ID]?.augments ?? {});
  return new Set(ids.map((id) => createTag(action.conditionals?.[id]?.name ?? "")).filter(Boolean));
}

/**
 * `@augment.<x>` (0.x) -> `@augments.<x>` when the power has an augment tagged `x`.
 * `@augment.totalCost` stays (still provided). Anything else is left alone and reported.
 * @param {any} system
 * @param {Set<string>} tags
 * @param {(kind: string, detail: string) => void} warn
 * @returns {any}
 */
function rewriteAugmentRefs(system, tags, warn) {
  return mapStrings(system, (text) => {
    if (!text.includes("@augment")) return text;
    text = text.replaceAll(/@augment\.(\w+)/g, (match, key) => {
      if (key === "totalCost") return match;
      if (tags.has(key)) return `@augments.${key}`;
      warn("augment-ref", `cannot map ${match}`);
      return match;
    });
    if (/@augment(?![\w.])/.test(text)) warn("augment-ref", "bare @augment");
    return text;
  });
}

/**
 * Report `@augments.<tag>` references in an action that no augment of that action defines.
 * @param {Record<string, any>} actions
 * @param {(kind: string, detail: string) => void} warn
 */
function checkAugmentRefs(actions, warn) {
  for (const action of Object.values(actions ?? {})) {
    const tags = augmentTags(action);
    const found = new Set([...JSON.stringify(action).matchAll(/@augments\.(\w+)/g)].map((match) => match[1]));
    for (const tag of found) {
      if (!tags.has(tag)) warn("augments-ref-unknown", `action "${action.name ?? action._id}": @augments.${tag}`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Public conversions
// ---------------------------------------------------------------------------------------------

/**
 * @param {any} values Array, string, Set-like object ({value/base, custom}) or undefined
 * @returns {string[] | undefined}
 */
function traitArray(values) {
  if (values === undefined || values === null) return undefined;
  if (typeof values === "string") return values ? [values] : [];
  if (Array.isArray(values)) return values;
  if (isPlainObject(values)) {
    const custom = typeof values.custom === "string" ? values.custom.split(";") : (values.custom ?? []);
    return [...(values.value ?? values.base ?? []), ...custom].map((v) => String(v).trim()).filter(Boolean);
  }
  return undefined;
}

/**
 * Map values onto config keys (loose match). Unknown values are kept as custom text.
 * @param {string[]} values
 * @param {string[]} keys
 * @param {string} kind Warning kind for unknown values
 * @param {(kind: string, detail: string) => void} warn
 * @returns {string[]}
 */
function normalizeTrait(values, keys, kind, warn) {
  const byLooseKey = new Map(keys.map((key) => [looseKey(key), key]));
  const result = [];
  for (const value of values) {
    const key = byLooseKey.get(looseKey(value));
    if (key) result.push(key);
    else {
      warn(kind, `"${value}"`);
      result.push(value);
    }
  }
  return [...new Set(result)];
}

/**
 * Convert a 0.x `pf1-psionics.power` document to the 1.0 PowerModel shape
 * (scripts/models/power-model.mjs on PF1 v12 ActionItemModel).
 * @param {any} input
 * @param {ConvertContext} [ctx]
 * @returns {ConvertResult}
 */
export function convertPower(input, ctx = {}) {
  const doc = structuredClone(input);
  const warnings = [];
  const warn = warner(warnings, doc.name ?? doc._id);
  const system = doc.system ?? {};
  const docId = doc._id ?? doc.name ?? "";

  // 0.x leftovers
  for (const key of ["filePathFields", "htmlFields", "known", "prepared", "augments"]) delete system[key];
  if (system.manifestor !== undefined) {
    system.manifester ||= system.manifestor;
    delete system.manifestor;
  }
  if (system.manifester === "" || system.manifester === null) delete system.manifester;

  if ("sr" in system) {
    system.pr ??= system.sr !== false;
    delete system.sr;
  }

  if (system.uses) {
    if (system.uses.autoDeductCharges === false) system.uses.cost ??= "0";
    if (system.uses.autoDeductChargesCost !== undefined) system.uses.cost ??= system.uses.autoDeductChargesCost;
    delete system.uses.autoDeductCharges;
    delete system.uses.autoDeductChargesCost;
    if (Object.keys(system.uses).length === 0) delete system.uses;
  }

  // PF1 activation key is `full` (abilityActivationTypes), manifestTime uses the same keys
  if (system.manifestTime?.units === "fullRound") system.manifestTime.units = "full";

  if (system.display && "olefactory" in system.display) {
    system.display.olfactory ??= system.display.olefactory;
    delete system.display.olefactory;
  }

  if (typeof system.level === "string") system.level = parseInt(system.level) || 0;

  const subdisciplines = traitArray(system.subdiscipline);
  if (subdisciplines) {
    system.subdiscipline = normalizeTrait(subdisciplines, ctx.subdisciplineKeys ?? SUBDISCIPLINE_KEYS, "subdiscipline-unknown", warn);
  }
  const descriptors = traitArray(system.descriptors);
  if (descriptors) {
    system.descriptors = normalizeTrait(descriptors, ctx.descriptorKeys ?? SPELL_DESCRIPTOR_KEYS, "descriptor-unknown", warn);
  }

  // Powers have no changes (PowerModel defineSchema({ changes: false }))
  if (system.changes !== undefined) {
    const count = Array.isArray(system.changes) ? system.changes.length : Object.keys(system.changes).length;
    if (count) warn("power-changes-dropped", `${count} change(s)`);
    delete system.changes;
  }

  convertCommonSystem(system, docId, warn);

  // Text rewrites over the whole system data
  const tags = new Set();
  for (const action of Object.values(system.actions ?? {})) {
    for (const tag of augmentTags(action)) tags.add(tag);
  }
  const linkWarnings = [];
  let rewritten = rewriteAugmentRefs(system, tags, warn);
  rewritten = mapStrings(rewritten, (text) => replaceSkillPaths(rewriteLinks(text, ctx, linkWarnings)));
  refileWarnings(linkWarnings, warn);
  checkAugmentRefs(rewritten.actions, warn);

  doc.system = rewritten;
  return { doc, warnings };
}

/**
 * Convert a 0.x PF1-native item (buff, feat, class, race, ...) to the PF1 v12 shape.
 * @param {any} input
 * @param {ConvertContext} [ctx]
 * @returns {ConvertResult}
 */
export function convertNativeItem(input, ctx = {}) {
  const doc = structuredClone(input);
  const warnings = [];
  const warn = warner(warnings, doc.name ?? doc._id);
  const system = doc.system ?? {};
  const docId = doc._id ?? doc.name ?? "";

  delete system.featType;
  delete system.manifesting;

  // Changes: _id kept (models/components/change.mjs, 8-character default)
  if (system.changes !== undefined) {
    const changes = toRecord(system.changes, { seed: `${docId}.change`, length: 8, storeId: true });
    for (const [id, change] of Object.entries(changes)) {
      if (change.target === undefined) continue;
      // Energy resistance is an item field in v12 (BaseItemModel `eres`), not a change target
      const eresType = /^eres\.(\w+)$/.exec(change.target)?.[1];
      if (eresType) {
        system.eres = Array.isArray(system.eres) ? system.eres : [];
        system.eres.push({ formula: String(change.formula ?? ""), types: [eresType] });
        delete changes[id];
        continue;
      }
      change.target = convertChangeTarget(change.target);
    }
    system.changes = changes;
  }

  const durationUnits = system.duration?.units;
  if (doc.type === "buff" && durationUnits && !BUFF_DURATION_UNITS.includes(durationUnits)) {
    warn("buff-duration-units", `duration units "${durationUnits}" are not a buff duration (${BUFF_DURATION_UNITS.join(", ")})`);
  }

  // Class associations -> supplements (ClassModel.migrateData marks them _pending otherwise)
  if (system.links?.classAssociations !== undefined) {
    const associations = system.links.classAssociations ?? [];
    system.links.supplements = [...(system.links.supplements ?? []), ...associations];
    delete system.links.classAssociations;
  }

  convertCommonSystem(system, docId, warn);

  const linkWarnings = [];
  const rewritten = mapStrings(system, (text) => replaceSkillPaths(rewriteLinks(text, ctx, linkWarnings)));
  refileWarnings(linkWarnings, warn);
  declareDictionaryFlags(rewritten, warn);

  doc.system = rewritten;
  return { doc, warnings };
}

/**
 * The manifester item for a 0.x class with `system.manifesting`, or null when the class does not
 * manifest (no `manifesting` or progression "none"). Fields per scripts/models/manifester-model.mjs.
 * The id is derived from the class id, so reruns give the same item.
 * @param {any} classDoc 0.x class document (before or after convertNativeItem; reads `manifesting`
 *   from the 0.x data, so pass the original)
 * @returns {any | null}
 */
export function manifesterForClass(classDoc) {
  const manifesting = classDoc?.system?.manifesting;
  if (!manifesting?.progression || manifesting.progression === "none") return null;

  const tag = classDoc.system.tag || createTag(classDoc.name);
  const _id = stableId(`${classDoc._id}.manifester`);
  return {
    _id,
    _key: `!items!${_id}`,
    name: `${classDoc.name} Manifesting`,
    type: MANIFESTER_TYPE,
    img: classDoc.img,
    system: {
      identifier: tag,
      class: tag,
      ability: manifesting.ability || "int",
      progression: manifesting.progression,
      talents: manifesting.cantrips ?? true,
    },
  };
}

/**
 * Power `learnedAt.class` keys -> class tags (`psychic warrior` -> `psychicWarrior`). Two keys that
 * land on the same tag keep the lower level. Mutates `system`.
 * @param {any} system Converted power system data
 * @param {(kind: string, detail: string) => void} warn
 */
export function normalizeLearnedAt(system, warn) {
  const learned = system.learnedAt?.class;
  if (!learned) return;
  const result = {};
  for (const [key, level] of Object.entries(learned)) {
    const tag = createTag(key);
    if (!tag) {
      warn("learned-at-key", `"${key}" has no tag form; dropped`);
      continue;
    }
    result[tag] = tag in result ? Math.min(result[tag], level) : level;
  }
  system.learnedAt.class = result;
}

/**
 * Convert a 0.x class: the item itself, its tag normalized to `createTag(name)` (PF1 sanitizes tags
 * on edit, so `psychic-warrior` would lose its hyphen and break links), and its manifester item.
 * The class gets a level 1 `links.supplements` entry for the manifester so PF1 creates it
 * (with `system.class` set to the class tag) when the class is added to an actor.
 * The caller sets the manifester's `folder` and `_stats`.
 * @param {any} original 0.x class document (needs `_id` for the manifester id)
 * @param {ConvertContext} [ctx]
 * @returns {{ doc: any, manifester: any | null, warnings: string[] }}
 */
export function convertClass(original, ctx = {}) {
  const { doc, warnings } = convertNativeItem(original, ctx);
  if (doc._stats) doc._stats.coreVersion = CORE_VERSION;
  const tag = createTag(doc.name);
  doc.system.tag = tag;

  const manifester = manifesterForClass({ ...original, system: { ...original.system, tag } });
  if (manifester) {
    const uuid = `Compendium.${MODULE_ID}.classes.Item.${manifester._id}`;
    doc.system.links ??= {};
    doc.system.links.supplements ??= [];
    if (!doc.system.links.supplements.some((link) => link.uuid === uuid)) {
      doc.system.links.supplements.push({ level: 1, uuid });
    }
  }
  return { doc, manifester, warnings };
}

/**
 * Convert any packs-source document: powers and native items are converted, folders and macros
 * are returned unchanged (macros are rewritten by hand), anything else (journals) gets link rewrites.
 * A document with `_stats` gets `_stats.coreVersion` = CORE_VERSION.
 * @param {any} input
 * @param {ConvertContext} [ctx]
 * @returns {ConvertResult}
 */
export function convertDocument(input, ctx = {}) {
  const result = convertDocumentData(input, ctx);
  if (result.doc?._stats) result.doc._stats.coreVersion = CORE_VERSION;
  return result;
}

/**
 * @param {any} input
 * @param {ConvertContext} ctx
 * @returns {ConvertResult}
 */
function convertDocumentData(input, ctx) {
  const key = String(input?._key ?? "");
  if (key.startsWith("!folders!") || key.startsWith("!macros!")) return { doc: structuredClone(input), warnings: [] };
  if (input?.type === POWER_TYPE) return convertPower(input, ctx);
  if (key.startsWith("!items!") || (!key && input?.system)) return convertNativeItem(input, ctx);

  const warnings = [];
  const linkWarnings = [];
  const doc = mapStrings(input, (text) => rewriteLinks(text, ctx, linkWarnings));
  refileWarnings(linkWarnings, warner(warnings, input?.name ?? input?._id));
  return { doc, warnings };
}
