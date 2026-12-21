import { MODULE_ID } from "../../scripts/const.mjs";
import { setAugmentCount, setPowerPointOffset, getUseState } from "../../scripts/action/action-use.mjs";
import { createTestActor, createOwnedItem, cleanupTestDocuments } from "./helpers.mjs";

const ACTION_ID = "rayact0000000001";
const AUGMENT_ID = "dmgcond000000001";
const OTHER_ID = "othcond000000001";

/** Level-5 psion with Int 16: manifester level 5. */
async function psionActor() {
  const actor = await createTestActor();
  await actor.update({ "system.abilities.int.value": 16 });
  await createOwnedItem(actor, { name: "Psion", type: "class", system: { tag: "psion", level: 5 } });
  await createOwnedItem(actor, {
    name: "Psion Manifesting",
    type: `${MODULE_ID}.manifester`,
    system: { identifier: "psion", class: "psion", ability: "int", progression: "high" },
  });
  actor.reset();
  await actor.psionics.powerPoints.setCurrent(20);
  return actor;
}

/**
 * Energy Ray: level 1 (1 PP), 1d6 fire, augment "Damage" = +1d6 (in the damage formula) and +1 PP per use.
 * @param {any} actor
 * @param {object} [augment] Metadata merged over `{ cost: 1 }`
 * @param {object} [action] Merged over the action's data
 */
function energyRay(actor, augment = {}, action = {}) {
  return createOwnedItem(actor, {
    name: "Energy Ray",
    type: `${MODULE_ID}.power`,
    system: {
      level: 1,
      discipline: "psychokinesis",
      manifester: "psion",
      actions: {
        [ACTION_ID]: {
          _id: ACTION_ID,
          name: "Manifest",
          actionType: "spellsave",
          save: { type: "ref" },
          damage: { parts: [{ formula: "1d6 + (@augments.damage)d6", types: ["fire"] }] },
          notes: { footer: ["Augment dice: [[@augments.damage]]"] },
          ...action,
          conditionals: {
            [AUGMENT_ID]: {
              _id: AUGMENT_ID,
              name: "Damage",
              modifiers: {
                chgmod0000000001: { _id: "chgmod0000000001", target: "charges", formula: "1 * @augments.damage" },
              },
            },
            [OTHER_ID]: {
              _id: OTHER_ID,
              name: "Other",
              modifiers: { dcmod00000000001: { _id: "dcmod00000000001", target: "dc", formula: "1" } },
            },
          },
          flags: {
            [MODULE_ID]: {
              augments: {
                [AUGMENT_ID]: {
                  cost: 1,
                  footerNotes: ["Augmented footer x[[@augments.damage]]"],
                  effectNotes: ["Augmented effect"],
                  ...augment,
                },
              },
            },
          },
        },
      },
    },
  });
}

/**
 * Use the power with the dialog skipped, after setting the augment count through the same
 * function the dialog's counter calls.
 * @param {any} item
 * @param {number} count
 * @param {object} [options] Extra use options
 * @returns {Promise<any>} The ActionUse, or undefined when refused
 */
async function useWithCount(item, count, options = {}) {
  const hookId = Hooks.on(/** @type {any} */ ("pf1.action.init"), (/** @type {any} */ actionUse) => {
    if (actionUse.item === item) setAugmentCount(actionUse, AUGMENT_ID, count);
  });
  try {
    const result = await item.use({ actionId: ACTION_ID, skipDialog: true, chatMessage: false, ...options });
    await getUseState(result)?.focusExpended;
    return result;
  }
  finally {
    Hooks.off(/** @type {any} */ ("pf1.action.init"), hookId);
  }
}

/** @param {any} actionUse */
function damageFormulas(actionUse) {
  return actionUse.shared.chatAttacks.flatMap((/** @type {any} */ a) => a.damage.rolls.map((/** @type {any} */ r) => r.formula)).join(" + ");
}

/** Messages created while running `fn`, deleted afterwards. */
async function withMessages(fn) {
  const before = new Set(game.messages.map((m) => m.id));
  const result = await fn();
  const messages = game.messages.filter((m) => !before.has(m.id));
  return { result, messages, cleanup: async () => { for (const m of messages) await m.delete(); } };
}

