import { MODULE_ID } from "../../scripts/const.mjs";

/** Every actor made by createTestActor() has this name; cleanupTestDocuments() deletes them by it. */
const TEST_ACTOR_NAME = "Quench Test Actor";

/**
 * Create a temporary character actor.
 * @param {object} [data] Extra actor data merged over the defaults.
 * @returns {Promise<any>} The created ActorPF.
 */
export async function createTestActor(data = {}) {
  return /** @type {any} */ (await Actor.create({ name: TEST_ACTOR_NAME, type: "character", ...data }));
}

/**
 * Create an item embedded in an actor.
 * @param {any} actor
 * @param {object} data Item data (name, type, system...).
 * @returns {Promise<any>} The created ItemPF.
 */
export async function createOwnedItem(actor, data) {
  const [item] = await actor.createEmbeddedDocuments("Item", [data]);
  return item;
}

/**
 * A psion: `level` Psion class levels, Int `int` and, unless `manifester` is false, a
 * high-progression manifester with identifier "psion". The defaults (level 5, Int 16) give
 * manifester level 5, Int modifier +3 and concentration 8.
 * @param {{level?: number, int?: number, type?: string, manifester?: boolean}} [options]
 * @returns {Promise<any>} The created ActorPF.
 */
export async function createPsion({ level = 5, int = 16, type = "character", manifester = true } = {}) {
  const actor = await createTestActor({ type });
  // Set by update: a partial `abilities` object in create data breaks PF1 actor prep
  await actor.update({ "system.abilities.int.value": int });
  await createOwnedItem(actor, { name: "Psion", type: "class", system: { tag: "psion", level } });
  if (manifester) {
    await createOwnedItem(actor, {
      name: "Psion Manifesting",
      type: `${MODULE_ID}.manifester`,
      system: { identifier: "psion", class: "psion", ability: "int", progression: "high" },
    });
  }
  actor.reset();
  return actor;
}

/**
 * Delete every test actor, including leftovers of an aborted run. index.mjs calls this after
 * each batch.
 */
export async function cleanupTestDocuments() {
  const ids = game.actors.filter((actor) => actor.name === TEST_ACTOR_NAME).map((actor) => actor.id);
  if (ids.length) await Actor.implementation.deleteDocuments(ids);
}

/**
 * Poll until `fn` returns a truthy value, and return it.
 * @param {() => any} fn May be async.
 * @param {number} [timeout] ms
 * @returns {Promise<any>}
 */
export async function waitFor(fn, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    // Check synchronously when `fn` is: an extra await here lets UI tests act a tick later
    let value = fn();
    if (value instanceof Promise) value = await value;
    if (value) return value;
    await new Promise((resolve) => globalThis.setTimeout(resolve, 50));
  }
  throw new Error(`waitFor timed out: ${fn}`);
}

/**
 * Resolves after the next render of `app`. Create it before the change that re-renders the app.
 * @param {any} app An ApplicationV2
 * @param {number} [timeout] ms
 * @returns {Promise<void>}
 */
export function nextRender(app, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const hook = /** @type {any} */ ("renderApplicationV2");
    const timer = globalThis.setTimeout(() => {
      Hooks.off(hook, id);
      reject(new Error(`${app.constructor.name} did not re-render`));
    }, timeout);
    const id = Hooks.on(hook, (/** @type {any} */ rendered) => {
      if (rendered !== app) return;
      globalThis.clearTimeout(timer);
      Hooks.off(hook, id);
      resolve();
    });
  });
}

/**
 * Change a field of a sheet (a checkbox takes a boolean), fire `change`, and wait for the sheet
 * to re-render with the saved value.
 * @param {any} app
 * @param {string} selector
 * @param {string | boolean} value
 */
export async function edit(app, selector, value) {
  const input = app.element.querySelector(selector);
  if (!input) throw new Error(`No ${selector} in ${app.constructor.name}`);
  const rendered = nextRender(app);
  if (input.type === "checkbox") input.checked = Boolean(value);
  else input.value = value;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await rendered;
}

/**
 * Run `fn` and collect the chat messages it created (leftovers from other tests are not counted).
 * @param {() => any} fn
 * @returns {Promise<{result: any, messages: any[], cleanup: () => Promise<void>}>}
 */
export async function withMessages(fn) {
  const before = new Set(game.messages.map((m) => m.id));
  const result = await fn();
  const messages = game.messages.filter((m) => !before.has(m.id));
  return { result, messages, cleanup: async () => { for (const m of messages) await m.delete(); } };
}
