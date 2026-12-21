import { MODULE_ID } from "../../scripts/const.mjs";
import { createTestActor, createOwnedItem, cleanupTestDocuments } from "./helpers.mjs";

export function registerPowerModelTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.power-model`,
    ({ describe, it, after, assert }) => {
      after(cleanupTestDocuments);

      describe("PowerModel", () => {
        it("creates a power with v12 defaults", () => {
          const item = /** @type {any} */ (new Item.implementation(/** @type {any} */ ({ name: "Test Power", type: `${MODULE_ID}.power` })));
          assert.instanceOf(item.system, /** @type {any} */ (game.modules.get(MODULE_ID)).api.models.PowerModel);
          assert.strictEqual(item.system.level, 1);
          assert.strictEqual(item.system.discipline, "athanatism");
          assert.isTrue(item.system.pr);
          // Mirrors SpellModel: v12 traits are {base, standard, custom} Trait objects.
          assert.instanceOf(item.system.descriptors.base, Set);
          assert.instanceOf(item.system.subdiscipline.base, Set);
          assert.deepEqual(Object.keys(item.system.display).sort(), ["auditory", "material", "mental", "olfactory", "visual"]);
          assert.strictEqual(item.system.manifestTime.units, "standard");
        });

        it("stores actions as a record", async () => {
          const actor = await createTestActor();
          const item = await createOwnedItem(actor, {
            name: "P",
            type: `${MODULE_ID}.power`,
            system: { actions: { abc12345: { name: "Use", actionType: "spellsave" } } },
          });
          assert.strictEqual(item.actions.get("abc12345").name, "Use");
          assert.isEmpty(item.system._pending ?? {});
        });

        it("tolerates leftover 0.x data", () => {
          const item = /** @type {any} */ (new Item.implementation(/** @type {any} */ ({
            name: "Old",
            type: `${MODULE_ID}.power`,
            system: { manifestor: "primary", display: { olefactory: true }, actions: [{ name: "Use" }] },
          })));
          assert.isTrue(item.system.display.olfactory);
          assert.strictEqual(item.system.manifester, "primary");
          assert.strictEqual(item.actions.size, 1);
        });

        it("registers powers for use/postUse script calls", () => {
          assert.isTrue(pf1.registry.scriptCalls.get("use").itemTypes.has(`${MODULE_ID}.power`));
          assert.isTrue(pf1.registry.scriptCalls.get("postUse").itemTypes.has(`${MODULE_ID}.power`));
        });

        it("exposes psionics config", () => {
          const cfg = pf1.config.psionics;
          for (const key of ["disciplines", "subdisciplines", "subdisciplineMap", "powerLevels", "activeEnergyTypes", "displays"]) {
            assert.isObject(cfg[key], key);
          }
          for (const label of Object.values(cfg.activeEnergyTypes).concat(Object.values(cfg.subdisciplines))) {
            assert.notEqual(game.i18n.localize(label), label, `missing i18n ${label}`);
          }
        });
      });
    },
    { displayName: "PF1 Psionics: Power model" },
  );
}
