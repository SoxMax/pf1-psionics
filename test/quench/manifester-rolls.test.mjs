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
          // Parts keep their flavors: CL 5 and Int +3, not one opaque number
          assert.match(result.roll.formula, /5\[[^\]]+\]/);
          assert.match(result.roll.formula, /3\[[^\]]+\]/);
          assert.include(result.roll.formula, "5[Manifester Level]");
          assert.notInclude(result.roll.formula, "Caster Level");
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

      describe("change parts", () => {
        /** Make actor.getPathChanges return fake changes (isolates the label logic; real changes are covered in transparency.test.mjs). */
        function fakeChanges(actor, changes) {
          actor.getPathChanges = () => changes;
        }
        const base = { isActive: true, type: "untyped" };

        it("coerces string-valued changes instead of concatenating", async () => {
          const { actor, item } = await psionManifester();
          fakeChanges(actor, [{ ...base, operator: "add", value: "2", formulaPart: "2[Fake]" }]);
          const result = await item.system.rollCasterLevel({ ...quiet });
          // total 5 = base 3 + change 2
          assert.strictEqual(result.roll.total, 10 + 5);
          assert.match(result.roll.formula, /2\[Fake\]/);
        });

        it("labels the base with a set change's name", async () => {
          const { actor, item } = await psionManifester();
          fakeChanges(actor, [{ ...base, operator: "set", value: 5, flavor: "Override", formulaPart: "5[Override]" }]);
          const result = await item.system.rollCasterLevel({ ...quiet });
          assert.strictEqual(result.roll.total, 10 + 5);
          assert.match(result.roll.formula, /5\[Override\]/);
        });
      });

      describe("wound threshold", () => {
        /** Wound thresholds on for PCs, restored afterwards. */
        async function withWoundThresholds(fn) {
          const settings = /** @type {any} */ (game.settings);
          const original = settings.get("pf1", "healthConfig").toObject();
          const patched = foundry.utils.deepClone(original);
          patched.pc.rules.useWoundThresholds = 1;
          await settings.set("pf1", "healthConfig", patched);
          try {
            await fn();
          }
          finally {
            await settings.set("pf1", "healthConfig", original);
          }
        }

        it("reduces CL and adds a note and penalty part to both rolls", async function () {
          this.timeout(15000); // several actor updates and two setting writes
          await withWoundThresholds(async () => {
            const { actor, item } = await psionManifester();
            // 3/4 of max HP lost -> critical (level 3), penalty 3
            await actor.update({ "system.attributes.hp.offset": 40 });
            await actor.update({ "system.attributes.hp.value": 10 });
            const wt = actor.system.attributes.woundThresholds;
            assert.isAbove(wt.penalty, 0, "actor has a wound penalty");

            const manifester = actor.items.get(item.id).system;
            const penalty = manifester.cl.woundPenalty;
            assert.strictEqual(penalty, Math.min(wt.penalty, 4));
            assert.strictEqual(manifester.cl.total, 5 - penalty);

            /** @type {any[]} */
            let notes = [];
            const id = /** @type {any} */ (Hooks).on("pf1.roll.cl.configure", (_a, _m, opts) => (notes = opts.notes.generic));
            const cl = await manifester.rollCasterLevel({ ...quiet });
            /** @type {any} */ (Hooks).off("pf1.roll.cl.configure", id);
            assert.strictEqual(cl.roll.total, 10 + 5 - penalty);
            assert.match(cl.roll.formula, new RegExp(`- ?${penalty}\\[`));
            assert.isAbove(notes.length, 0, "wound threshold note present");

            const conc = await manifester.rollConcentration({ ...quiet });
            assert.strictEqual(conc.roll.total, 10 + manifester.concentration.total);
          });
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
