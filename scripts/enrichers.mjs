import { MODULE_ID } from "./const.mjs";

/**
 * Copy the augment counts cached on an action card into its roll data, so PF1's native `@Apply`
 * `level=`, `@Condition` and card inline rolls can read `@augments.<tag>`.
 * Counts are written at `pf1.action.message.configure` (see action-use.mjs).
 * @param {any} message ChatMessagePF
 * @param {any} rollData
 */
export function onMessageRollData(message, rollData) {
  const counts = message.flags?.[MODULE_ID]?.augments;
  if (!counts) return;
  rollData.augments = { ...rollData.augments, ...counts };
}

/**
 * Find the key in `keys` that matches `name` ignoring case. PF1 lowercases link option keys,
 * the buff declares them in camelCase.
 * @param {string} name
 * @param {Iterable<string>} keys
 * @returns {string | undefined}
 */
function matchKey(name, keys) {
  const lower = name.toLowerCase();
  for (const key of keys) {
    if (key.toLowerCase() === lower) return key;
  }
  return undefined;
}

/**
 * `pf1.enricher.apply`: evaluate `dFlags.<name>` / `bFlags.<name>` link options against the
 * message roll data and write them onto the buff being created (itemData) or activated
 * (activation update data).
 * @param {any} itemData Item data for a new buff, or `{system: {active, level}}` for an existing one
 * @param {any} context `{ actor, dataset, existing, rollData, ... }`
 */
export function onApplyBuff(itemData, context) {
  const dataset = context.dataset ?? {};
  const entries = Object.entries(dataset).filter(([key]) => key.startsWith("dflags.") || key.startsWith("bflags."));
  if (entries.length === 0) return;

  // Declared flags come from the buff being applied: PF1 builds itemData from the source item
  // (compendium or world), and an existing buff carries them in its own data. A compendium UUID
  // resolves to an index entry only, so the source is not read here.
  const declaringFlags = context.existing?.system?.flags ?? itemData.system?.flags ?? {};
  const declaredDictionary = Object.keys(declaringFlags.dictionary ?? {});
  const declaredBoolean = [...(declaringFlags.boolean ?? [])];

  // `@augments.*` is absent from the roll data under `vars=target` (the target's data is used)
  const rollData = context.rollData ?? context.actor?.getRollData();

  itemData.system ??= {};
  itemData.system.flags ??= {};
  const flags = itemData.system.flags;

  // Boolean flags are a full set on update, so start from what the buff already has
  const booleansOnBuff = declaringFlags.boolean ?? [];
  const booleans = new Set(booleansOnBuff);
  let booleansChanged = false;

  for (const [key, formula] of entries) {
    const isDictionary = key.startsWith("dflags.");
    const name = key.slice("dflags.".length);
    const declared = isDictionary ? declaredDictionary : declaredBoolean;
    const canonical = matchKey(name, declared);
    if (!canonical) {
      console.warn(`${MODULE_ID} | @Apply ${dataset.name ?? dataset.uuid}: flag "${name}" is not declared on the buff, writing it as given`);
    }
    const flagName = canonical ?? name;
    const value = RollPF.safeRollSync(String(formula), rollData).total;

    if (isDictionary) {
      flags.dictionary ??= {};
      flags.dictionary[flagName] = value;
    }
    else {
      if (value) booleans.add(flagName);
      else booleans.delete(flagName);
      booleansChanged = true;
    }
  }

  if (booleansChanged) flags.boolean = [...booleans];
}

/** Register enricher hooks. Call from `init`. */
export function registerEnrichers() {
  Hooks.on(/** @type {any} */ ("pf1.message.rollData"), onMessageRollData);
  Hooks.on(/** @type {any} */ ("pf1.enricher.apply"), onApplyBuff);
}
