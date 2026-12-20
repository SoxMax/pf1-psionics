import { MODULE_ID } from "../const.mjs";

/**
 * Psionics tab on PF1 character and NPC sheets.
 *
 * - `psionics` PART on `CharacterSheetPF` and `NPCSheetPF`; the main template places a part per
 *   primary tab, so the part shows up as soon as the primary tab exists.
 * - `manifesters` TABS group (one sub-tab per manifester item), like PF1's `spellcasting` group.
 * - Header: PP pool, psionic focus, active energy, SR (= power resistance, see transparency).
 * - Unlinked powers: powers whose `system.manifester` matches no manifester (deleted or renamed
 *   manifester, dropped on an actor without manifesters) are listed in their own section.
 * - Combat tab: `showInCombat` powers in the `combat.power` sheet section (config.mjs).
 * - Drops: a dropped power is linked to the manifester sub-tab being viewed.
 *
 * Extension mechanism: libWrapper `WRAPPER`s on `BaseCharacterSheetPF.prototype` (see
 * `registerSheetWrappers` for the justification). Each wrapper only acts on sheets whose class has
 * the `psionics` PART (character and NPC sheets); other subclasses such as `NPCLiteSheetPF`, which
 * have their own PARTS and TABS, get PF1's result unchanged.
 */

const POWER_TYPE = `${MODULE_ID}.power`;
const MANIFESTER_TYPE = `${MODULE_ID}.manifester`;
const TEMPLATE_DIR = `modules/${MODULE_ID}/templates/actor`;
const PART_ID = "psionics";
const TAB_GROUP = "manifesters";
const COMBAT_SECTION = "combat.power";

/**
 * @param {any} actor
 * @returns {any[]} manifester items in sheet order
 */
function sortedManifesters(actor) {
  const manifesters = actor.itemTypes?.[MANIFESTER_TYPE] ?? [];
  return [...manifesters].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
}

/**
 * The manifester a sheet opens on: the highest manifester level (as PF1 does for spellcasting
 * profiles).
 * @param {any} actor
 * @returns {any} manifester item, or undefined
 */
function initialManifester(actor) {
  let best;
  for (const item of sortedManifesters(actor)) {
    if (!best || item.system.cl.total > best.system.cl.total) best = item;
  }
  return best;
}

/**
 * Whether the actor gets the Psionics tab: any manifester, power, power points or focus.
 * PP/focus without a manifester covers Wild Talent, racial PP and psionic-feat-only characters;
 * powers without a manifester must stay reachable (see the unlinked section).
 * @param {any} actor
 * @returns {boolean}
 */
export function hasPsionicsTab(actor) {
  const hasManifester = sortedManifesters(actor).length > 0;
  const hasPower = (actor.itemTypes?.[POWER_TYPE]?.length ?? 0) > 0;
  const hasPowerPoints = actor.psionics.powerPoints.maximum > 0;
  const hasFocus = actor.psionics.focus.maximum > 0;
  return hasManifester || hasPower || hasPowerPoints || hasFocus;
}

/**
 * Primary tabs: insert `psionics` after `spells` (or after `skills` when PF1 removed the spells
 * tab because the actor has no spellcasting profile).
 * @param {any} actor
 * @param {{tabs: any[]}} config Already a copy (PF1's ActorSheetPF clones the static config)
 */
function addPrimaryTab(actor, config) {
  if (!hasPsionicsTab(actor)) return;
  let index = config.tabs.findIndex((t) => t.id === "spells");
  if (index < 0) index = config.tabs.findIndex((t) => t.id === "skills");
  const tab = { id: PART_ID, label: "PF1-Psionics.TabName" };
  if (index < 0) config.tabs.push(tab);
  else config.tabs.splice(index + 1, 0, tab);
}

/**
 * One sub-tab per manifester; the initial one is the highest manifester level.
 * @param {any} actor
 * @param {{tabs: any[], initial?: string}} config
 */
function addManifesterTabs(actor, config) {
  for (const item of sortedManifesters(actor)) {
    config.tabs.push({ id: item.system.identifier, label: item.name });
  }
  config.initial = initialManifester(actor)?.system.identifier;
}

