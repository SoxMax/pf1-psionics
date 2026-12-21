import { MODULE_ID } from "../../scripts/const.mjs";
import { createTestActor, createOwnedItem, cleanupTestDocuments } from "./helpers.mjs";

const wait = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));

/** Change an input/select inside the sheet and fire `change` so submitOnChange saves it. */
async function edit(sheet, name, value) {
  const input = sheet.element.querySelector(`[name="${name}"]`);
  if (!input) throw new Error(`No field ${name} in sheet`);
  input.value = value;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(600);
}

async function psionActor() {
  const actor = await createTestActor();
  await createOwnedItem(actor, {
    name: "Psion Manifesting",
    type: `${MODULE_ID}.manifester`,
    system: { identifier: "psion", class: "psion", ability: "int" },
  });
  await createOwnedItem(actor, {
    name: "Wilder Manifesting",
    type: `${MODULE_ID}.manifester`,
    system: { identifier: "wilder", class: "wilder", ability: "cha" },
  });
  return actor;
}

const powerData = (system = {}) => ({ name: "Test Power", type: `${MODULE_ID}.power`, system });

/** Labels of the checkbox choices of a TraitSelector. */
function choiceLabels(app) {
  return [...app.element.querySelectorAll('input[type="checkbox"]')]
    .map((i) => i.closest("label")?.textContent.trim());
}

/** Open the subdiscipline trait selector of a sheet and return its checkbox values. */
async function openSubdisciplineChoices(item) {
  item.sheet.element.querySelector('[data-action="editTraits"][data-options="subdiscipline"]').click();
  await wait(600);
  const app = Object.values(item.apps).find((a) => a instanceof pf1.applications.TraitSelector);
  if (!app) throw new Error("No TraitSelector opened");
  return { app, values: choiceLabels(app) };
}

