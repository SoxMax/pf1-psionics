import { MODULE_ID } from "../../scripts/const.mjs";
import { createTestActor, createOwnedItem, cleanupTestDocuments } from "./helpers.mjs";

const ACTION_ID = "sheetact00000001";
const wait = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));

/** An actor with a power (or other item type) holding one action. */
async function itemWithAction(type = `${MODULE_ID}.power`) {
  const actor = await createTestActor();
  return createOwnedItem(actor, {
    name: "Sheet Test",
    type,
    system: { actions: { [ACTION_ID]: { _id: ACTION_ID, name: "Use", actionType: "other" } } },
  });
}

/** Open the action sheet on its Conditionals tab and wait for the render. */
async function openSheet(item) {
  const action = item.actions.get(ACTION_ID);
  await action.sheet.render({ force: true });
  await wait(500);
  return action.sheet;
}

const flagsOf = (item) => item.actions.get(ACTION_ID).flags?.[MODULE_ID]?.augments ?? {};
const conditionalsOf = (item) => [...item.actions.get(ACTION_ID).conditionals];

const chargesOf = (item, id) =>
  [...item.actions.get(ACTION_ID).conditionals.get(id).modifiers].find((m) => m.target === "charges");

/** Poll until `check()` is truthy (up to 5 s). */
async function waitFor(check) {
  for (let i = 0; i < 50; i++) {
    if (check()) return;
    await wait(100);
  }
  throw new Error("Timed out waiting for condition");
}

/** Change a field of the panel and fire `change`. */
async function edit(sheet, selector, value) {
  const input = sheet.element.querySelector(selector);
  if (!input) throw new Error(`No ${selector} in action sheet`);
  input.value = value;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(700);
}

async function clickNewAugment(sheet) {
  const button = sheet.element.querySelector('[data-action="psionicsAddAugment"]');
  if (!button) throw new Error("No New Augment button");
  button.click();
  await wait(700);
}

