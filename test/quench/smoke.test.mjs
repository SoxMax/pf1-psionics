import { MODULE_ID } from "../../scripts/const.mjs";
import { getAugments } from "../../scripts/action/augments.mjs";
import { setAugmentCount, getUseState } from "../../scripts/action/action-use.mjs";
import { createTestActor, cleanupTestDocuments } from "./helpers.mjs";

const POWER_NAMES = ["Energy Ray", "Force Screen", "Expansion, Karak's"];
const NOISE = /pf1-psionics|deprecat|compatibility/i;
// PF1 12.0's own compendium browser uses the global `SearchFilter` (deprecated in Foundry 13);
// the warning fires when the browser first opens and is not ours.
const PF1_OWN_DEPRECATIONS = /global "SearchFilter"/;

/** Poll until `fn` returns truthy. */
async function waitFor(fn, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => globalThis.setTimeout(resolve, 50));
  }
  throw new Error(`waitFor timed out: ${fn}`);
}

/**
 * Record console errors and warnings that mention this module or a deprecation.
 * @returns {{messages: string[], stop: () => void}}
 */
function captureConsole() {
  const messages = [];
  const originals = { error: console.error, warn: console.warn };
  for (const level of /** @type {const} */ (["error", "warn"])) {
    console[level] = (...args) => {
      const text = args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : String(a))).join(" ");
      if (NOISE.test(text) && !PF1_OWN_DEPRECATIONS.test(text)) messages.push(`[${level}] ${text.slice(0, 400)}`);
      originals[level].apply(console, args);
    };
  }
  return { messages, stop: () => Object.assign(console, originals) };
}

/** Add the compendium power to the actor, linked to the psion manifester. */
async function addPower(actor, name) {
  const pack = /** @type {any} */ (game.packs.get(`${MODULE_ID}.powers`));
  const entry = pack.index.find((e) => e.name === name);
  if (!entry) throw new Error(`Power "${name}" not in the powers pack`);
  const data = /** @type {any} */ (game.items.fromCompendium(await pack.getDocument(entry._id)));
  data.system.manifester = "psion";
  const [item] = await actor.createEmbeddedDocuments("Item", [data]);
  return item;
}

/** Use the power's first augmentable action with its first augment set to 1. */
async function useAugmented(item) {
  const action = item.actions.find((a) => getAugments(a).length) ?? item.defaultAction;
  const [augment] = getAugments(action);
  const hookId = Hooks.on(/** @type {any} */ ("pf1.action.init"), (/** @type {any} */ actionUse) => {
    if (actionUse.item === item && augment) setAugmentCount(actionUse, augment.id, 1);
  });
  try {
    const result = await item.use({ actionId: action.id, skipDialog: true, chatMessage: true });
    await getUseState(result)?.focusExpended;
    return result;
  }
  finally {
    Hooks.off(/** @type {any} */ ("pf1.action.init"), hookId);
  }
}

export function registerSmokeTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.smoke`,
    ({ describe, it, after, assert }) => {
      const messageIds = [];

      after(async function () {
        this.timeout(60000);
        await pf1.applications.compendiums.psionicPowers?.close();
        for (const id of messageIds) await game.messages.get(id)?.delete();
        await cleanupTestDocuments();
      });

      describe("smoke", () => {
        it("module is active on PF1 12+", () => {
          assert.isTrue(game.modules.get(MODULE_ID).active);
          assert.isTrue(foundry.utils.isNewerVersion(game.system.version, "11.99"));
        });

        it("flow: class, powers, augmented use, rest, buff, browser raises no module errors or deprecations", async function () {
          this.timeout(120000);
          const capture = captureConsole();
          try {
            // Character with the psion class from the compendium: the manifester appears
            const actor = await createTestActor();
            await actor.update({ "system.abilities.int.value": 30 });
            const classPack = /** @type {any} */ (game.packs.get(`${MODULE_ID}.classes`));
            const psionEntry = classPack.index.find((e) => e.type === "class" && e.name === "Psion");
            const psion = /** @type {any} */ (game.items.fromCompendium(await classPack.getDocument(psionEntry._id)));
            psion.system.level = 12;
            await actor.createEmbeddedDocuments("Item", [psion]);
            await waitFor(() => actor.itemTypes[`${MODULE_ID}.manifester`]?.length);
            assert.exists(actor.psionics.manifesters.psion, "manifester prepared");
            await actor.psionics.powerPoints.setCurrent(actor.psionics.powerPoints.maximum);

            // Three compendium powers, each augmented and used
            let karakMessage;
            for (const name of POWER_NAMES) {
              const item = await addPower(actor, name);
              const before = game.messages.size;
              const result = await useAugmented(item);
              assert.exists(result, `${name} was used`);
              const message = game.messages.contents.slice(before).at(-1);
              assert.exists(message, `${name} chat card`);
              messageIds.push(message.id);
              if (name === "Expansion, Karak's") karakMessage = message;
            }
            assert.isBelow(actor.psionics.powerPoints.current, actor.psionics.powerPoints.maximum);

            // Rest recharges the pool
            await actor.performRest({ chatMessage: false, verbose: false });
            assert.strictEqual(actor.psionics.powerPoints.current, actor.psionics.powerPoints.maximum);

            // Apply Karak's Expansion from its chat card link
            const html = await karakMessage.renderHTML();
            const link = /** @type {HTMLElement} */ (html.querySelector("a[data-handler=apply]"));
            assert.exists(link, "apply link on the Karak's Expansion card");
            await karakMessage.update({ speaker: { actor: actor.id } });
            link.dataset.as = "speaker";
            await pf1.chat.enrichers.onApply(new Event("click"), link);
            await waitFor(() => actor.itemTypes.buff.find((b) => b.name === "Expansion, Karak's"));

            // Open the psionic powers browser
            const browser = pf1.applications.compendiums.psionicPowers;
            await browser.render({ force: true });
            await waitFor(() => browser.entries.size > 0);
          }
          finally {
            capture.stop();
          }
          assert.lengthOf(capture.messages, 0, `module errors / deprecation warnings:\n${capture.messages.join("\n")}`);
        });
      });
    },
    { displayName: "PF1 Psionics: Smoke" },
  );
}