/** @param {string} html */
function textOf(html) {
  return new globalThis.DOMParser().parseFromString(html, "text/html").body.textContent.replace(/\s+/g, " ");
}

/**
 * Poll until `fn` returns a truthy value.
 * @param {() => any} fn
 * @param {number} [timeout]
 */
async function waitFor(fn, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = fn();
    if (value) return value;
    await new Promise((resolve) => globalThis.setTimeout(resolve, 50));
  }
  throw new Error("waitFor timed out");
}

/** @param {HTMLInputElement} input @param {string} value */
function setInput(input, value) {
  input.value = value;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

export function registerAugmentTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.augments`,
    ({ describe, it, after, assert }) => {
      after(async function () {
        this.timeout(60000);
        await cleanupTestDocuments();
      });

      describe("counts through the conditional", () => {
        it("count 3 adds 3d6 and 3 PP", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await energyRay(actor);
          const actionUse = await useWithCount(item, 3);
          assert.include(actionUse.shared.conditionals, AUGMENT_ID);
          assert.match(damageFormulas(actionUse), /\(?3\)?d6/);
          assert.strictEqual(actionUse.shared.rollData.chargeCost, 4);
          assert.strictEqual(actionUse.shared.rollData.augment.totalCost, 3);
          assert.strictEqual(actor.psionics.powerPoints.available, 16);
        });

        it("a DC augment in the save DC offset raises the card DC per use", async function () {
          this.timeout(30000);
          const actor = await psionActor();
          const item = await energyRay(actor, {}, { save: { type: "ref", dc: "1 * @augments.damage" } });
          const none = await useWithCount(item, 0);
          const two = await useWithCount(item, 2);
          assert.strictEqual(two.shared.saveDC, none.shared.saveDC + 2);
        });

        it("count 0 applies no conditional; @augments.damage is 0 in notes", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await energyRay(actor);
          const { result, messages, cleanup } = await withMessages(() => item.use({ actionId: ACTION_ID, skipDialog: true }));
          try {
            assert.notInclude(result.shared.conditionals, AUGMENT_ID);
            assert.strictEqual(result.shared.rollData.augments.damage, 0);
            assert.strictEqual(result.shared.rollData.augment.totalCost, 0);
            assert.strictEqual(actor.psionics.powerPoints.available, 19);
            assert.notMatch(damageFormulas(result), /\([1-9]\d*\)d6/);
            const text = textOf(messages.map((m) => m.content).join(""));
            assert.include(text, "Augment dice: 0");
            assert.notInclude(text, "Augmented footer");
            assert.strictEqual(messages[0].flags[MODULE_ID]?.augments?.damage, 0);
          }
          finally {
            await cleanup();
          }
        });

        it("the card gets augment notes and the counts flag", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await energyRay(actor);
          const { messages, cleanup } = await withMessages(() => useWithCount(item, 3, { chatMessage: true }));
          try {
            assert.strictEqual(messages.length, 1);
            assert.strictEqual(messages[0].flags[MODULE_ID]?.augments?.damage, 3);
            const text = textOf(messages[0].content);
            assert.include(text, "Augment dice: 3");
            assert.include(text, "Augmented footer x3");
            assert.include(text, "Augmented effect");
            // 1 + 3 PP, in psionic words
            assert.include(text, "Power Points: 4");
            assert.notInclude(text, "Charge Cost");
          }
          finally {
            await cleanup();
          }
        });

        it("a cost above the available power points is refused with a power point message", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          await actor.psionics.powerPoints.setCurrent(2);
          const item = await energyRay(actor);
          // Record warnings at the notifications boundary; PF1's own check would say "insufficient charges"
          const warnings = [];
          const warn = ui.notifications.warn;
          ui.notifications.warn = (message, options) => {
            warnings.push(game.i18n.format(String(message), options?.format ?? {}));
            return warn.call(ui.notifications, message, options);
          };
          try {
            const result = await useWithCount(item, 3); // 4 PP > 2
            assert.notExists(result?.shared?.chatAttacks?.length, "the use is refused");
          }
          finally {
            ui.notifications.warn = warn;
          }
          assert.deepEqual(warnings, ["Not enough power points: Energy Ray costs 4, you have 2."]);
          assert.strictEqual(actor.psionics.powerPoints.available, 2);
        });

        it("a cost above the manifester level is refused", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await energyRay(actor);
          const result = await useWithCount(item, 5); // 1 + 5 PP > ML 5
          assert.isTrue(result === undefined, "the use is refused");
          assert.strictEqual(actor.psionics.powerPoints.available, 20);
        });

        it("a negative PP offset never makes the cost negative", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await energyRay(actor);
          const hookId = Hooks.on(/** @type {any} */ ("pf1.action.init"), (/** @type {any} */ actionUse) => {
            if (actionUse.item === item) setPowerPointOffset(actionUse, -5);
          });
          try {
            await item.use({ actionId: ACTION_ID, skipDialog: true, chatMessage: false });
          }
          finally {
            Hooks.off(/** @type {any} */ ("pf1.action.init"), hookId);
          }
          assert.strictEqual(actor.psionics.powerPoints.available, 20);
        });

        it("counts are clamped to maxUses", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await energyRay(actor, { maxUses: 2 });
          const actionUse = await useWithCount(item, 3);
          assert.strictEqual(actionUse.shared.rollData.augments.damage, 2);
          assert.strictEqual(actor.psionics.powerPoints.available, 17);
        });
      });

      describe("psionic focus", () => {
        it("an augment that requires focus is refused without focus", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await energyRay(actor, { requiresFocus: true });
          await actor.psionics.focus.setCurrent(0);
          const result = await useWithCount(item, 1);
          assert.isTrue(result === undefined, "the use is refused");
          assert.strictEqual(actor.psionics.powerPoints.available, 20);
        });

        it("focus is expended exactly once", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          await createOwnedItem(actor, {
            name: "Extra Focus",
            type: "feat",
            system: { changes: { abc12345: { formula: "1", target: `${MODULE_ID}.focus`, type: "untyped" } } },
          });
          const item = await energyRay(actor, { requiresFocus: true });
          await actor.psionics.focus.restore();
          assert.strictEqual(actor.psionics.focus.current, 2);
          const actionUse = await useWithCount(item, 1);
          assert.isTrue(actionUse !== undefined, "the use goes ahead");
          assert.strictEqual(actor.psionics.focus.current, 1);
          assert.strictEqual(actor.psionics.powerPoints.available, 18);
        });

        it("a use cancelled after our configure check keeps focus and PP (regression)", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await energyRay(actor, { requiresFocus: true });
          await actor.psionics.focus.restore();
          // Registered after the module's listener, so it runs after the focus check
          /** @type {any} */
          let vetoed;
          const vetoId = Hooks.on(/** @type {any} */ ("pf1.action.configure"), (/** @type {any} */ actionUse) => {
            if (actionUse.item !== item || !getUseState(actionUse)?.configured) return;
            vetoed = actionUse;
            return false;
          });
          let result;
          try {
            result = await useWithCount(item, 1);
          }
          finally {
            Hooks.off(/** @type {any} */ ("pf1.action.configure"), vetoId);
          }
          assert.isTrue(result === undefined, "the use is cancelled");
          assert.isTrue(vetoed !== undefined, "the veto listener ran");
          await getUseState(vetoed)?.focusExpended; // settle any focus update before reading it
          assert.strictEqual(actor.psionics.focus.current, 1);
          assert.strictEqual(actor.psionics.powerPoints.available, 20);
        });

        it("an unused focus augment leaves focus alone", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await energyRay(actor, { requiresFocus: true });
          await actor.psionics.focus.restore();
          await useWithCount(item, 0);
          assert.strictEqual(actor.psionics.focus.current, 1);
        });
      });

      describe("action dialog", () => {
        it("replaces the checkbox with a counter that survives re-renders and drives the use", async function () {
          this.timeout(30000);
          const actor = await psionActor();
          const item = await energyRay(actor, { maxUses: 4 });
          const usePromise = item.use({ actionId: ACTION_ID, chatMessage: false });
          /** @type {any} */
          const app = await waitFor(() => [...foundry.applications.instances.values()].find(
            (/** @type {any} */ a) => a instanceof pf1.applications.ActionDialog && a.item === item && a.rendered,
          ));
          const counterSelector = `input[type="number"][name="conditionals.${AUGMENT_ID}"]`;
          try {
            let counter = await waitFor(() => app.element.querySelector(counterSelector));
            assert.isNull(app.element.querySelector(`input[type="checkbox"][name="conditionals.${AUGMENT_ID}"]`));
            assert.isFalse(counter.classList.contains("conditional"));
            assert.strictEqual(counter.max, "4");

            setInput(counter, "9"); // clamped to maxUses
            await waitFor(() => app.rollData.augments.damage === 4);
            counter = await waitFor(() => {
              const el = app.element.querySelector(counterSelector);
              return el?.value === "4" ? el : null;
            });
            setInput(counter, "2");
            await waitFor(() => app.rollData.augments.damage === 2);
            assert.isTrue(app.conditionals[AUGMENT_ID].enabled);

            // The +/- buttons step the count
            const stepSelector = (/** @type {string} */ step) => `.psionics-augment[data-augment-tag="damage"] button[data-step="${step}"]`;
            (await waitFor(() => app.element.querySelector(stepSelector("1")))).click();
            await waitFor(() => app.rollData.augments.damage === 3);
            (await waitFor(() => app.element.querySelector(stepSelector("-1")))).click();
            await waitFor(() => app.rollData.augments.damage === 2);

            // Toggling another conditional re-renders the main part
            const other = app.element.querySelector(`input[type="checkbox"][name="conditionals.${OTHER_ID}"]`);
            other.checked = true;
            other.dispatchEvent(new Event("change", { bubbles: true }));
            await waitFor(() => app.conditionals[OTHER_ID].enabled);
            counter = await waitFor(() => app.element.querySelector(counterSelector));
            assert.strictEqual(counter.value, "2");

            const offset = await waitFor(() => app.element.querySelector("input.psionics-pp-offset"));
            setInput(offset, "1");
            await waitFor(() => app.rollData.chargeCostBonus === 1);
            setInput(await waitFor(() => app.element.querySelector("input.psionics-pp-offset")), "1");
            assert.strictEqual(app.rollData.chargeCostBonus, 1); // set, not added

            app.element.querySelector('button[data-action="fullAttack"]').click();
          }
          catch (err) {
            await app.close();
            throw err;
          }
          const actionUse = await usePromise;
          assert.include(actionUse.shared.conditionals, AUGMENT_ID);
          assert.include(actionUse.shared.conditionals, OTHER_ID);
          assert.match(damageFormulas(actionUse), /\(?2\)?d6/);
          // base 1 + augment 2 + offset 1
          assert.strictEqual(actionUse.shared.rollData.chargeCost, 4);
          assert.strictEqual(actor.psionics.powerPoints.available, 16);
        });
      });

      describe("action dialog toggle", () => {
        it("a max-1 augment is a checkbox without +/- buttons", async function () {
          this.timeout(30000);
          const actor = await psionActor();
          const item = await energyRay(actor, { maxUses: 1 });
          const usePromise = item.use({ actionId: ACTION_ID, chatMessage: false });
          /** @type {any} */
          const app = await waitFor(() => [...foundry.applications.instances.values()].find(
            (/** @type {any} */ a) => a instanceof pf1.applications.ActionDialog && a.item === item && a.rendered,
          ));
          try {
            const row = await waitFor(() => app.element.querySelector('.psionics-augment[data-augment-tag="damage"]'));
            assert.isNull(row.querySelector('input[type="number"]'));
            assert.isNull(row.querySelector("button"));
            const box = row.querySelector(`input[type="checkbox"][name="conditionals.${AUGMENT_ID}"]`);
            assert.isOk(box);
            box.checked = true;
            box.dispatchEvent(new Event("change", { bubbles: true }));
            await waitFor(() => app.rollData.augments.damage === 1);
            app.element.querySelector('button[data-action="fullAttack"]').click();
          }
          catch (err) {
            await app.close();
            throw err;
          }
          const actionUse = await usePromise;
          assert.include(actionUse.shared.conditionals, AUGMENT_ID);
          assert.match(damageFormulas(actionUse), /\(?1\)?d6/);
        });
      });

      describe("PF1 spell options for powers", () => {
        /** Open the use dialog of `item`; resolves to [app, usePromise]. */
        const openDialog = async (item, options = {}) => {
          const usePromise = item.use({ actionId: ACTION_ID, chatMessage: false, ...options });
          /** @type {any} */
          const app = await waitFor(() => [...foundry.applications.instances.values()].find(
            (/** @type {any} */ a) => a instanceof pf1.applications.ActionDialog && a.item === item && a.rendered,
          ));
          return [app, usePromise];
        };

        /** A chat message element as PF1's chat actions expect it. */
        const messageElement = (message) => {
          const li = document.createElement("li");
          li.classList.add("chat-message");
          li.dataset.messageId = message.id;
          li.innerHTML = message.content;
          return li;
        };

        /** Record manifester rolls and cancel them at the configure hook (no dialog, no message). */
        const recordRolls = () => {
          const rolled = [];
          const ids = ["cl", "concentration"].map((kind) => [kind, Hooks.on(/** @type {any} */ (`pf1.roll.${kind}.configure`), (_actor, manifester) => {
            rolled.push([kind, manifester]);
            return false;
          })]);
          return { rolled, off: () => { for (const [kind, id] of ids) Hooks.off(/** @type {any} */ (`pf1.roll.${kind}.configure`), id); } };
        };

        it("the use dialog shows the total PP cost, updated with the augment counter", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await energyRay(actor);
          const [app, usePromise] = await openDialog(item);
          const total = () => app.element.querySelector(".psionics-pp-total");
          const counter = () => app.element.querySelector(`input[name="conditionals.${AUGMENT_ID}"]`);
          try {
            await waitFor(() => total()?.textContent === "Total: 1 PP (20 available)");
            assert.isFalse(total().classList.contains("over"));

            setInput(await waitFor(counter), "3");
            await waitFor(() => total()?.textContent === "Total: 4 PP (20 available)");
            assert.isFalse(total().classList.contains("over"));

            // 1 + 5 PP is above manifester level 5: the use would be refused
            setInput(await waitFor(counter), "5");
            await waitFor(() => total()?.textContent === "Total: 6 PP (20 available)");
            assert.isTrue(total().classList.contains("over"));
          }
          finally {
            await app.close();
            await usePromise;
          }
        });

        it("the use dialog shows the CL/SL offsets and the concentration and CL check options", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await energyRay(actor);
          const [app, usePromise] = await openDialog(item);
          try {
            for (const name of ["config.clOffset", "config.slOffset", "config.concentration", "config.clCheck"]) {
              assert.exists(await waitFor(() => app.element.querySelector(`input[name="${name}"]`)), name);
            }
            // In psionic terms
            const text = (selector) => app.element.querySelector(selector)?.textContent.trim();
            assert.strictEqual(text('label[for$="config.clOffset"]'), "Manifester Level Offset");
            assert.strictEqual(text('label[for$="config.slOffset"]'), "Power Level Offset");
            assert.strictEqual(text('input[name="config.clCheck"] + .label'), "Manifester Level Check");
          }
          finally {
            await app.close();
            await usePromise;
          }
        });

        it("CL and SL offsets set in the dialog change the use's CL, SL and save DC", async function () {
          this.timeout(30000);
          const actor = await psionActor();
          const item = await energyRay(actor);
          const baseDC = item.defaultAction.getDC();
          const [app, usePromise] = await openDialog(item);
          try {
            assert.strictEqual(app.rollData.cl, 5);
            setInput(await waitFor(() => app.element.querySelector('input[name="config.clOffset"]')), "2");
            await waitFor(() => app.rollData.cl === 7);
            setInput(await waitFor(() => app.element.querySelector('input[name="config.slOffset"]')), "1");
            await waitFor(() => app.rollData.sl === 2);
            // Re-rendered inputs keep the values; a repeat change sets, never adds
            const clInput = await waitFor(() => app.element.querySelector('input[name="config.clOffset"]'));
            assert.strictEqual(clInput.value, "2");
            setInput(clInput, "2");
            assert.strictEqual(app.rollData.cl, 7);
            app.element.querySelector('button[data-action="fullAttack"]').click();
          }
          catch (err) {
            await app.close();
            throw err;
          }
          const actionUse = await usePromise;
          assert.strictEqual(actionUse.shared.rollData.cl, 7);
          assert.strictEqual(actionUse.shared.rollData.sl, 2);
          assert.strictEqual(actionUse.shared.saveDC, baseDC + 1);
        });

        it("the concentration flag adds the card button, which rolls the manifester's concentration", async function () {
          this.timeout(30000);
          const actor = await psionActor();
          const item = await energyRay(actor);
          const manifester = actor.itemTypes[`${MODULE_ID}.manifester`][0];
          assert.strictEqual(item.system.getProfile(), manifester);

          const { messages, cleanup } = await withMessages(async () => {
            const [app, usePromise] = await openDialog(item, { chatMessage: true });
            try {
              const box = await waitFor(() => app.element.querySelector('input[name="config.concentration"]'));
              box.checked = true;
              box.dispatchEvent(new Event("change", { bubbles: true }));
              await waitFor(() => app.shared.config.concentration === true);
              (await waitFor(() => app.element.querySelector('button[data-action="fullAttack"]'))).click();
            }
            catch (err) {
              await app.close();
              throw err;
            }
            return usePromise;
          });
          const recorder = recordRolls();
          try {
            assert.strictEqual(messages.length, 1);
            const li = messageElement(messages[0]);
            const button = li.querySelector('button[data-action="concentration"]');
            assert.exists(button, "concentration button");
            assert.notExists(li.querySelector('button[data-action="caster-level-check"]'));
            await pf1.chat.Actions.map.concentration(new globalThis.MouseEvent("click"), button);
            assert.deepEqual(recorder.rolled.map(([kind]) => kind), ["concentration"]);
            assert.strictEqual(recorder.rolled[0][1], manifester.system);

            // Chat context menu: PF1's entries are spell-only; the module adds them for power cards
            const entries = [];
            Hooks.call("getChatMessageContextOptions", ui.chat, entries);
            const clEntry = entries.find((e) => e.id === `${MODULE_ID}-roll-caster-level`);
            assert.exists(clEntry);
            assert.isTrue(clEntry.visible(li));
            clEntry.onClick(new globalThis.MouseEvent("click"), li);
            await waitFor(() => recorder.rolled.length === 2);
            assert.strictEqual(recorder.rolled[1]?.[0], "cl");
            assert.strictEqual(recorder.rolled[1][1], manifester.system);
          }
          finally {
            recorder.off();
            await cleanup();
          }
        });

        it("an unlinked power gets no check buttons (no manifester to roll)", async function () {
          this.timeout(20000);
          const actor = await psionActor();
          const item = await energyRay(actor);
          await item.update({ "system.manifester": "" });
          const hookId = Hooks.on(/** @type {any} */ ("pf1.action.init"), (/** @type {any} */ actionUse) => {
            if (actionUse.item === item) Object.assign(actionUse.shared.config, { concentration: true, clCheck: true });
          });
          let result;
          try {
            result = await withMessages(() => item.use({ actionId: ACTION_ID, skipDialog: true, chatMessage: true }));
          }
          finally {
            Hooks.off(/** @type {any} */ ("pf1.action.init"), hookId);
          }
          try {
            assert.strictEqual(result.messages.length, 1);
            const li = messageElement(result.messages[0]);
            assert.notExists(li.querySelector('button[data-action="concentration"]'));
            assert.notExists(li.querySelector('button[data-action="caster-level-check"]'));
          }
          finally {
            await result.cleanup();
          }
        });
      });
    },
    { displayName: "pf1-psionics: augments" },
  );
}