/**
 * Manifester identifier a power dropped on the sheet is linked to: the viewed sub-tab when it is
 * still a manifester of the actor, else the initial (highest level) manifester, else "" (the
 * power then shows in the unlinked section). PF1 validates its spellcasting tab the same way.
 * @param {any} sheet
 * @returns {string}
 */
function dropTargetManifester(sheet) {
  const ids = sortedManifesters(sheet.actor).map((item) => item.system.identifier);
  const viewed = sheet.getCurrentTab(TAB_GROUP);
  if (ids.includes(viewed)) return viewed;
  return initialManifester(sheet.actor)?.system.identifier ?? "";
}

/**
 * Highest power level the manifester can know, from its class level and progression. Uses PF1's
 * prepared caster table, as `PowerModel#getMinimumLevels` does (high: 9th at 17, med: 6th at 16,
 * low: 4th at 13), which matches the psionic class tables.
 * @param {any} manifester ManifesterModel
 * @returns {number} -1 when the manifester has no class level
 */
function maxPowerLevel(manifester) {
  const tables = pf1.config.casterProgression.spellsPreparedPerDay.prepared;
  const table = tables[manifester.progression] ?? tables.high;
  const classLevel = Math.min(manifester.classLevel ?? 0, table.length);
  if (classLevel < 1) return -1;
  return table[classLevel - 1].length - 1;
}

/**
 * Per-level sections for one manifester's powers. Levels the manifester cannot know yet are left
 * out unless they contain powers, which are then marked invalid.
 * @param {any} manifester ManifesterModel
 * @param {any[]} powers Prepared power render data linked to this manifester
 * @returns {any[]}
 */
function prepareLevelSections(manifester, powers) {
  const template = pf1.config.sheetSections.psionics.power;
  const minLevel = manifester.talents ? 0 : 1;
  const maxLevel = maxPowerLevel(manifester);

  const sections = [];
  for (let level = 0; level <= 9; level++) {
    const items = powers.filter((p) => p.system.level === level);
    const valid = level >= minLevel && level <= maxLevel;
    if (!valid && items.length === 0) continue;
    sections.push({
      ...template,
      id: `level-${level}`,
      level,
      valid,
      label: game.i18n.localize(pf1.config.psionics.powerLevels[level]),
      items,
    });
  }
  return sections;
}

/**
 * Power point cost shown in the power row.
 * @param {any} power Prepared power render data
 */
function addPowerRowData(power) {
  const system = power.document.system;
  power.atWill = system.atWill;
  power.ppCost = system.atWill ? 0 : system.getDefaultChargeCost();
}

/**
 * Build `context.psionics` for the psionics part.
 * @param {any} sheet
 * @param {any} context
 */
function preparePsionicsContext(sheet, context) {
  const actor = sheet.actor;
  const powers = context.items.filter((i) => i.type === POWER_TYPE);
  for (const power of powers) addPowerRowData(power);

  const manifesters = [];
  for (const item of sortedManifesters(actor)) {
    const id = item.system.identifier;
    const model = item.system;
    const linked = powers.filter((p) => p.system.manifester === id);
    const category = `psionics-${id}`;
    const sections = prepareLevelSections(model, linked);
    // PF1's section filter state (`toggleFilter`, "empty" filter); same as its spellcasting tabs.
    sheet._applyItemSectionFilters(category, sections);
    manifesters.push({
      id,
      name: item.name,
      itemId: item.id,
      // Class identifier for the browse button's class filter; "_hd" (racial HD) is no class
      classId: model.class && model.class !== "_hd" ? model.class : "",
      cl: model.cl,
      concentration: model.concentration,
      powerPoints: model.powerPoints,
      range: model.range,
      tab: context.tabs[TAB_GROUP]?.[id],
      category,
      sections,
    });
  }

  const activeEnergyChoices = {};
  for (const [key, label] of Object.entries(pf1.config.psionics.activeEnergyTypes)) {
    activeEnergyChoices[key] = game.i18n.localize(label);
  }

  // Powers linked to no manifester of the actor; sorted by level, then sheet order
  const manifesterIds = new Set(manifesters.map((m) => m.id));
  const unlinked = powers
    .filter((p) => !manifesterIds.has(p.system.manifester))
    .sort((a, b) => a.system.level - b.system.level);
  for (const power of unlinked) power.levelLabel = game.i18n.localize(pf1.config.psionics.powerLevels[power.system.level] ?? "");

  context.psionics = {
    powerPoints: actor.psionics.powerPoints.toObject(),
    focus: actor.psionics.focus.toObject(),
    activeEnergy: actor.getFlag(MODULE_ID, "activeEnergy") ?? "",
    activeEnergyChoices,
    sr: actor.system.attributes?.sr?.total ?? 0,
    manifesters,
    unlinked,
  };
}

