import { MODULE_ID } from "../../scripts/const.mjs";
import { createTestActor, createOwnedItem, waitFor, nextRender, edit } from "./helpers.mjs";

const ACTION_ID = "sheetact00000001";

/** An actor with a power (or other item type) holding one action. */
async function itemWithAction(type = `${MODULE_ID}.power`) {
  const actor = await createTestActor();
  return createOwnedItem(actor, {
    name: "Sheet Test",
    type,
    system: { actions: { [ACTION_ID]: { _id: ACTION_ID, name: "Use", actionType: "other" } } },
  });
}

/** Open the action sheet on its Conditionals tab. */
async function openSheet(item) {
  const action = item.actions.get(ACTION_ID);
  await action.sheet.render({ force: true });
  action.sheet.changeTab("conditionals", "primary");
  return action.sheet;
}

const actionOf = (item) => item.actions.get(ACTION_ID);
const flagsOf = (item) => actionOf(item).flags?.[MODULE_ID]?.augments ?? {};
const conditionalsOf = (item) => [...actionOf(item).conditionals];
const chargesOf = (item, id) => [...actionOf(item).conditionals.get(id).modifiers].find((m) => m.target === "charges");

const card = (id) => `.psionics-augment[data-conditional="${id}"]`;

/** Click `selector` in the sheet and wait for the re-render its save causes. */
async function click(sheet, selector) {
  const button = sheet.element.querySelector(selector);
  if (!button) throw new Error(`No ${selector} in action sheet`);
  const rendered = nextRender(sheet);
  button.click();
  await rendered;
}

const clickNewAugment = (sheet) => click(sheet, '[data-action="psionicsAddAugment"]');

/** Run `fn` (a data change) and wait for the sheet's re-render. */
async function rerendered(sheet, fn) {
  const rendered = nextRender(sheet);
  const result = await fn();
  await rendered;
  return result;
}

/** An ordinary (non-augment) conditional on the action. */
async function addPlainConditional(sheet, item) {
  const [conditional] = await rerendered(sheet, () =>
    pf1.models.components.Conditional.create([{ name: "Plain" }], { parent: actionOf(item) }));
  return conditional;
}