export function registerPowerSheetTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.power-sheet`,
    ({ describe, it, after, assert }) => {
      after(cleanupTestDocuments);

      describe("PowerSheet", function () {
        this.timeout(15000);

        it("is the registered sheet class and renders the main fields", async () => {
          const actor = await psionActor();
          const item = await createOwnedItem(actor, powerData());
          try {
            await item.sheet.render({ force: true });
            assert.strictEqual(item.sheet.constructor.name, "PowerSheet");
            const el = item.sheet.element;
            for (const name of ["system.level", "system.discipline", "system.manifester", "system.modifiers.cl",
              "system.modifiers.sl", "system.pr", "system.atWill", "system.display.visual",
              "system.manifestTime.value", "system.manifestTime.units"]) {
              assert.exists(el.querySelector(`[name="${name}"]`), name);
            }
          }
          finally { await item.sheet.close(); }
        });

        it("shows learned-at classes by name, sorted", async () => {
          const actor = await psionActor();
          const item = await createOwnedItem(actor, powerData({ learnedAt: { class: { psychicWarrior: 2, psion: 3, giftedBlade: 1 } } }));
          try {
            await item.sheet.render({ force: true });
            const labels = [...item.sheet.element.querySelectorAll(".learned-at .tag label")].map((l) => l.textContent.trim());
            assert.deepEqual(labels, ["Gifted Blade", "Psion", "Psychic Warrior"]);
          }
          finally { await item.sheet.close(); }
        });

        it("lists the actor's manifester identifiers in the manifester select", async () => {
          const actor = await psionActor();
          const item = await createOwnedItem(actor, powerData({ manifester: "wilder" }));
          try {
            await item.sheet.render({ force: true });
            const select = item.sheet.element.querySelector('[name="system.manifester"]');
            assert.strictEqual(select.tagName, "SELECT");
            const options = [...select.options].filter((o) => o.value);
            assert.sameMembers(options.map((o) => o.value), ["psion", "wilder"]);
            assert.strictEqual(options.find((o) => o.value === "psion").textContent.trim(), "Psion Manifesting");
            assert.strictEqual(select.value, "wilder");
          }
          finally { await item.sheet.close(); }
        });

        it("renders for a world power (no actor) without a manifester select", async () => {
          const item = /** @type {any} */ (await Item.create(/** @type {any} */ (powerData())));
          try {
            await item.sheet.render({ force: true });
            const field = item.sheet.element.querySelector('[name="system.manifester"]');
            assert.notStrictEqual(field?.tagName, "SELECT");
          }
          finally {
            await item.sheet.close();
            await item.delete();
          }
        });

        it("editing level, discipline and manifester updates the item", async () => {
          const actor = await psionActor();
          const item = await createOwnedItem(actor, powerData());
          try {
            await item.sheet.render({ force: true });
            await edit(item.sheet, "system.level", "3");
            assert.strictEqual(actor.items.get(item.id).system.level, 3);
            await edit(item.sheet, "system.discipline", "telepathy");
            assert.strictEqual(actor.items.get(item.id).system.discipline, "telepathy");
            await edit(item.sheet, "system.manifester", "psion");
            assert.strictEqual(actor.items.get(item.id).system.manifester, "psion");
            await edit(item.sheet, "system.display.visual", "true");
            await edit(item.sheet, "system.modifiers.cl", "2");
            assert.strictEqual(actor.items.get(item.id).system.modifiers.cl, 2);
          }
          finally { await item.sheet.close(); }
        });

        it("the actions tab lists actions; add and delete work on the actions record", async () => {
          const actor = await psionActor();
          const item = await createOwnedItem(actor, powerData());
          try {
            await item.sheet.render({ force: true });
            assert.strictEqual(item.sheet.element.querySelectorAll(".item-list [data-action-id]").length, 0);

            item.sheet.element.querySelector('[data-action="createAction"]').click();
            await wait(800);
            const live = actor.items.get(item.id);
            assert.strictEqual(Object.keys(live.system._source.actions).length, 1);
            const [id] = Object.keys(live.system._source.actions);
            assert.exists(item.sheet.element.querySelector(`.item-list [data-action-id="${id}"]`));

            // Close the action's own sheet, then delete (shift skips the confirm dialog)
            for (const app of Object.values(live.actions.get(id).apps ?? {})) await app.close();
            const del = item.sheet.element.querySelector(`[data-action-id="${id}"] [data-action="deleteAction"]`);
            del.dispatchEvent(new globalThis.MouseEvent("click", { bubbles: true, shiftKey: true }));
            await wait(800);
            assert.strictEqual(Object.keys(actor.items.get(item.id).system._source.actions).length, 0);
          }
          finally { await item.sheet.close(); }
        });

        it("subdiscipline choices follow the discipline", async () => {
          const actor = await psionActor();
          const item = await createOwnedItem(actor, powerData({ discipline: "telepathy" }));
          try {
            await item.sheet.render({ force: true });
            const first = await openSubdisciplineChoices(item);
            assert.sameMembers(first.values, ["Charm", "Compulsion"]);
            await first.app.close();

            await edit(item.sheet, "system.discipline", "psychoportation");
            const second = await openSubdisciplineChoices(item);
            assert.sameMembers(second.values, ["Teleportation"]);
            await second.app.close();
          }
          finally { await item.sheet.close(); }
        });

        it("the descriptors editor offers PF1's spell descriptors", async () => {
          const actor = await psionActor();
          const item = await createOwnedItem(actor, powerData());
          try {
            await item.sheet.render({ force: true });
            item.sheet.element.querySelector('[data-action="editTraits"][data-options="spellDescriptors"]').click();
            await wait(600);
            const app = Object.values(item.apps).find((a) => a instanceof pf1.applications.TraitSelector);
            assert.exists(app);
            const expected = Object.values(pf1.config.spellDescriptors).map((l) => game.i18n.localize(l));
            assert.sameMembers(choiceLabels(app), expected);
            await app.close();
          }
          finally { await item.sheet.close(); }
        });

        it("shows the sidebar discipline and subdiscipline", async () => {
          const actor = await psionActor();
          const item = await createOwnedItem(actor, powerData({ discipline: "telepathy", subdiscipline: ["charm"] }));
          try {
            await item.sheet.render({ force: true });
            const text = item.sheet.element.querySelector(".sidebar").textContent;
            assert.include(text, "Telepathy");
            assert.include(text, "Charm");
          }
          finally { await item.sheet.close(); }
        });
      });
    },
    { displayName: "PF1 Psionics: Power sheet" },
  );
}