/**
 * @param {any} sheet
 * @param {HTMLElement} target
 * @returns {any} manifester item of the clicked sub-tab
 */
function manifesterFromTarget(sheet, target) {
  const tab = /** @type {HTMLElement | null} */ (target.closest("[data-manifester-id]"));
  const id = tab?.dataset.manifesterId;
  return sortedManifesters(sheet.actor).find((item) => item.system.identifier === id);
}

/**
 * `rollManifesterCasterLevel` action.
 * @this {any} sheet
 * @param {PointerEvent} event
 * @param {HTMLElement} target
 */
function onRollCasterLevel(event, target) {
  event.preventDefault();
  manifesterFromTarget(this, target)?.system.rollCasterLevel({ token: this.activeToken, event });
}

/**
 * `rollManifesterConcentration` action.
 * @this {any} sheet
 * @param {PointerEvent} event
 * @param {HTMLElement} target
 */
function onRollConcentration(event, target) {
  event.preventDefault();
  manifesterFromTarget(this, target)?.system.rollConcentration({ token: this.activeToken, event });
}

/**
 * `createPower` action: a blank power at the header's level, linked to the clicked sub-tab's
 * manifester, with its sheet opened (as PF1's spellbook "+" does for spells).
 * @this {any} sheet
 * @param {PointerEvent} event
 * @param {HTMLElement} target
 * @returns {Promise<any>} the created power
 */
async function onCreatePower(event, target) {
  event.preventDefault();
  const manifester = manifesterFromTarget(this, target);
  if (!manifester) return null;

  const level = Number(target.dataset.level) || 0;
  const identifier = manifester.system.identifier;
  const ItemClass = /** @type {any} */ (Item.implementation);
  const name = ItemClass.defaultName({ type: POWER_TYPE, parent: this.actor });
  console.log(`${MODULE_ID} | Creating level ${level} power for manifester ${identifier}`);
  const data = { name, type: POWER_TYPE, system: { level, manifester: identifier } };
  return ItemClass.create(data, { parent: this.actor, renderSheet: true });
}

/**
 * @param {any} sheet
 * @returns {boolean} whether this sheet class shows the Psionics tab at all
 */
function hasPart(sheet) {
  return PART_ID in sheet.constructor.PARTS;
}

/**
 * Wrap a `BaseCharacterSheetPF` prototype method (own or inherited from `ActorSheetPF`).
 * @param {string} method
 * @param {(this: any, wrapped: Function, ...args: any[]) => any} fn
 */
function wrapSheetMethod(method, fn) {
  libWrapper.register(MODULE_ID, `pf1.applications.actor.abstract.BaseCharacterSheetPF.prototype.${method}`, fn, "WRAPPER");
}

/**
 * libWrapper justification: PF1 v12 AppV2 actor sheets expose no hook for adding a primary tab, a
 * tab group, a template part or a drop target. Tabs come only from `_getTabsConfig`, parts from
 * `_configureRenderParts`/`_preparePartContext`, drop linking from `_alterDropItemData` and
 * `_getExistingEquivalentItem`, and section membership from `_applySectionFilter`. Assigning
 * methods onto PF1's sheet prototypes would silently break (or be broken by) other modules that
 * libWrap the same methods; libWrapper chains with them. All six are WRAPPERs on the shared base
 * class, so character and NPC sheets (and subclasses with the part) are covered.
 */
