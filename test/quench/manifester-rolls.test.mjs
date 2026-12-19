import { MODULE_ID } from "../../scripts/const.mjs";
import { createTestActor, createOwnedItem, cleanupTestDocuments } from "./helpers.mjs";

/** Level-5 psion, int 16 (+3): CL 5, concentration 8. */
async function psionManifester() {
  const actor = await createTestActor();
  await actor.update({ "system.abilities.int.value": 16 });
  await createOwnedItem(actor, { name: "Psion", type: "class", system: { tag: "psion", level: 5 } });
  const item = await createOwnedItem(actor, {
    name: "Psion Manifesting",
    type: `${MODULE_ID}.manifester`,
    system: { identifier: "psion", class: "psion", ability: "int", progression: "high" },
  });
  return { actor, item };
}

// Fixed d20 (`dice: "10"`) keeps totals deterministic.
const quiet = { skipDialog: true, chatMessage: false, dice: "10" };

export function registerManifesterRollsTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.manifester-rolls`,
    ({ describe, it, after, assert }) => {
      after(cleanupTestDocuments);

      describe("rollConcentration", () => {
        it("rolls d20 + concentration total", async () => {
          const { item } = await psionManifester();
          const result = await item.system.rollConcentration({ ...quiet });
          assert.strictEqual(result.roll.total, 10 + 8);
          // Parts are labelled CL and ability, not one opaque number
          assert.include(result.roll.formula, "5");
          assert.include(result.roll.formula, "3");
        });

        it("a configure hook returning false cancels the roll", async () => {
          const { item } = await psionManifester();
          const id = /** @type {any} */ (Hooks).on("pf1.roll.concentration.configure", () => false);
          try {
            assert.isNull(await item.system.rollConcentration({ ...quiet }));
          }
          finally {
            /** @type {any} */ (Hooks).off("pf1.roll.concentration.configure", id);
          }
        });

        it("fires pf1.roll.concentration with (actor, manifester, result)", async () => {
          const { actor, item } = await psionManifester();
          /** @type {any[]} */
          let args = [];
          const id = /** @type {any} */ (Hooks).on("pf1.roll.concentration", (...a) => (args = a));
          try {
            await item.system.rollConcentration({ ...quiet });
          }
          finally {
            /** @type {any} */ (Hooks).off("pf1.roll.concentration", id);
          }
          assert.strictEqual(args[0], actor);
          assert.strictEqual(args[1], item.system);
          assert.strictEqual(args[2].roll.total, 18);
        });
      });

      describe("rollCasterLevel", () => {
        it("rolls d20 + cl total", async () => {
          const { item } = await psionManifester();
          const result = await item.system.rollCasterLevel({ ...quiet });
          assert.strictEqual(result.roll.total, 10 + 5);
        });

        it("a configure hook returning false cancels the roll", async () => {
          const { item } = await psionManifester();
          const id = /** @type {any} */ (Hooks).on("pf1.roll.cl.configure", () => false);
          try {
            assert.isNull(await item.system.rollCasterLevel({ ...quiet }));
          }
          finally {
            /** @type {any} */ (Hooks).off("pf1.roll.cl.configure", id);
          }
        });

        it("keeps the formula honest with a CL formula bonus", async () => {
          const { item } = await psionManifester();
          await item.update({ "system.cl.formula": "2" });
          assert.strictEqual(item.system.cl.total, 7);
          const result = await item.system.rollCasterLevel({ ...quiet });
          assert.strictEqual(result.roll.total, 10 + 7);
        });
      });
    },
    { displayName: "PF1 Psionics: manifester rolls" },
  );
}
