import { MODULE_ID } from "../../scripts/const.mjs";
import { createTestActor, cleanupTestDocuments } from "./helpers.mjs";

/** Mirrors packs-source buff "Expansion, Karak's" in v12 shape, with declared dictionary flags. */
const BUFF_DATA = {
  name: "Quench Expansion, Karak's",
  type: "buff",
  system: {
    active: false,
    level: 1,
    subType: "spell",
    changes: {
      chgstr0000000001: { _id: "chgstr0000000001", formula: "2 + 2*@item.dFlags.augmentBonus", operator: "add", target: "str", type: "size" },
      chgdex0000000001: { _id: "chgdex0000000001", formula: "-(2 + 2*@item.dFlags.augmentBonus)", operator: "add", target: "dex", type: "size" },
    },
    duration: { units: "minute", value: "@item.level *@item.dFlags.augmentDuration" },
    flags: { dictionary: { augmentBonus: 0, augmentDuration: 0 }, boolean: ["isBig"] },
  },
};

const worldItems = [];
const messages = [];

async function createBuff() {
  const item = /** @type {any} */ (await /** @type {any} */ (Item.implementation).create(foundry.utils.deepClone(BUFF_DATA)));
  worldItems.push(item);
  return item;
}

/**
 * Create a message flagged with augment counts, enrich the apply link from the power's notes,
 * and return the link element inside an element carrying the message id (as in the chat log).
 * Level uses `3+@augments.amplify` because a hand-made message has no `@cl`.
 */
async function applyLink(buff, counts, extraOptions = "") {
  const link = `@Apply[${buff.uuid};level=3+@augments.amplify;dFlags.augmentBonus=@augments.amplify;dFlags.augmentDuration=ifelse(@augments.duration, 10, 1)${extraOptions}]`;
  const message = /** @type {any} */ (await /** @type {any} */ (ChatMessage.implementation).create({ content: link, flags: { [MODULE_ID]: { augments: counts } } }));
  messages.push(message);
  const html = await foundry.applications.ux.TextEditor.implementation.enrichHTML(link);
  const card = document.createElement("div");
  card.dataset.messageId = message.id;
  card.innerHTML = html;
  return /** @type {HTMLElement} */ (card.querySelector("a[data-handler=apply]"));
}

async function click(link) {
  await pf1.chat.enrichers.onApply(new Event("click"), link);
}

/** Poll until `fn` returns truthy. */
async function waitFor(fn, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = fn();
    if (value) return value;
    await new Promise((resolve) => globalThis.setTimeout(resolve, 50));
  }
  throw new Error("waitFor timed out");
}

const rollOf = (item, formula) => RollPF.safeRollSync(formula, item.getRollData()).total;