function registerSheetWrappers() {
  wrapSheetMethod("_getTabsConfig", function (wrapped, group) {
    const config = wrapped(group);
    if (!config || !hasPart(this)) return config;
    if (group === "primary") addPrimaryTab(this.actor, config);
    else if (group === TAB_GROUP) addManifesterTabs(this.actor, config);
    return config;
  });

  wrapSheetMethod("_configureRenderParts", function (wrapped, options) {
    const parts = wrapped(options);
    const part = parts[PART_ID];
    if (!part) return parts; // sheet without the part, or limited view

    if (!hasPsionicsTab(this.actor)) {
      delete parts[PART_ID];
      return parts;
    }

    for (const item of sortedManifesters(this.actor)) {
      part.scrollable.push(`.tab.manifester[data-tab="${item.system.identifier}"] .item-groups-list`);
    }
    part.scrollable.push(".unlinked-powers");
    return parts;
  });

  wrapSheetMethod("_preparePartContext", async function (wrapped, partId, context, options) {
    context = await wrapped(partId, context, options);
    if (partId === PART_ID && hasPart(this)) preparePsionicsContext(this, context);
    return context;
  });

  // Link a dropped power to the viewed manifester sub-tab, as PF1 does for spells and profiles
  wrapSheetMethod("_alterDropItemData", function (wrapped, itemData, source) {
    wrapped(itemData, source);
    if (itemData.type !== POWER_TYPE || !hasPart(this)) return;

    itemData.system ??= {};
    itemData.system.manifester = dropTargetManifester(this);
  });

  // The same power from the same source counts as existing only on the viewed manifester
  // (PF1 does this for spells and profiles)
  wrapSheetMethod("_getExistingEquivalentItem", function (wrapped, event, dropped) {
    const result = wrapped(event, dropped);
    if (dropped.type !== POWER_TYPE || !hasPart(this)) return result;

    const originUuid = pf1.utils.internal.uniformUuid(dropped._stats.compendiumSource);
    if (!originUuid) return null;

    const manifesterId = dropTargetManifester(this);
    const matches = this.actor.itemTypes[POWER_TYPE].filter(
      (i) => i.system.manifester === manifesterId
        && i.name === dropped.name
        && pf1.utils.internal.uniformUuid(i._stats.compendiumSource) === originUuid,
    );
    return matches.length === 1 ? matches[0] : null;
  });

  // The module's combat power section only takes powers flagged `showInCombat`. Not gated on the
  // part: it only changes the module's own `combat.power` section, wherever a sheet renders it.
  wrapSheetMethod("_applySectionFilter", function (wrapped, item, section) {
    const matches = wrapped(item, section);
    if (section.path !== COMBAT_SECTION) return matches;
    return matches && item.system?.showInCombat === true;
  });
}

/**
 * Install the Psionics tab on PF1's character and NPC sheets. Call from `init`, after
 * `registerConfig` (the sheet sections must exist before PF1's `setup` hook).
 */
export function registerActorPsionicsTab() {
  const { CharacterSheetPF, NPCSheetPF, abstract } = pf1.applications.actor;

  // Data additions. `_prepareContext` builds `context.tabs.<group>` for every TABS key; sheets
  // with their own TABS (NPC lite) do not get the group, and `_getTabsConfig` returns null for it.
  abstract.BaseCharacterSheetPF.TABS[TAB_GROUP] ??= { tabs: [] };

  for (const cls of [CharacterSheetPF, NPCSheetPF]) {
    cls.PARTS[PART_ID] = {
      template: `${TEMPLATE_DIR}/psionics-tab.hbs`,
      templates: [`${TEMPLATE_DIR}/manifester-body.hbs`, `${TEMPLATE_DIR}/power-row.hbs`],
      scrollable: [],
    };

    cls.DEFAULT_OPTIONS.actions = {
      ...cls.DEFAULT_OPTIONS.actions,
      rollManifesterCasterLevel: onRollCasterLevel,
      rollManifesterConcentration: onRollConcentration,
      createPower: onCreatePower,
    };
  }

  registerSheetWrappers();
}
