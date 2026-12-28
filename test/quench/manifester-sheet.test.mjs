import { MODULE_ID } from "../../scripts/const.mjs";
import { POINTS_PER_LEVEL } from "../../scripts/data/powerpoints.mjs";
import { createPsion, createOwnedItem, waitFor, nextRender, edit } from "./helpers.mjs";

/** Psion 5, Int 16, with no manifester: each test adds its own. */
const psionActor = () => createPsion({ manifester: false });

function manifesterData(system = {}) {
  return {
    name: "Psion Manifesting",
    type: `${MODULE_ID}.manifester`,
    system: { identifier: "psion", class: "psion", ability: "int", progression: "high", ...system },
  };
}

export function registerManifesterSheetTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.manifester-sheet`,
    ({ describe, it, assert }) => {
      describe("ManifesterSheet", () => {
        it("is the registered sheet class and renders the main fields", async () => {
          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData());
          try {
            await m.sheet.render({ force: true });
            assert.strictEqual(m.sheet.constructor.name, "ManifesterSheet");
            const el = m.sheet.element;
            for (const name of ["system.progression", "system.ability", "system.class", "system.cl.formula",
              "system.concentration.formula", "system.powerPoints.formula", "system.classOffset", "system.identifier"]) {
              assert.exists(el.querySelector(`[name="${name}"]`), name);
            }
            const klass = el.querySelector('[name="system.class"]');
            assert.strictEqual(klass.tagName, "SELECT");
            assert.exists([...klass.options].find((o) => o.value === "psion"));
            assert.exists([...klass.options].find((o) => o.value === "_hd"));
          }
          finally { await m.sheet.close(); }
        });

        it("shows derived CL, concentration and PP", async () => {
          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData());
          try {
            await m.sheet.render({ force: true });
            const text = m.sheet.element.textContent;
            assert.include(text, `${POINTS_PER_LEVEL.high[5] + 7}`);
            assert.exists(m.sheet.element.querySelector('[data-derived="cl"]'));
            assert.strictEqual(m.sheet.element.querySelector('[data-derived="cl"]').textContent.trim(), "5");
            assert.strictEqual(m.sheet.element.querySelector('[data-derived="concentration"]').textContent.trim(), "8");
            // Psionic terms, and the header keeps a space between label and value
            assert.notInclude(text, "Caster Level");
            const summary = m.sheet.element.querySelector(".summary").innerText.replace(/\s+/g, " ");
            assert.include(summary, "ML: 5");
            assert.include(summary, `Maximum Power Points: ${POINTS_PER_LEVEL.high[5] + 7}`);
          }
          finally { await m.sheet.close(); }
        });

        it("re-renders without error when the item is updated", async () => {
          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData());
          try {
            await m.sheet.render({ force: true });
            const rendered = nextRender(m.sheet);
            await actor.items.get(m.id).update({ "system.progression": "low" });
            await rendered;
            const select = m.sheet.element.querySelector('[name="system.progression"]');
            assert.strictEqual(select.value, "low");
          }
          finally { await m.sheet.close(); }
        });

        it("editing a field in the sheet updates the item and the derived values", async () => {
          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData());
          try {
            await m.sheet.render({ force: true });
            await edit(m.sheet, '[name="system.cl.formula"]', "2");
            const live = actor.items.get(m.id);
            assert.strictEqual(live.system.cl.formula, "2");
            assert.strictEqual(live.system.cl.total, 7);
            assert.strictEqual(m.sheet.element.querySelector('[data-derived="cl"]').textContent.trim(), "7");

            await edit(m.sheet, '[name="system.progression"]', "low");
            assert.strictEqual(actor.items.get(m.id).system.progression, "low");
            assert.strictEqual(
              Number(m.sheet.element.querySelector('[data-derived="pp"]').textContent.trim()),
              actor.items.get(m.id).system.powerPoints.max,
            );
          }
          finally { await m.sheet.close(); }
        });

        it("renders for a world item (no actor): free-text class", async () => {
          const item = /** @type {any} */ (await Item.create(/** @type {any} */ (manifesterData())));
          try {
            await item.sheet.render({ force: true });
            const klass = item.sheet.element.querySelector('[name="system.class"]');
            assert.strictEqual(klass.tagName, "INPUT");
          }
          finally {
            await item.sheet.close();
            await item.delete();
          }
        });
      });

      describe("Manifester identifier uniqueness", () => {
        it("de-duplicates the identifier of a second manifester on the same actor", async () => {
          const actor = await psionActor();
          const first = await createOwnedItem(actor, manifesterData());
          const second = await createOwnedItem(actor, manifesterData());
          const third = await createOwnedItem(actor, manifesterData());
          assert.strictEqual(first.system.identifier, "psion");
          assert.strictEqual(second.system.identifier, "psion2");
          assert.strictEqual(third.system.identifier, "psion3");
          assert.hasAllKeys(actor.system.psionics.manifesters, ["psion", "psion2", "psion3"]);
        });

        it("de-duplicates identifiers within one creation batch", async () => {
          const actor = await psionActor();
          const created = await actor.createEmbeddedDocuments("Item", [manifesterData(), manifesterData()]);
          const ids = created.map((m) => m.system.identifier).sort();
          assert.deepEqual(ids, ["psion", "psion2"]);
          assert.hasAllKeys(actor.system.psionics.manifesters, ["psion", "psion2"]);
        });

        it("de-duplicates blank identifiers within one batch", async () => {
          const actor = await psionActor();
          const created = await actor.createEmbeddedDocuments("Item", [manifesterData({ identifier: "" }), manifesterData({ identifier: "" })]);
          assert.notStrictEqual(created[0].system.identifier, created[1].system.identifier);
          assert.lengthOf(Object.keys(actor.system.psionics.manifesters), 2);
        });

        it("de-duplicates an identifier edited to an existing one", async () => {
          const actor = await psionActor();
          await createOwnedItem(actor, manifesterData());
          const second = await createOwnedItem(actor, manifesterData({ identifier: "other" }));
          await second.update({ "system.identifier": "psion" });
          assert.strictEqual(actor.items.get(second.id).system.identifier, "psion2");
        });

        it("fills a blank identifier from the name", async () => {
          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData({ identifier: "" }));
          assert.strictEqual(m.system.identifier, pf1.utils.createTag("Psion Manifesting"));
          assert.hasAnyKeys(actor.system.psionics.manifesters, [m.system.identifier]);
        });

        it("keeps the identifier on an actor-less item", () => {
          const item = /** @type {any} */ (new Item.implementation(/** @type {any} */ (manifesterData())));
          assert.strictEqual(item.system.identifier, "psion");
        });

        it("never stores a blank identifier: world item creation and an edit to blank use the name", async () => {
          const world = /** @type {any} */ (await Item.create(/** @type {any} */ (manifesterData({ identifier: "" }))));
          try {
            assert.strictEqual(world.system.identifier, pf1.utils.createTag("Psion Manifesting"));
          }
          finally {
            await world.delete();
          }

          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData());
          await m.update({ "system.identifier": "" });
          const expected = pf1.utils.createTag("Psion Manifesting");
          assert.strictEqual(actor.items.get(m.id).system.identifier, expected);
          assert.hasAllKeys(actor.system.psionics.manifesters, [expected]);
        });

        it("renaming the identifier relinks the actor's powers", async () => {
          const actor = await psionActor();
          const m = await createOwnedItem(actor, manifesterData());
          const power = await createOwnedItem(actor, { name: "Linked", type: `${MODULE_ID}.power`, system: { manifester: "psion" } });
          const other = await createOwnedItem(actor, { name: "Elsewhere", type: `${MODULE_ID}.power`, system: { manifester: "wilder" } });
          await m.update({ "system.identifier": "mind" });
          await waitFor(() => actor.items.get(power.id).system.manifester === "mind");
          assert.strictEqual(actor.items.get(power.id).system.getManifester(), actor.items.get(m.id).system);
          assert.strictEqual(actor.items.get(other.id).system.manifester, "wilder");
        });
      });
    },
    { displayName: "PF1 Psionics: Manifester sheet" },
  );
}
