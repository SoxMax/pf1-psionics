import { MODULE_ID } from "../../scripts/const.mjs";
import { POINTS_PER_LEVEL } from "../../scripts/data/powerpoints.mjs";
import { createTestActor, createOwnedItem, cleanupTestDocuments } from "./helpers.mjs";

/**
 * Actor with a level-5 psion class and int 16.
 * Ability scores are set by update: a partial `abilities` object in create data breaks PF1 actor prep.
 */
async function psionActor(extra = {}) {
  const actor = await createTestActor(extra);
  await actor.update({ "system.abilities.int.value": 16 });
  await createOwnedItem(actor, { name: "Psion", type: "class", system: { tag: "psion", level: 5 } });
  return actor;
}

function manifesterData(system = {}) {
  return {
    name: "Psion Manifesting",
    type: `${MODULE_ID}.manifester`,
    system: { identifier: "psion", class: "psion", ability: "int", progression: "high", ...system },
  };
}

export function registerManifesterModelTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.manifester-model`,
    ({ describe, it, after, assert }) => {
      after(cleanupTestDocuments);

      describe("ManifesterModel", () => {
        it("is exposed on the module api with defaults", () => {
          const item = /** @type {any} */ (new Item.implementation(/** @type {any} */ ({ name: "M", type: `${MODULE_ID}.manifester` })));
          assert.instanceOf(item.system, /** @type {any} */ (game.modules.get(MODULE_ID)).api.models.ManifesterModel);
          assert.strictEqual(item.system.dc.formula, "10 + @sl + @ablMod");
          assert.isTrue(item.system.powerPoints.auto);
          assert.strictEqual(item.system.progression, "high");
          assert.isDefined(item.system.changes);
        });

        it("derives CL, concentration and PP from class level and ability", async () => {
          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData());
          assert.strictEqual(m.system.classLevel, 5);
          assert.strictEqual(m.system.cl.total, 5);
          assert.strictEqual(m.system.concentration.total, 5 + 3);
          assert.strictEqual(m.system.powerPoints.max, POINTS_PER_LEVEL.high[5] + Math.floor(5 * 3 * 0.5));
          assert.isAbove(m.system.range.close, 0);
          assert.isAbove(m.system.range.long, m.system.range.medium);
        });

        it("uses HD for class _hd", async () => {
          const actor = await createTestActor();
          await actor.update({ "system.abilities.int.value": 16 });
          const m = await createOwnedItem(actor, manifesterData({ class: "_hd" }));
          assert.strictEqual(m.system.classLevel, actor.system.attributes.hd.total);
        });

        it("applies classOffset to class level", async () => {
          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData({ classOffset: "-2" }));
          assert.strictEqual(m.system.classLevel, 3);
          assert.strictEqual(m.system.cl.total, 3);
          assert.strictEqual(m.system.powerPoints.max, POINTS_PER_LEVEL.high[3] + Math.floor(3 * 3 * 0.5));
        });

        it("applies cl.formula and powerPoints.formula bonuses", async () => {
          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData({ cl: { formula: "2" }, powerPoints: { formula: "4" } }));
          assert.strictEqual(m.system.cl.total, 7);
          assert.strictEqual(m.system.powerPoints.max, POINTS_PER_LEVEL.high[5] + 7 + 4);
        });

        it("ignores dice in formulas so values are stable across prepares", async () => {
          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData({ cl: { formula: "1d4" }, powerPoints: { formula: "1d4" } }));
          const base = POINTS_PER_LEVEL.high[5] + Math.floor(5 * 3 * 0.5);
          assert.strictEqual(m.system.cl.total, 5);
          assert.strictEqual(m.system.powerPoints.max, base);
          actor.reset();
          actor.reset();
          const again = actor.items.get(m.id);
          assert.strictEqual(again.system.cl.total, 5);
          assert.strictEqual(again.system.powerPoints.max, base);
        });

        it("counts an invalid formula as 0 and warns once per item and formula", async () => {
          const warnings = [];
          const original = console.warn;
          console.warn = (...args) => {
            if (String(args[0]).includes("Invalid formula")) warnings.push(args);
            return original.apply(console, args);
          };
          try {
            const actor = await psionActor();
            const m = await createOwnedItem(actor, manifesterData({ cl: { formula: "2 +* )" } }));
            actor.reset();
            actor.reset();
            assert.strictEqual(actor.items.get(m.id).system.cl.total, 5);
            assert.lengthOf(warnings, 1);
            assert.include(String(warnings[0][0]), "2 +* )");
          }
          finally {
            console.warn = original;
          }
        });

        it("energy drain lowers CL", async () => {
          const actor = await psionActor({ system: { attributes: { energyDrain: 2 } } });
          const m = await createOwnedItem(actor, manifesterData());
          assert.strictEqual(m.system.cl.total, 3);
        });

        it("missing class gives CL 0 and no throw", async () => {
          const actor = await createTestActor();
          const m = await createOwnedItem(actor, manifesterData({ class: "nonexistent" }));
          assert.strictEqual(m.system.cl.total, 0);
          assert.strictEqual(m.system.powerPoints.max, 0);
        });

        it("getRollData exposes @class, @cl and @ablMod", async () => {
          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData());
          const data = m.getRollData();
          assert.strictEqual(data.cl, 5);
          assert.strictEqual(data.ablMod, 3);
          assert.strictEqual(data.class.level, 5);
        });

        it("derives concentration in the finalize stage, when ability modifiers are ready", async () => {
          // Ability mods exist only after actor derived data; a stale read in the dependent stage would give -5 (int 1) or 0.
          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData());
          const wrapped = m.system.concentration.total;
          assert.strictEqual(wrapped, m.system.cl.total + 3);
        });

        it("tolerates a manifester without an actor", () => {
          const item = /** @type {any} */ (new Item.implementation(/** @type {any} */ (manifesterData())));
          assert.strictEqual(item.system.cl.total, 0);
          assert.strictEqual(item.system.powerPoints.max, 0);
        });
      });
    },
    { displayName: "PF1 Psionics: Manifester model" },
  );
}