export function registerAugmentBuffTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.augment-buffs`,
    ({ describe, it, after, assert }) => {
      after(async function () {
        this.timeout(60000);
        for (const m of messages.splice(0)) if (game.messages.has(m.id)) await m.delete();
        for (const i of worldItems.splice(0)) if (game.items.has(i.id)) await i.delete();
        await cleanupTestDocuments();
      });

      describe("message roll data", () => {
        it("exposes the flagged counts as @augments", async function () {
          const message = /** @type {any} */ (await /** @type {any} */ (ChatMessage.implementation).create({ content: "x", flags: { [MODULE_ID]: { augments: { amplify: 2 } } } }));
          messages.push(message);
          assert.strictEqual(message.getRollData().augments.amplify, 2);
        });
      });

      describe("@Apply with augment flags", () => {
        it("compendium-sourced buff keeps canonical camelCase keys", async function () {
          this.timeout(30000);
          const actor = await createTestActor();
          const CC = /** @type {any} */ (foundry.documents.collections.CompendiumCollection);
          const pack = await CC.createCompendium({ type: "Item", label: "Quench Buffs", name: "quench-buffs", packageType: "world" });
          try {
            const [entry] = await /** @type {any} */ (Item.implementation).createDocuments([foundry.utils.deepClone(BUFF_DATA)], { pack: pack.collection });
            const link = await applyLink(entry, { amplify: 2, duration: 1 }, ";as=speaker");
            await messages.at(-1).update({ speaker: { actor: actor.id } });
            await click(link);
            const applied = await waitFor(() => actor.itemTypes.buff.find((b) => b.name === BUFF_DATA.name));
            await waitFor(() => applied.system.flags.dictionary.augmentBonus === 2);
            assert.strictEqual(applied.system.flags.dictionary.augmentDuration, 10);
            assert.notProperty(applied.system.flags.dictionary, "augmentbonus");
          }
          finally {
            await pack.deleteCompendium();
          }
        });

        it("new buff: level and camelCase dFlags come from the counts", async function () {
          this.timeout(20000);
          const actor = await createTestActor();
          const buff = await createBuff();
          const link = await applyLink(buff, { amplify: 2, duration: 1 }, ";as=speaker");
          // as=speaker resolves the message speaker; point the message at the actor
          await messages.at(-1).update({ speaker: { actor: actor.id } });
          await click(link);
          const applied = await waitFor(() => actor.itemTypes.buff.find((b) => b.name === buff.name));
          await waitFor(() => applied.system.flags.dictionary.augmentBonus === 2);
          assert.isTrue(applied.isActive);
          assert.strictEqual(applied.system.level, 5);
          assert.strictEqual(applied.system.flags.dictionary.augmentBonus, 2);
          assert.strictEqual(applied.system.flags.dictionary.augmentDuration, 10);
          assert.notProperty(applied.system.flags.dictionary, "augmentbonus");
          assert.strictEqual(rollOf(applied, "2 + 2*@item.dFlags.augmentBonus"), 6);
          assert.strictEqual(rollOf(applied, "@item.level * @item.dFlags.augmentDuration"), 50);
        });

        it("existing buff: deactivated then re-applied updates flags without duplicating", async function () {
          this.timeout(20000);
          const actor = await createTestActor();
          const buff = await createBuff();
          let link = await applyLink(buff, { amplify: 2, duration: 1 }, ";as=speaker");
          await messages.at(-1).update({ speaker: { actor: actor.id } });
          await click(link);
          const applied = await waitFor(() => actor.itemTypes.buff.find((b) => b.name === buff.name));
          await waitFor(() => applied.system.flags.dictionary.augmentBonus === 2);
          await applied.update({ "system.active": false });

          link = await applyLink(buff, { amplify: 4, duration: 0 }, ";as=speaker");
          await messages.at(-1).update({ speaker: { actor: actor.id } });
          await click(link);
          await waitFor(() => applied.system.flags.dictionary.augmentBonus === 4);
          assert.strictEqual(actor.itemTypes.buff.filter((b) => b.name === buff.name).length, 1);
          assert.isTrue(applied.isActive);
          assert.strictEqual(applied.system.level, 7);
          assert.strictEqual(applied.system.flags.dictionary.augmentDuration, 1);
        });

        it("default actor resolution (no as=): uses the user's character", async function () {
          this.timeout(20000);
          const actor = await createTestActor();
          const buff = await createBuff();
          const previous = game.user.character?.id ?? null;
          await game.user.update({ character: actor.id });
          // Release after the update: changing the user's character makes Foundry control tokens again.
          canvas.tokens?.releaseAll();
          try {
            const link = await applyLink(buff, { amplify: 1, duration: 1 });
            await click(link);
            const applied = await waitFor(() => actor.itemTypes.buff.find((b) => b.name === buff.name));
            await waitFor(() => applied.system.flags.dictionary.augmentBonus === 1);
            assert.strictEqual(applied.system.level, 4);
            assert.strictEqual(applied.system.flags.dictionary.augmentDuration, 10);
          }
          finally {
            await game.user.update({ character: previous });
          }
        });

        it("unknown dFlags are written as given (lowercase), declared bFlags resolve to their canonical key", async function () {
          this.timeout(20000);
          const actor = await createTestActor();
          const buff = await createBuff();
          const link = await applyLink(buff, { amplify: 1, duration: 0 }, ";dFlags.Mystery=7;bFlags.isBig=@augments.amplify;bFlags.isoff=@augments.duration;as=speaker");
          await messages.at(-1).update({ speaker: { actor: actor.id } });
          await click(link);
          const applied = await waitFor(() => actor.itemTypes.buff.find((b) => b.name === buff.name));
          await waitFor(() => applied.system.flags.dictionary.augmentBonus === 1);
          assert.strictEqual(applied.system.flags.dictionary.mystery, 7);
          assert.isTrue(applied.system.flags.boolean.has("isBig"));
          assert.isFalse(applied.system.flags.boolean.has("isoff"));
        });
      });

      // The size change formula follows Amplify on every apply, including a re-apply with a lower
      // count while the buff is still active (a toggle script once froze the formula to a number).
      describe("size buffs follow Amplify", () => {
        for (const { name, id, sign } of [
          { name: "Expansion, Karak's", id: "rLWfluK66XdaQeUw", sign: 1 },
          { name: "Compression", id: "uSvCB6DvADQFqnyD", sign: -1 },
        ]) {
          it(`${name}: amplify 2 then re-apply with 0`, async function () {
            this.timeout(20000);
            const actor = await createTestActor();
            const baseSize = actor.system.traits.size.value;
            const buff = await game.packs.get(`${MODULE_ID}.buffs`).getDocument(id);

            let link = await applyLink(buff, { amplify: 2, duration: 0 }, ";as=speaker");
            await messages.at(-1).update({ speaker: { actor: actor.id } });
            await click(link);
            const applied = await waitFor(() => actor.itemTypes.buff.find((b) => b.name === name));
            await waitFor(() => applied.isActive && applied.system.flags.dictionary.augmentBonus === 2);
            assert.strictEqual(actor.system.traits.size.value, baseSize + sign * 3);

            link = await applyLink(buff, { amplify: 0, duration: 0 }, ";as=speaker");
            await messages.at(-1).update({ speaker: { actor: actor.id } });
            await click(link);
            await waitFor(() => applied.system.flags.dictionary.augmentBonus === 0);
            assert.isTrue(applied.isActive);
            assert.strictEqual(actor.system.traits.size.value, baseSize + sign * 1);
          });
        }
      });
    },
    { displayName: "pf1-psionics: augment buffs" },
  );
}
