import { MODULE_ID } from "../../scripts/const.mjs";
import { createTestActor, createOwnedItem } from "./helpers.mjs";

function manifesterData(identifier, cls, extra = {}) {
  return {
    name: `${identifier} Manifesting`,
    type: `${MODULE_ID}.manifester`,
    system: { identifier, class: cls, ability: "int", progression: "high", ...extra },
  };
}

/** Actor with psion 3 / wilder 2 and int 16. */
async function multiclassActor() {
  const actor = await createTestActor();
  await actor.update({ "system.abilities.int.value": 16 });
  await createOwnedItem(actor, { name: "Psion", type: "class", system: { tag: "psion", level: 3 } });
  await createOwnedItem(actor, { name: "Wilder", type: "class", system: { tag: "wilder", level: 2 } });
  await createOwnedItem(actor, manifesterData("psion", "psion"));
  await createOwnedItem(actor, manifesterData("wilder", "wilder"));
  return actor;
}

function changeFeat(target, formula) {
  return {
    name: `Feat ${target}`,
    type: "feat",
    system: { changes: { abc12345: { formula, target, type: "untyped" } } },
  };
}

export function registerActorPsionicsTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.actor`,
    ({ describe, it, assert }) => {
      describe("Actor psionics", function () {
        this.timeout(20000);

        it("maps manifesters by identifier on system.psionics", async () => {
          const actor = await multiclassActor();
          const map = actor.system.psionics.manifesters;
          assert.sameMembers(Object.keys(map), ["psion", "wilder"]);
          assert.strictEqual(map.psion.cl.total, 3);
          assert.strictEqual(actor.psionics.manifesters.wilder.cl.total, 2);
        });

        it("falls back to a slug of the item name when identifier is blank", async () => {
          const actor = await createTestActor();
          await createOwnedItem(actor, { name: "Psychic Warrior", type: `${MODULE_ID}.manifester`, system: {} });
          assert.property(actor.system.psionics.manifesters, "psychicWarrior");
        });

        it("sums manifester maxima into the PP maximum", async () => {
          const actor = await multiclassActor();
          const map = actor.system.psionics.manifesters;
          const sum = map.psion.powerPoints.max + map.wilder.powerPoints.max;
          assert.isAbove(sum, 0);
          assert.strictEqual(actor.psionics.powerPoints.maximum, sum);
        });

        it("spend drains temporary first and canSpend checks availability", async () => {
          const actor = await multiclassActor();
          await actor.update({ [`flags.${MODULE_ID}.powerPoints`]: { current: 10, temporary: 2 } });
          const pp = actor.psionics.powerPoints;
          assert.isFalse(pp.canSpend(100));
          assert.isFalse(await pp.spend(100));
          assert.isTrue(await pp.spend(5));
          assert.strictEqual(actor.psionics.powerPoints.temporary, 0);
          assert.strictEqual(actor.psionics.powerPoints.current, 7);
        });

        it("add and setCurrent clamp to [0, maximum]", async () => {
          const actor = await multiclassActor();
          const max = actor.psionics.powerPoints.maximum;
          await actor.psionics.powerPoints.add(max + 50);
          assert.strictEqual(actor.psionics.powerPoints.current, max);
          await actor.psionics.powerPoints.setCurrent(-5);
          assert.strictEqual(actor.psionics.powerPoints.current, 0);
          await actor.psionics.powerPoints.addTemporary(4);
          assert.strictEqual(actor.psionics.powerPoints.temporary, 4);
        });

        it("add never lowers a current above the maximum (regression)", async () => {
          const actor = await multiclassActor();
          const above = actor.psionics.powerPoints.maximum + 5;
          await actor.update({ [`flags.${MODULE_ID}.powerPoints.current`]: above });
          await actor.psionics.powerPoints.add(1);
          assert.strictEqual(actor.psionics.powerPoints.current, above);
          await actor.psionics.powerPoints.add(-2);
          assert.strictEqual(actor.psionics.powerPoints.current, above - 2);
        });

        it("active energy is in roll data as @psionics.activeEnergy", async () => {
          const actor = await multiclassActor();
          assert.strictEqual(actor.getRollData({ refresh: true }).psionics.activeEnergy, "");
          await actor.update({ [`flags.${MODULE_ID}.activeEnergy`]: "cold" });
          assert.strictEqual(actor.getRollData({ refresh: true }).psionics.activeEnergy, "cold");
        });

        it("focus max is 1 with PP, 0 without; expend clears focus", async () => {
          const actor = await multiclassActor();
          assert.strictEqual(actor.psionics.focus.maximum, 1);
          await actor.psionics.focus.gain();
          assert.isTrue(actor.psionics.focus.isFocused);
          assert.isTrue(await actor.psionics.focus.expend());
          assert.isFalse(actor.psionics.focus.isFocused);

          const plain = await createTestActor();
          assert.strictEqual(plain.psionics.powerPoints.maximum, 0);
          assert.strictEqual(plain.psionics.focus.maximum, 0);
        });

        it("a +1 change to pf1-psionics.focus raises the maximum to 2", async () => {
          const actor = await multiclassActor();
          await createOwnedItem(actor, changeFeat(`${MODULE_ID}.focus`, "1"));
          assert.strictEqual(actor.psionics.focus.maximum, 2);
        });

        it("a PP change with no manifester gives PP max 3 and focus 1", async () => {
          const actor = await createTestActor();
          await createOwnedItem(actor, changeFeat(`${MODULE_ID}.powerPoints`, "3"));
          assert.strictEqual(actor.psionics.powerPoints.maximum, 3);
          assert.strictEqual(actor.psionics.focus.maximum, 1);
        });

        it("a PP change adds on top of manifester maxima", async () => {
          const actor = await multiclassActor();
          const before = actor.psionics.powerPoints.maximum;
          await createOwnedItem(actor, changeFeat(`${MODULE_ID}.powerPoints`, "3"));
          assert.strictEqual(actor.psionics.powerPoints.maximum, before + 3);
          actor.reset();
          assert.strictEqual(actor.psionics.powerPoints.maximum, before + 3);
        });

        it("a negative PP change offsets manifester maxima (regression)", async () => {
          const actor = await multiclassActor();
          const before = actor.psionics.powerPoints.maximum;
          await createOwnedItem(actor, changeFeat(`${MODULE_ID}.powerPoints`, "-5"));
          assert.strictEqual(actor.psionics.powerPoints.maximum, before - 5);
        });

        it("a negative PP change never takes the maximum below 0, and focus follows (regression)", async () => {
          const actor = await createTestActor();
          await createOwnedItem(actor, changeFeat(`${MODULE_ID}.powerPoints`, "-5"));
          assert.strictEqual(actor.psionics.powerPoints.maximum, 0);
          assert.strictEqual(actor.psionics.focus.maximum, 0);
        });

        it("a negative focus change lowers the focus maximum, floored at 0 (regression)", async () => {
          const actor = await multiclassActor();
          await createOwnedItem(actor, changeFeat(`${MODULE_ID}.focus`, "-1"));
          assert.strictEqual(actor.psionics.focus.maximum, 0);
          await createOwnedItem(actor, { ...changeFeat(`${MODULE_ID}.focus`, "-3"), name: "Feat 2" });
          assert.strictEqual(actor.psionics.focus.maximum, 0);
        });

        it("a temporary manifester does not add to the pool (regression)", async () => {
          const actor = await multiclassActor();
          const before = actor.psionics.powerPoints.maximum;
          const temp = /** @type {any} */ (new Item.implementation(/** @type {any} */ (manifesterData("temp", "psion")), { parent: actor }));
          temp._prepareTemporary();
          assert.isAbove(temp.system.powerPoints.max, 0);
          actor.reset();
          assert.strictEqual(actor.psionics.powerPoints.maximum, before);
          temp._prepareTemporary();
          assert.strictEqual(actor.psionics.powerPoints.maximum, before);
        });

        it("performRest restores PP and focus in the batch, with no extra update", async () => {
          const actor = await multiclassActor();
          const max = actor.psionics.powerPoints.maximum;
          await actor.update({
            [`flags.${MODULE_ID}.powerPoints`]: { current: 1, temporary: 3 },
            [`flags.${MODULE_ID}.focus`]: { current: 0 },
          });

          const restUpdates = [];
          const otherUpdates = [];
          const hookId = Hooks.on("updateActor", (doc, _changes, /** @type {any} */ options) => {
            if (doc.id !== actor.id) return;
            if (options?.pf1?.action === "rest") restUpdates.push(doc);
            else otherUpdates.push(doc);
          });
          try {
            await actor.performRest();
          } finally {
            Hooks.off("updateActor", hookId);
          }

          assert.strictEqual(actor.psionics.powerPoints.current, max);
          assert.strictEqual(actor.psionics.powerPoints.temporary, 0);
          assert.strictEqual(actor.psionics.focus.current, 1);
          assert.strictEqual(restUpdates.length, 1, "one rest updateActor");
          assert.strictEqual(otherUpdates.length, 0, "no separate update");
        });

        it("rest without restoreDailyUses leaves PP alone", async () => {
          const actor = await multiclassActor();
          await actor.update({ [`flags.${MODULE_ID}.powerPoints`]: { current: 1, temporary: 3 } });
          await actor.performRest({ restoreDailyUses: false });
          assert.strictEqual(actor.psionics.powerPoints.current, 1);
          assert.strictEqual(actor.psionics.powerPoints.temporary, 3);
        });

        it("tolerates leftover 0.x flags", async () => {
          const actor = await createTestActor({
            flags: { [MODULE_ID]: { manifesters: { primary: { inUse: true } }, spellbooks: { primary: { inUse: true } }, powerPoints: { maximum: 99, current: 4 } } },
          });
          assert.strictEqual(actor.psionics.powerPoints.maximum, 0);
          assert.strictEqual(actor.psionics.powerPoints.current, 4);
        });

        it("exposes the 0.x API surface and keeps models", () => {
          const api = /** @type {any} */ (game.modules.get(MODULE_ID)).api;
          assert.isDefined(api.models.ManifesterModel);
          for (const name of ["get", "spend", "canSpend", "getAvailable", "getCurrent", "getTemporary", "getMaximum", "add", "addTemporary", "restore", "setCurrent", "setTemporary"]) {
            assert.isFunction(api.powerPoints[name], `powerPoints.${name}`);
          }
          for (const name of ["get", "isFocused", "expend", "gain", "restore", "getCurrent", "getMaximum", "canExpend"]) {
            assert.isFunction(api.focus[name], `focus.${name}`);
          }
        });

        it("api.powerPoints.spend works by actor id", async () => {
          const actor = await multiclassActor();
          const api = /** @type {any} */ (game.modules.get(MODULE_ID)).api;
          await api.powerPoints.setCurrent(actor, 5);
          assert.isTrue(await api.powerPoints.spend(actor.id, 2));
          assert.strictEqual(api.powerPoints.getCurrent(actor), 3);
        });
      });
    },
    { displayName: "PF1 Psionics: Actor" },
  );
}