export function registerAugmentSheetTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.augment-sheet`,
    ({ describe, it, assert }) => {
      describe("Augments section in the action sheet", function () {
        this.timeout(20000);

        it("New augment creates a conditional named New Augment with metadata and a hidden charges modifier", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);

            const conditionals = conditionalsOf(item);
            assert.lengthOf(conditionals, 1);
            const conditional = conditionals[0];
            assert.strictEqual(conditional.name, "New Augment");
            const meta = flagsOf(item)[conditional.id];
            assert.exists(meta, "metadata keyed by the conditional id");
            assert.strictEqual(meta.cost, 1);
            assert.notProperty(meta, "tag");

            const charges = [...conditional.modifiers].filter((m) => m.target === "charges");
            assert.lengthOf(charges, 1);
            assert.strictEqual(charges[0].formula, "1 * @augments.newAugment");
            assert.exists(sheet.element.querySelector(card(conditional.id)));
            assert.notExists(sheet.element.querySelector(`${card(conditional.id)} [data-modifier="${charges[0].id}"]`));
          } finally {
            await sheet.close();
          }
        });

        it("two new augments get different keys", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            await clickNewAugment(sheet);
            const names = conditionalsOf(item).map((c) => c.name);
            assert.deepEqual(names, ["New Augment", "New Augment 2"]);
            const keys = [...sheet.element.querySelectorAll(".psionics-augment-key")].map((el) => el.textContent.trim());
            assert.deepEqual(keys, ["@augments.newAugment", "@augments.newAugment2"]);
          } finally {
            await sheet.close();
          }
        });

        it("augment rows are absent from PF1's list; an ordinary conditional stays", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const plain = await addPlainConditional(sheet, item);
            const augment = conditionalsOf(item).find((c) => c.id !== plain.id);

            assert.notExists(sheet.element.querySelector(`ol.conditionals > li.conditional[data-conditional="${augment.id}"]`));
            assert.exists(sheet.element.querySelector(`ol.conditionals > li.conditional[data-conditional="${plain.id}"]`));
            assert.notExists(sheet.element.querySelector(card(plain.id)));
          } finally {
            await sheet.close();
          }
        });

        it("renaming changes the key and re-points the hidden charges formula", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            await edit(sheet, `${card(conditional.id)} [data-field="name"]`, "Extra Dice");

            assert.strictEqual(actionOf(item).conditionals.get(conditional.id).name, "Extra Dice");
            assert.strictEqual(chargesOf(item, conditional.id).formula, "1 * @augments.extraDice");
            const key = sheet.element.querySelector(`${card(conditional.id)} .psionics-augment-key`);
            assert.strictEqual(key.textContent.trim(), "@augments.extraDice");
          } finally {
            await sheet.close();
          }
        });

        it("renaming to a name without a key is refused", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            // Refused before any save, so no re-render to wait for: the input is reset in place
            const input = sheet.element.querySelector(`${card(conditional.id)} [data-field="name"]`);
            input.value = "!!";
            input.dispatchEvent(new Event("change", { bubbles: true }));

            const message = game.i18n.localize("PF1-Psionics.Augments.Warning.NoKey");
            const shown = () => Array.from(document.querySelectorAll("#notifications .notification"), (el) => el.textContent.trim());
            await waitFor(() => shown().includes(message));
            assert.strictEqual(input.value, "New Augment");
            assert.strictEqual(actionOf(item).conditionals.get(conditional.id).name, "New Augment");
            assert.strictEqual(chargesOf(item, conditional.id).formula, "1 * @augments.newAugment");
          } finally {
            await sheet.close();
          }
        });

        it("editing a card keeps the tab's scroll position", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            // A fixed height, so four augments overflow the tab whatever the window size
            sheet.setPosition({ height: 400 });
            for (let i = 0; i < 4; i++) await clickNewAugment(sheet);
            const tab = sheet.element.querySelector('section.tab[data-tab="conditionals"]');
            // The module records the position in its own scroll listener; wait for that event
            const scrolledEvent = new Promise((resolve) => tab.addEventListener("scroll", resolve, { once: true }));
            tab.scrollTop = tab.scrollHeight;
            await scrolledEvent;
            const scrolled = tab.scrollTop;
            assert.isAbove(scrolled, 100, "the tab scrolls with four augments");

            const last = conditionalsOf(item).at(-1);
            await edit(sheet, `${card(last.id)} [data-field="cost"]`, "2");
            const after = sheet.element.querySelector('section.tab[data-tab="conditionals"]');
            assert.approximately(after.scrollTop, scrolled, 5);
          } finally {
            await sheet.close();
          }
        });

        it("a re-render keeps focus on the focused card field", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            sheet.element.querySelector(`${card(conditional.id)} [data-field="maxUses"]`).focus();
            await rerendered(sheet, () => actionOf(item).update({ flags: { [MODULE_ID]: { augments: { [conditional.id]: { cost: 2 } } } } }));

            const focused = sheet.element.querySelector(`${card(conditional.id)} [data-field="maxUses"]`);
            assert.strictEqual(document.activeElement, focused);
          } finally {
            await sheet.close();
          }
        });

        it("renaming to another augment's name shows the duplicate warning", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            await clickNewAugment(sheet);
            assert.notExists(sheet.element.querySelector(".psionics-augment-duplicate"));

            const [, second] = conditionalsOf(item);
            await edit(sheet, `${card(second.id)} [data-field="name"]`, "New Augment");
            assert.strictEqual(actionOf(item).conditionals.get(second.id).name, "New Augment");
            assert.lengthOf(sheet.element.querySelectorAll(".psionics-augment-duplicate"), 2);
          } finally {
            await sheet.close();
          }
        });

        it("Power Point Cost updates metadata and the generated charges formula", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            await edit(sheet, `${card(conditional.id)} [data-field="cost"]`, "3");

            assert.strictEqual(flagsOf(item)[conditional.id].cost, 3);
            assert.strictEqual(chargesOf(item, conditional.id).formula, "3 * @augments.newAugment");
            assert.notExists(sheet.element.querySelector(".psionics-augment-formula-warning"));
          } finally {
            await sheet.close();
          }
        });

        it("a customized charges formula is shown in a warning, kept by renames and replaced by the Power Point Cost", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            const custom = "2 * @augments.newAugment + 1";
            const modifierId = chargesOf(item, conditional.id).id;
            await actionOf(item).update({
              conditionals: { [conditional.id]: { modifiers: { [modifierId]: { formula: custom } } } },
            });
            await waitFor(() => sheet.element.querySelector(".psionics-augment-formula-warning"));
            assert.include(sheet.element.querySelector(".psionics-augment-formula-warning").textContent, custom);

            await edit(sheet, `${card(conditional.id)} [data-field="name"]`, "Renamed");
            assert.strictEqual(chargesOf(item, conditional.id).formula, custom);

            await edit(sheet, `${card(conditional.id)} [data-field="cost"]`, "3");
            assert.strictEqual(flagsOf(item)[conditional.id].cost, 3);
            assert.strictEqual(chargesOf(item, conditional.id).formula, "3 * @augments.renamed");
            assert.notExists(sheet.element.querySelector(".psionics-augment-formula-warning"));
          } finally {
            await sheet.close();
          }
        });

        it("saves max uses and focus", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            await edit(sheet, `${card(conditional.id)} [data-field="maxUses"]`, "3");
            await edit(sheet, `${card(conditional.id)} [data-field="requiresFocus"]`, true);

            const meta = flagsOf(item)[conditional.id];
            assert.strictEqual(meta.maxUses, 3);
            assert.isTrue(meta.requiresFocus);
          } finally {
            await sheet.close();
          }
        });

        it("notes: add, edit and delete single-line notes", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            const addNote = (field) => click(sheet, `${card(conditional.id)} [data-note-add="${field}"]`);
            const note = (field, index) => `${card(conditional.id)} input[data-field="${field}"][data-index="${index}"]`;

            await addNote("effectNotes");
            assert.strictEqual(document.activeElement, sheet.element.querySelector(note("effectNotes", 0)), "the new note has focus");
            await edit(sheet, note("effectNotes", 0), "one");
            await addNote("effectNotes");
            await edit(sheet, note("effectNotes", 1), "two");
            await addNote("footerNotes");
            await edit(sheet, note("footerNotes", 0), "foot");
            assert.deepEqual(flagsOf(item)[conditional.id].effectNotes, ["one", "two"]);
            assert.deepEqual(flagsOf(item)[conditional.id].footerNotes, ["foot"]);

            await click(sheet, `${card(conditional.id)} [data-note-delete="effectNotes"][data-index="0"]`);
            assert.deepEqual(flagsOf(item)[conditional.id].effectNotes, ["two"]);
            assert.notExists(sheet.element.querySelector(`${card(conditional.id)} textarea`));
          } finally {
            await sheet.close();
          }
        });

        it("cards show no effect rows, even for an augment with a non-PP modifier", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            await rerendered(sheet, () => pf1.models.components.ConditionalModifier.create([{ target: "dc", formula: "1" }], {
              parent: actionOf(item).conditionals.get(conditional.id),
            }));

            assert.notExists(sheet.element.querySelector(".psionics-augments .conditional-modifier"));
            assert.notExists(sheet.element.querySelector('.psionics-augments [data-action="addConditionalModifier"]'));
            assert.lengthOf(sheet.element.querySelectorAll(".psionics-augments"), 1);
          } finally {
            await sheet.close();
          }
        });

        it("deleting an augment removes the conditional and its metadata; the ordinary conditional stays", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const plain = await addPlainConditional(sheet, item);
            const augment = conditionalsOf(item).find((c) => c.id !== plain.id);
            await actionOf(item).conditionals.get(augment.id).delete();
            // The render after the delete prunes the orphaned metadata in a second update
            await waitFor(() => Object.keys(flagsOf(item)).length === 0);

            assert.deepEqual(conditionalsOf(item).map((c) => c.id), [plain.id]);
            await waitFor(() => !sheet.element.querySelector(".psionics-augment"));
          } finally {
            await sheet.close();
          }
        });

        it("no section or button on a non-power item", async () => {
          const item = await itemWithAction("feat");
          const sheet = await openSheet(item);
          try {
            assert.notExists(sheet.element.querySelector('[data-action="psionicsAddAugment"]'));
            assert.notExists(sheet.element.querySelector(".psionics-augments"));
          } finally {
            await sheet.close();
          }
        });
      });
    },
    { displayName: "pf1-psionics: Augment sheet" },
  );
}