export function registerAugmentSheetTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.augment-sheet`,
    ({ describe, it, after, assert }) => {
      after(async function () {
        this.timeout(30000);
        await cleanupTestDocuments();
      });

      describe("Augment panel in the action sheet", function () {
        this.timeout(20000);

        it("New Augment creates a conditional, metadata and a charges modifier", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);

            const conditionals = conditionalsOf(item);
            assert.lengthOf(conditionals, 1);
            const conditional = conditionals[0];
            const meta = flagsOf(item)[conditional.id];
            assert.exists(meta, "metadata keyed by the conditional id");
            assert.strictEqual(meta.cost, 1);
            assert.isTrue(meta.tag.length > 0);

            const charges = [...conditional.modifiers].filter((m) => m.target === "charges");
            assert.lengthOf(charges, 1);
            assert.strictEqual(charges[0].formula, `1 * @augments.${meta.tag}`);
            assert.exists(sheet.element.querySelector(`.psionics-augment-panel[data-conditional="${conditional.id}"]`));
          } finally {
            await sheet.close();
          }
        });

        it("two new augments get different tags", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            await clickNewAugment(sheet);
            const tags = Object.values(flagsOf(item)).map((m) => m.tag);
            assert.lengthOf(tags, 2);
            assert.notStrictEqual(tags[0], tags[1]);
          } finally {
            await sheet.close();
          }
        });

        it("editing the cost updates metadata and the charges formula", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            await edit(sheet, `.psionics-augment-panel[data-conditional="${conditional.id}"] [data-field="cost"]`, "2");

            const meta = flagsOf(item)[conditional.id];
            assert.strictEqual(meta.cost, 2);
            const [charges] = [...item.actions.get(ACTION_ID).conditionals.get(conditional.id).modifiers].filter(
              (m) => m.target === "charges",
            );
            assert.strictEqual(charges.formula, `2 * @augments.${meta.tag}`);
          } finally {
            await sheet.close();
          }
        });

        it("renaming keeps the tag and the formula", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            const tag = flagsOf(item)[conditional.id].tag;
            await edit(sheet, `[name="conditionals.${conditional.id}.name"]`, "Renamed Augment");

            assert.strictEqual(item.actions.get(ACTION_ID).conditionals.get(conditional.id).name, "Renamed Augment");
            assert.strictEqual(flagsOf(item)[conditional.id].tag, tag);
          } finally {
            await sheet.close();
          }
        });

        it("saves max uses, focus and notes", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            const panel = `.psionics-augment-panel[data-conditional="${conditional.id}"]`;
            await edit(sheet, `${panel} [data-field="maxUses"]`, "3");
            await edit(sheet, `${panel} [data-field="effectNotes"]`, "one\ntwo");
            await edit(sheet, `${panel} [data-field="footerNotes"]`, "foot");
            const focus = sheet.element.querySelector(`${panel} [data-field="requiresFocus"]`);
            focus.checked = true;
            focus.dispatchEvent(new Event("change", { bubbles: true }));
            await wait(700);

            const meta = flagsOf(item)[conditional.id];
            assert.strictEqual(meta.maxUses, 3);
            assert.deepEqual(meta.effectNotes, ["one", "two"]);
            assert.deepEqual(meta.footerNotes, ["foot"]);
            assert.isTrue(meta.requiresFocus);
          } finally {
            await sheet.close();
          }
        });

        it("changing the cost rewrites a generated charges formula", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            const panel = `.psionics-augment-panel[data-conditional="${conditional.id}"]`;
            await edit(sheet, `${panel} [data-field="cost"]`, "3");
            const tag = flagsOf(item)[conditional.id].tag;
            assert.strictEqual(chargesOf(item, conditional.id).formula, `3 * @augments.${tag}`);
            assert.notExists(sheet.element.querySelector(".psionics-augment-formula-warning"));
          } finally {
            await sheet.close();
          }
        });

        it("keeps a customized charges formula and warns about it", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            const tag = flagsOf(item)[conditional.id].tag;
            const custom = `2 * @augments.${tag} + 1`;
            const modifierId = chargesOf(item, conditional.id).id;
            await item.actions.get(ACTION_ID).update({
              conditionals: { [conditional.id]: { modifiers: { [modifierId]: { formula: custom } } } },
            });
            await waitFor(() => sheet.element.querySelector(".psionics-augment-formula-warning"));

            const panel = `.psionics-augment-panel[data-conditional="${conditional.id}"]`;
            await edit(sheet, `${panel} [data-field="cost"]`, "3");
            assert.strictEqual(flagsOf(item)[conditional.id].cost, 3);
            assert.strictEqual(chargesOf(item, conditional.id).formula, custom);
            assert.exists(sheet.element.querySelector(".psionics-augment-formula-warning"));
          } finally {
            await sheet.close();
          }
        });

        it("deleting the conditional removes its metadata", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            const [conditional] = conditionalsOf(item);
            await item.actions.get(ACTION_ID).conditionals.get(conditional.id).delete();
            await wait(1000);

            assert.lengthOf(conditionalsOf(item), 0);
            assert.deepEqual(Object.keys(flagsOf(item)), []);
          } finally {
            await sheet.close();
          }
        });

        it("warns when two augments share a tag", async () => {
          const item = await itemWithAction();
          const sheet = await openSheet(item);
          try {
            await clickNewAugment(sheet);
            await clickNewAugment(sheet);
            assert.notExists(sheet.element.querySelector(".psionics-augment-warning"));

            const [first, second] = Object.keys(flagsOf(item));
            const tag = flagsOf(item)[first].tag;
            await item.actions.get(ACTION_ID).update({ flags: { [MODULE_ID]: { augments: { [second]: { tag } } } } });
            await wait(700);
            assert.exists(sheet.element.querySelector(".psionics-augment-warning"));
          } finally {
            await sheet.close();
          }
        });

        it("shows no panel or button on a non-power item", async () => {
          const item = await itemWithAction("feat");
          const sheet = await openSheet(item);
          try {
            assert.notExists(sheet.element.querySelector('[data-action="psionicsAddAugment"]'));
            assert.notExists(sheet.element.querySelector(".psionics-augment-panel"));
          } finally {
            await sheet.close();
          }
        });
      });
    },
    { displayName: "pf1-psionics: Augment sheet" },
  );
}
