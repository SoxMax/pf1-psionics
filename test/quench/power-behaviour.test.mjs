import { MODULE_ID } from "../../scripts/const.mjs";
import { createTestActor, createPsion, createOwnedItem, withMessages } from "./helpers.mjs";

/** Level-5 psion with Int 16 (CL 5, ability modifier +3). */
const psionActor = () => createPsion();

/**
 * @param {any} actor
 * @param {object} [system] Extra system data merged over the defaults
 */
function power(actor, system = {}) {
  return createOwnedItem(actor, {
    name: "Test Power",
    type: `${MODULE_ID}.power`,
    system: {
      level: 3,
      discipline: "telepathy",
      manifester: "psion",
      actions: { abc12345: { name: "Manifest", actionType: "spellsave", save: { type: "will", dc: "2" } } },
      ...system,
    },
  });
}

/** Buff with changes; `changes` is a list of [target, formula]. */
function buff(...changes) {
  const records = {};
  changes.forEach(([target, formula], i) => {
    records[`buff000${i}`] = { target, formula, type: "untyped" };
  });
  return { name: "Test Buff", type: "buff", system: { active: true, changes: records } };
}

export function registerPowerBehaviourTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.power-behaviour`,
    ({ describe, it, assert }) => {
      describe("roll data", () => {
        it("linked power gets sl, cl and ablMod from its manifester", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          const rollData = item.getRollData();
          assert.strictEqual(rollData.sl, 3);
          assert.strictEqual(rollData.cl, 5);
          assert.strictEqual(rollData.ablMod, 3);
          assert.strictEqual(item.system.getManifester().identifier, "psion");
        });

        it("power modifiers offset sl and cl", async function () {
          const actor = await psionActor();
          const item = await power(actor, { modifiers: { sl: 1, cl: 2 } });
          const rollData = item.getRollData();
          assert.strictEqual(rollData.sl, 4);
          assert.strictEqual(rollData.cl, 7);
        });

        it("unlinked power falls back to learnedAt without throwing", async function () {
          const actor = await createTestActor();
          const item = await power(actor, { manifester: "", learnedAt: { class: { psion: 3 } } });
          assert.isNull(item.system.getManifester());
          const rollData = item.getRollData();
          assert.strictEqual(rollData.sl, 3);
          assert.strictEqual(rollData.cl, 5);
          assert.strictEqual(rollData.ablMod, 1);
        });

        it("a power with no actor does not throw", () => {
          const item = /** @type {any} */ (new Item.implementation(/** @type {any} */ ({
            name: "Loose",
            type: `${MODULE_ID}.power`,
            system: { learnedAt: { class: { psion: 1 } } },
          })));
          const rollData = item.getRollData();
          assert.strictEqual(rollData.sl, 1);
          assert.strictEqual(item.system.charges, 0);
        });
      });

      describe("save DC", () => {
        it("is the manifester DC formula plus the action offset", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          // 10 + sl 3 + ablMod 3 + action offset 2
          assert.strictEqual(item.defaultAction.getDC(), 18);
        });

        it("adds universal and discipline school DC bonuses", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          await createOwnedItem(actor, buff(["dc", "1"], ["dc.school.enc", "1"]));
          assert.strictEqual(item.defaultAction.getDC(), 20);
        });

        it("ignores the school bonus of another discipline", async function () {
          const actor = await psionActor();
          const item = await power(actor, { discipline: "psychokinesis" });
          await createOwnedItem(actor, buff(["dc.school.enc", "1"]));
          assert.strictEqual(item.defaultAction.getDC(), 18);
        });

        it("an unlinked power adds the action offset to its fallback DC", async function () {
          const actor = await createTestActor();
          const item = await power(actor, { manifester: "", learnedAt: { class: { psion: 3 } } });
          // Fallback 10 + level 3 + floor(3 / 2), plus action offset 2 (augment DC effects live there)
          assert.strictEqual(item.defaultAction.getDC(), 16);
        });

        it("a spell action is unaffected", async function () {
          const actor = await createTestActor();
          const spell = await createOwnedItem(actor, {
            name: "Spell",
            type: "spell",
            system: { level: 1, actions: { abc12345: { actionType: "spellsave", save: { type: "will", dc: "4" } } } },
          });
          // No spellcasting profile: PF1 fallback 10 + 1 + 0
          assert.strictEqual(spell.defaultAction.getDC(), 11);
        });
      });

      describe("power points as charges", () => {
        it("charges and maxCharges mirror the PP pool", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          await actor.psionics.powerPoints.restore();
          assert.strictEqual(item.charges, actor.psionics.powerPoints.maximum);
          assert.strictEqual(item.maxCharges, actor.psionics.powerPoints.maximum);
          assert.isTrue(item.isCharged);
        });

        it("at-will powers are not charged", async function () {
          const actor = await psionActor();
          const item = await power(actor, { atWill: true });
          assert.isFalse(item.isCharged);
          assert.isFalse(item.hasFiniteCharges);
        });

        it("default cost is 2 * level - 1 unless overridden", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          assert.strictEqual(item.system.getDefaultChargeFormula(), "max(0, @sl * 2 - 1)");
          assert.strictEqual(item.getDefaultChargeCost(), 5);
          await item.update({ "system.uses.cost": "2" });
          assert.strictEqual(item.getDefaultChargeCost(), 2);
        });

        it("addCharges spends and restores PP", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          await actor.psionics.powerPoints.setCurrent(10);
          await item.addCharges(-4);
          assert.strictEqual(actor.psionics.powerPoints.available, 6);
          await item.addCharges(2);
          assert.strictEqual(actor.psionics.powerPoints.available, 8);
        });

        it("using a level 3 power with 10 PP leaves 5", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          await actor.psionics.powerPoints.setCurrent(10);
          await item.use({ skipDialog: true, chatMessage: false });
          assert.strictEqual(actor.psionics.powerPoints.available, 5);
        });

        it("a real use spends temporary PP first", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          await actor.psionics.powerPoints.setCurrent(10);
          await actor.psionics.powerPoints.setTemporary(3);
          await item.use({ skipDialog: true, chatMessage: false });
          // 5 PP: the 3 temporary, then 2 of the 10
          assert.strictEqual(actor.psionics.powerPoints.temporary, 0);
          assert.strictEqual(actor.psionics.powerPoints.current, 8);
        });

        it("an action cost override is honoured", async function () {
          const actor = await psionActor();
          const item = await power(actor, {
            actions: { abc12345: { name: "Cheap", actionType: "spellsave", uses: { cost: "1" } } },
          });
          await actor.psionics.powerPoints.setCurrent(10);
          await item.use({ skipDialog: true, chatMessage: false });
          assert.strictEqual(actor.psionics.powerPoints.available, 9);
        });

        it("is refused with too few PP", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          await actor.psionics.powerPoints.setCurrent(4);
          const result = await item.use({ skipDialog: true, chatMessage: false });
          assert.strictEqual(result?.error, pf1.const.ACTION_ERRORS.INSUFFICIENT_CHARGES);
          assert.strictEqual(actor.psionics.powerPoints.available, 4);
        });

        it("an at-will power costs nothing", async function () {
          const actor = await psionActor();
          const item = await power(actor, { atWill: true });
          await actor.psionics.powerPoints.setCurrent(10);
          await item.use({ skipDialog: true, chatMessage: false });
          assert.strictEqual(actor.psionics.powerPoints.available, 10);
        });
      });

      describe("labels and card", () => {
        it("labels describe the power", async function () {
          const actor = await psionActor();
          const item = await power(actor, { display: { mental: true }, descriptors: ["mind-affecting"] });
          const labels = item.getLabels();
          assert.strictEqual(labels.discipline, "Telepathy");
          assert.strictEqual(labels.level, "3rd Level");
          assert.include(labels.displays, "Mental");
          assert.strictEqual(labels.pr, "yes");
        });

        it("the manifest time label uses the power's manifest time", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          assert.strictEqual(item.getLabels().manifestTime, pf1.config.abilityActivationTypes.standard);
          await item.update({ "system.manifestTime": { value: 2, units: "full" } });
          assert.strictEqual(item.getLabels().manifestTime, `2 ${pf1.config.abilityActivationTypesPlurals.full}`);
          await item.update({ "system.manifestTime": { value: 1, units: "minute" } });
          assert.strictEqual(item.getLabels().manifestTime, `1 ${pf1.config.abilityActivationTypes.minute}`);
        });

        it("the description header names discipline and power resistance", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          const html = await item.getDescription({ header: true, body: false });
          assert.include(html, "Telepathy");
          assert.include(html, "Power Resistance");
        });

        it("a real use posts a chat card with the power header", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await power(actor, { discipline: "telepathy" });
          await actor.psionics.powerPoints.setCurrent(10);
          const { messages, cleanup } = await withMessages(() => item.use({ skipDialog: true, chatMessage: true }));
          try {
            assert.isAbove(messages.length, 0);
            const html = messages.map((m) => m.content).join("");
            assert.include(html, "Telepathy");
            assert.include(html, "Power Resistance");
            // Regression: the header showed the action's activation ("Nonaction") as casting time
            const header = new globalThis.DOMParser().parseFromString(html, "text/html").querySelector("header.power");
            const headerText = header.textContent.replace(/\s+/g, " ");
            assert.include(headerText, `Manifesting Time ${pf1.config.abilityActivationTypes.standard}`);
            assert.notInclude(headerText, pf1.config.abilityActivationTypes.nonaction);
          }
          finally {
            await cleanup();
          }
        });

        it("displayCard produces a chat card for the power", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          const message = await item.system.displayCard();
          try {
            assert.include(message.content, item.uuid);
            const chatData = await item.system.getChatData({ chatcard: true });
            const texts = chatData.properties.flatMap((p) => p.value.map((v) => v.text));
            assert.include(texts, "Power Resistance");
          }
          finally {
            await message.delete();
          }
        });
      });

      describe("misc model API", () => {
        it("conditional targets include cl and a usable charges target", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          // The action's list, as the conditional editor gets it: disabled targets are left out
          const targets = item.defaultAction.getConditionalTargets();
          assert.isDefined(targets.cl, "cl target");
          assert.isDefined(targets.charges, "charges target");
          assert.strictEqual(targets.charges.label, game.i18n.localize("PF1-Psionics.PowerPoints.Cost"));
        });

        it("concentration DC uses the power level", async function () {
          const actor = await psionActor();
          const item = await power(actor);
          assert.strictEqual(item.system.getConcentrationDC("defensive"), 15 + 3 * 2);
        });
      });
    },
    { displayName: "pf1-psionics: power behaviour" },
  );
}
