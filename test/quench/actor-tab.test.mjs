import { MODULE_ID } from "../../scripts/const.mjs";
import { createTestActor, createOwnedItem, cleanupTestDocuments } from "./helpers.mjs";

const POWER_TYPE = `${MODULE_ID}.power`;
const ACTION_ID = "tabact0000000001";

/** Created world items, deleted after the batch. */
const worldItems = [];

/**
 * Poll until `fn` returns a truthy value.
 * @param {() => any} fn
 * @param {number} [timeout]
 * @returns {Promise<any>}
 */
async function waitFor(fn, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const result = fn();
    if (result) return result;
    await new Promise((resolve) => globalThis.setTimeout(resolve, 50));
  }
  throw new Error(`waitFor timed out: ${fn}`);
}

function manifesterData(identifier, className, ability) {
  return {
    name: `${className} Manifesting`,
    type: `${MODULE_ID}.manifester`,
    system: { identifier, class: identifier, ability, progression: "high" },
  };
}

function changeFeat(target, formula) {
  return {
    name: `Feat ${target}`,
    type: "feat",
    system: { changes: { abc12345: { formula, target, type: "untyped" } } },
  };
}

/**
 * Psion 5 (Int 16) and, with `wilder`, Wilder 3 (Cha 14). Psion has the higher CL.
 * @param {{wilder?: boolean, type?: string}} [options]
 */
async function psionActor({ wilder = false, type = "character" } = {}) {
  const actor = await createTestActor({ type });
  await actor.update({ "system.abilities.int.value": 16, "system.abilities.cha.value": 14 });
  await createOwnedItem(actor, { name: "Psion", type: "class", system: { tag: "psion", level: 5 } });
  await createOwnedItem(actor, manifesterData("psion", "Psion", "int"));
  if (wilder) {
    await createOwnedItem(actor, { name: "Wilder", type: "class", system: { tag: "wilder", level: 3 } });
    await createOwnedItem(actor, manifesterData("wilder", "Wilder", "cha"));
  }
  actor.reset();
  return actor;
}

function powerData(name, system = {}) {
  return {
    name,
    type: POWER_TYPE,
    system: {
      level: 1,
      discipline: "psychokinesis",
      manifester: "psion",
      actions: {
        [ACTION_ID]: { _id: ACTION_ID, name: "Manifest", actionType: "spellsave", save: { type: "ref" } },
      },
      ...system,
    },
  };
}

/**
 * Render the actor's sheet, run `fn`, always close.
 * @param {any} actor
 * @param {(sheet: any, el: HTMLElement) => Promise<void>} fn
 */
async function withSheet(actor, fn) {
  const sheet = actor.sheet;
  await sheet.render({ force: true });
  await waitForInputUnlock(sheet);
  try {
    await fn(sheet, sheet.element);
  }
  finally {
    await sheet.close();
  }
}

/**
 * PF1 makes the form inert for `INPUT_LOCKOUT` ms after the first render and then clears it in
 * a timeout that throws if the sheet was already closed. Wait it out before using or closing.
 * @param {any} sheet
 */
async function waitForInputUnlock(sheet) {
  await waitFor(() => sheet.form && !sheet.form.inert);
}

/** Activate a tab through its nav link, the way a user does. */
async function clickTab(sheet, group, tab) {
  const link = sheet.element.querySelector(`nav[data-group="${group}"] [data-tab="${tab}"]`);
  if (!link) throw new Error(`No ${group} tab ${tab}`);
  link.click();
  await waitFor(() => sheet.tabGroups[group] === tab);
}

const navTabs = (el, group) => [...el.querySelectorAll(`nav[data-group="${group}"] [data-tab]`)].map((a) => a.dataset.tab);

export function registerActorTabTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.actor-tab`,
    ({ describe, it, after, assert }) => {
      after(async function () {
        this.timeout(60000);
        await cleanupTestDocuments();
        while (worldItems.length) await worldItems.pop().delete();
      });

      describe("Psionics tab", function () {
        // First render loads templates over the network; a test renders at most two sheets (~5 s idle)
        this.timeout(20000);

        it("is added after the skills/spells tabs, with one sub-tab per manifester", async () => {
          const actor = await psionActor({ wilder: true });
          const psionPower = await createOwnedItem(actor, powerData("Psion Power"));
          const wilderPower = await createOwnedItem(actor, powerData("Wilder Power", { manifester: "wilder", level: 2 }));
          await withSheet(actor, async (sheet, el) => {
            const primary = navTabs(el, "primary");
            assert.include(primary, "psionics");
            assert.isAbove(primary.indexOf("psionics"), primary.indexOf("skills"));
            assert.isBelow(primary.indexOf("psionics"), primary.indexOf("buffs"));
            assert.exists(el.querySelector('.tab[data-group="primary"][data-tab="psionics"]'));

            assert.sameMembers(navTabs(el, "manifesters"), ["psion", "wilder"]);
            // Initial sub-tab: highest manifester level
            assert.strictEqual(sheet.tabGroups.manifesters, "psion");

            const psionTab = el.querySelector('.tab[data-group="manifesters"][data-tab="psion"]');
            const wilderTab = el.querySelector('.tab[data-group="manifesters"][data-tab="wilder"]');
            assert.exists(psionTab.querySelector(`.item-list[data-level="1"] .item[data-item-id="${psionPower.id}"]`));
            assert.notExists(psionTab.querySelector(`.item[data-item-id="${wilderPower.id}"]`));
            assert.exists(wilderTab.querySelector(`.item-list[data-level="2"] .item[data-item-id="${wilderPower.id}"]`));

            // Psion 5 knows up to 3rd level powers (talents included); a 6th level power shows as invalid
            const levels = (tab) => [...tab.querySelectorAll(".item-list[data-level]")].map((l) => l.dataset.level);
            assert.deepEqual(levels(psionTab), ["0", "1", "2", "3"]);
          });

          const tooHigh = await createOwnedItem(actor, powerData("Too High", { level: 6 }));
          await withSheet(actor, async (_sheet, el) => {
            const list = el.querySelector('.tab[data-group="manifesters"][data-tab="psion"] .item-list[data-level="6"]');
            assert.isTrue(list.classList.contains("invalid"));
            assert.exists(list.querySelector(`.item[data-item-id="${tooHigh.id}"]`));
          });
        });

        it("renders item and manifester controls in edit mode", async () => {
          const actor = await psionActor();
          const power = await createOwnedItem(actor, powerData("Editable Power"));
          const sheet = actor.sheet;
          await sheet.render({ force: true, editMode: true });
          await waitForInputUnlock(sheet);
          try {
            assert.isTrue(sheet.isEdit);
            const tab = sheet.element.querySelector('.tab[data-group="manifesters"][data-tab="psion"]');
            const row = tab.querySelector(`.item[data-item-id="${power.id}"]`);
            for (const action of ["editItem", "dupeItem", "deleteItem"]) {
              assert.exists(row.querySelector(`[data-action="${action}"]`), action);
            }
            assert.notExists(row.querySelector('[data-action="useItem"]'));
            const manifester = actor.itemTypes[`${MODULE_ID}.manifester`][0];
            assert.exists(tab.querySelector(`header [data-action="editItem"][data-item-id="${manifester.id}"]`));
          }
          finally {
            await sheet.close();
          }
        });

        it("is added to NPC sheets too", async () => {
          const actor = await psionActor({ type: "npc" });
          await withSheet(actor, async (_sheet, el) => {
            assert.include(navTabs(el, "primary"), "psionics");
            assert.sameMembers(navTabs(el, "manifesters"), ["psion"]);
          });
        });

        it("is absent for a character without manifester, power points or focus", async () => {
          const actor = await createTestActor();
          await createOwnedItem(actor, { name: "Fighter", type: "class", system: { tag: "fighter", level: 3 } });
          await withSheet(actor, async (_sheet, el) => {
            assert.notInclude(navTabs(el, "primary"), "psionics");
            assert.notExists(el.querySelector('[data-application-part="psionics"]'));
          });
        });

        it("is present with the PP header for a character with only a +PP feat", async () => {
          const actor = await createTestActor();
          await createOwnedItem(actor, { name: "Fighter", type: "class", system: { tag: "fighter", level: 3 } });
          await createOwnedItem(actor, changeFeat(`${MODULE_ID}.powerPoints`, "2"));
          actor.reset();
          assert.strictEqual(actor.psionics.powerPoints.maximum, 2);
          await withSheet(actor, async (_sheet, el) => {
            assert.include(navTabs(el, "primary"), "psionics");
            assert.deepEqual(navTabs(el, "manifesters"), []);
            const max = el.querySelector('.psionics-header [data-psionics="powerPoints.maximum"]');
            assert.strictEqual(max?.textContent.trim(), "2");
            assert.exists(el.querySelector(`.psionics-header [name="flags.${MODULE_ID}.focus.current"]`));
          });
        });

        // One sheet per test: this used to be one test rendering two sheets back to back, the
        // slowest in the batch, and it timed out once under heavy load (reported twice: the mocha
        // timeout, then the late rejection). No ordering race was found; each half takes ~2 s.
        const legacyFlags = {
          spellbooks: { primary: { inUse: true, class: "psion", cl: { formula: "" } } },
          manifesters: { primary: { cl: { total: 5 } } },
          powerPoints: { current: 5, temporary: 1, maximum: 30 },
          focus: { current: 1, maximum: 1 },
          activeEnergy: "fire",
          unknownKey: { nested: true },
        };

        it("renders with leftover 0.x flags on a non-psionic actor", async () => {
          const plain = await createTestActor({ flags: { [MODULE_ID]: legacyFlags } });
          await withSheet(plain, async (_sheet, el) => {
            assert.exists(el.querySelector('nav[data-group="primary"]'));
            assert.notInclude(navTabs(el, "primary"), "psionics");
          });
        });

        it("renders with leftover 0.x flags on a psion", async () => {
          const psion = await psionActor();
          await psion.update({ flags: { [MODULE_ID]: legacyFlags } });
          await withSheet(psion, async (_sheet, el) => {
            assert.include(navTabs(el, "primary"), "psionics");
            const select = /** @type {HTMLSelectElement} */ (el.querySelector(`select[name="flags.${MODULE_ID}.activeEnergy"]`));
            assert.strictEqual(select.value, "fire");
          });
        });
      });

      describe("header", function () {
        this.timeout(20000);

        it("shows the PP pool, focus, active energy and SR labelled as spell / power resistance", async () => {
          const actor = await psionActor();
          await createOwnedItem(actor, changeFeat("spellResist", "15"));
          actor.reset();
          await actor.psionics.powerPoints.setCurrent(7);
          await actor.psionics.powerPoints.setTemporary(3);
          await actor.psionics.focus.setCurrent(1);
          await actor.setFlag(MODULE_ID, "activeEnergy", "cold");
          const max = actor.psionics.powerPoints.maximum;
          assert.isAbove(max, 0);

          await withSheet(actor, async (_sheet, el) => {
            const header = el.querySelector(".psionics-header");
            const value = (key) => header.querySelector(`[data-psionics="${key}"]`)?.textContent.trim();
            assert.strictEqual(header.querySelector(`[name="flags.${MODULE_ID}.powerPoints.current"]`).textContent.trim(), "7");
            assert.strictEqual(header.querySelector(`[name="flags.${MODULE_ID}.powerPoints.temporary"]`).textContent.trim(), "3");
            assert.strictEqual(value("powerPoints.maximum"), `${max}`);
            assert.strictEqual(header.querySelector(`[name="flags.${MODULE_ID}.focus.current"]`).textContent.trim(), "1");
            assert.strictEqual(value("focus.maximum"), "1");

            const select = /** @type {HTMLSelectElement} */ (header.querySelector(`select[name="flags.${MODULE_ID}.activeEnergy"]`));
            assert.strictEqual(select.value, "cold");
            const options = Array.from(select.options, (o) => o.value).filter(Boolean);
            assert.sameMembers(options, Object.keys(pf1.config.psionics.activeEnergyTypes));

            assert.strictEqual(value("sr"), "15");
            assert.include(header.textContent, game.i18n.localize("PF1-Psionics.SpellPowerResistance"));
            assert.strictEqual(game.i18n.localize("PF1-Psionics.SpellPowerResistance"), "Spell / Power Resistance");
          });
        });

        it("edits PP current through the PF1 text box and active energy through the select", async () => {
          const actor = await psionActor();
          await actor.psionics.powerPoints.setCurrent(4);
          await withSheet(actor, async (sheet) => {
            await clickTab(sheet, "primary", "psionics");
            const span = sheet.element.querySelector(`span[name="flags.${MODULE_ID}.powerPoints.current"]`);
            span.dispatchEvent(new globalThis.MouseEvent("click", { bubbles: true }));
            const input = await waitFor(() => sheet.element.querySelector(`input[name="flags.${MODULE_ID}.powerPoints.current"]`));
            input.value = "+2";
            input.dispatchEvent(new Event("change", { bubbles: true }));
            await waitFor(() => actor.psionics.powerPoints.current === 6);

            const select = await waitFor(() => sheet.element.querySelector(`select[name="flags.${MODULE_ID}.activeEnergy"]`));
            select.value = "sonic";
            select.dispatchEvent(new Event("change", { bubbles: true }));
            await waitFor(() => actor.getFlag(MODULE_ID, "activeEnergy") === "sonic");
          });
        });

        it("clamps PP below zero and focus above its maximum", async () => {
          const actor = await psionActor();
          await actor.psionics.powerPoints.setCurrent(4);
          assert.strictEqual(actor.psionics.focus.maximum, 1);
          await withSheet(actor, async (sheet) => {
            await clickTab(sheet, "primary", "psionics");
            const typeInto = async (name, text) => {
              const span = await waitFor(() => sheet.element.querySelector(`span[name="${name}"]`));
              span.dispatchEvent(new globalThis.MouseEvent("click", { bubbles: true }));
              const input = await waitFor(() => sheet.element.querySelector(`input[name="${name}"]`));
              input.value = text;
              input.dispatchEvent(new Event("change", { bubbles: true }));
            };
            await typeInto(`flags.${MODULE_ID}.powerPoints.current`, "-50");
            await waitFor(() => actor.getFlag(MODULE_ID, "powerPoints.current") === 0);
            await typeInto(`flags.${MODULE_ID}.focus.current`, "3");
            await waitFor(() => actor.getFlag(MODULE_ID, "focus.current") === 1);
          });

          // Direct updates are clamped too; PP above the maximum is allowed (like HP)
          await actor.update({ [`flags.${MODULE_ID}.powerPoints.temporary`]: -2 });
          assert.strictEqual(actor.getFlag(MODULE_ID, "powerPoints.temporary"), 0);
          const above = actor.psionics.powerPoints.maximum + 5;
          await actor.update({ [`flags.${MODULE_ID}.powerPoints.current`]: above });
          assert.strictEqual(actor.getFlag(MODULE_ID, "powerPoints.current"), above);
        });
      });

      describe("manifester sub-tab", function () {
        this.timeout(20000);

        it("the + on a level header creates a blank power at that level, linked to the sub-tab's manifester", async () => {
          const actor = await psionActor({ wilder: true });
          const sheet = actor.sheet;
          await sheet.render({ force: true, editMode: true });
          await waitForInputUnlock(sheet);
          let created;
          try {
            await clickTab(sheet, "primary", "psionics");
            await clickTab(sheet, "manifesters", "wilder");
            const tab = sheet.element.querySelector('.tab[data-group="manifesters"][data-tab="wilder"]');
            tab.querySelector('[data-action="createPower"][data-level="1"]').click();
            created = await waitFor(() => actor.itemTypes[POWER_TYPE][0]);
            assert.strictEqual(created.system.level, 1);
            assert.strictEqual(created.system.manifester, "wilder");
            assert.match(created.name, /\S/);
            await waitFor(() => created.sheet.rendered);
          }
          finally {
            await created?.sheet.close();
            await sheet.close();
          }
        });

        it("caster level and concentration boxes roll through the manifester", async () => {
          const actor = await psionActor({ wilder: true });
          const wilder = actor.itemTypes[`${MODULE_ID}.manifester`].find((i) => i.system.identifier === "wilder");
          const rolled = [];
          // Cancel at the configure hook: the real roll path runs, no dialog or message is created
          const clHook = Hooks.on(/** @type {any} */ ("pf1.roll.cl.configure"), (_actor, manifester) => {
            rolled.push(["cl", manifester]);
            return false;
          });
          const concHook = Hooks.on(/** @type {any} */ ("pf1.roll.concentration.configure"), (_actor, manifester) => {
            rolled.push(["concentration", manifester]);
            return false;
          });
          try {
            await withSheet(actor, async (sheet) => {
              await clickTab(sheet, "primary", "psionics");
              await clickTab(sheet, "manifesters", "wilder");
              const tab = sheet.element.querySelector('.tab[data-group="manifesters"][data-tab="wilder"]');
              tab.querySelector('[data-action="rollManifesterCasterLevel"]').click();
              await waitFor(() => rolled.length === 1);
              tab.querySelector('[data-action="rollManifesterConcentration"]').click();
              await waitFor(() => rolled.length === 2);
            });
          }
          finally {
            Hooks.off(/** @type {any} */ ("pf1.roll.cl.configure"), clHook);
            Hooks.off(/** @type {any} */ ("pf1.roll.concentration.configure"), concHook);
          }
          assert.strictEqual(rolled[0][0], "cl");
          assert.strictEqual(rolled[0][1], wilder.system);
          assert.strictEqual(rolled[1][0], "concentration");
          assert.strictEqual(rolled[1][1], wilder.system);
        });

        it("the power's use control opens the action dialog", async () => {
          const actor = await psionActor();
          await actor.psionics.powerPoints.setCurrent(10);
          const power = await createOwnedItem(actor, powerData("Usable Power"));
          await withSheet(actor, async (sheet) => {
            await clickTab(sheet, "primary", "psionics");
            const use = sheet.element.querySelector(`.item[data-item-id="${power.id}"] [data-action="useItem"]`);
            assert.exists(use);
            use.click();
            /** @type {any} */
            const dialog = await waitFor(() => [...foundry.applications.instances.values()].find(
              (/** @type {any} */ app) => app instanceof pf1.applications.ActionDialog && app.item === power && app.rendered,
            ));
            await dialog.close();
          });
        });

        it("search hides non-matching powers and level filters hide other levels", async () => {
          const actor = await psionActor();
          const shard = await createOwnedItem(actor, powerData("Crystal Shard"));
          const ray = await createOwnedItem(actor, powerData("Energy Ray", { level: 2 }));
          await withSheet(actor, async (sheet) => {
            await clickTab(sheet, "primary", "psionics");
            const tab = sheet.element.querySelector('.tab[data-group="manifesters"][data-tab="psion"]');
            const search = tab.querySelector('input[type="search"]');
            assert.exists(search);
            search.value = "shard";
            search.dispatchEvent(new Event("input", { bubbles: true }));
            await waitFor(() => tab.querySelector(`.item[data-item-id="${ray.id}"]`).classList.contains("hidden"));
            assert.isFalse(tab.querySelector(`.item[data-item-id="${shard.id}"]`).classList.contains("hidden"));

            search.value = "";
            search.dispatchEvent(new Event("input", { bubbles: true }));
            await waitFor(() => !tab.querySelector(`.item[data-item-id="${ray.id}"]`).classList.contains("hidden"));

            tab.querySelector('.filter-rule[data-filter="level-1"]').click();
            await waitFor(() => {
              const current = sheet.element.querySelector('.tab[data-group="manifesters"][data-tab="psion"]');
              return current.querySelector(`.item[data-item-id="${shard.id}"]`)
                && !current.querySelector(`.item[data-item-id="${ray.id}"]`);
            });
          });
        });

        it("a power dropped on a manifester sub-tab is linked to that manifester", async () => {
          const actor = await psionActor({ wilder: true });
          const source = /** @type {any} */ (await Item.create(/** @type {any} */ (powerData("Dropped Power", { manifester: "" }))));
          worldItems.push(source);

          /** @param {any} sheet */
          const drop = async (sheet) => {
            const dataTransfer = new globalThis.DataTransfer();
            dataTransfer.setData("text/plain", JSON.stringify(source.toDragData()));
            const event = new globalThis.DragEvent("drop", { dataTransfer, bubbles: true });
            return sheet._onDrop(event);
          };

          await withSheet(actor, async (sheet) => {
            await clickTab(sheet, "primary", "psionics");
            await clickTab(sheet, "manifesters", "wilder");
            await drop(sheet);
            const toWilder = await waitFor(() => actor.itemTypes[POWER_TYPE].find((i) => i.name === "Dropped Power"));
            assert.strictEqual(toWilder.system.manifester, "wilder");

            await clickTab(sheet, "manifesters", "psion");
            await drop(sheet);
            const toPsion = await waitFor(() => actor.itemTypes[POWER_TYPE].find((i) => i.name === "Dropped Power" && i !== toWilder));
            assert.strictEqual(toPsion.system.manifester, "psion");
          });
        });
      });

      describe("unlinked powers", function () {
        this.timeout(20000);

        /**
         * Drop a world item on a sheet, as PF1's drop handler sees it.
         * @param {any} sheet
         * @param {any} source
         */
        const drop = (sheet, source) => {
          const dataTransfer = new globalThis.DataTransfer();
          dataTransfer.setData("text/plain", JSON.stringify(source.toDragData()));
          return sheet._onDrop(new globalThis.DragEvent("drop", { dataTransfer, bubbles: true }));
        };
        const unlinkedRow = (el, item) => el.querySelector(`.tab[data-tab="psionics"] .unlinked-powers .item[data-item-id="${item.id}"]`);

        it("a power of a deleted manifester is listed as unlinked, usable and editable", async () => {
          const actor = await psionActor({ wilder: true });
          await actor.psionics.powerPoints.setCurrent(10);
          const power = await createOwnedItem(actor, powerData("Orphan Power", { manifester: "wilder" }));
          const wilder = actor.itemTypes[`${MODULE_ID}.manifester`].find((i) => i.system.identifier === "wilder");
          await wilder.delete();

          await withSheet(actor, async (sheet, el) => {
            assert.sameMembers(navTabs(el, "manifesters"), ["psion"]);
            assert.notExists(el.querySelector(`.tab.manifester .item[data-item-id="${power.id}"]`));
            await clickTab(sheet, "primary", "psionics");
            const row = unlinkedRow(sheet.element, power);
            assert.exists(row, "unlinked row");
            row.querySelector('[data-action="useItem"]').click();
            /** @type {any} */
            const dialog = await waitFor(() => [...foundry.applications.instances.values()].find(
              (/** @type {any} */ app) => app instanceof pf1.applications.ActionDialog && app.item === power && app.rendered,
            ));
            await dialog.close();
          });

          const sheet = actor.sheet;
          await sheet.render({ force: true, editMode: true });
          await waitForInputUnlock(sheet);
          try {
            const row = unlinkedRow(sheet.element, power);
            for (const action of ["editItem", "dupeItem", "deleteItem"]) {
              assert.exists(row.querySelector(`[data-action="${action}"]`), action);
            }
          }
          finally {
            await sheet.close();
          }
        });

        it("a power dropped on an actor without manifesters shows the tab and the power", async () => {
          const actor = await createTestActor();
          await createOwnedItem(actor, { name: "Fighter", type: "class", system: { tag: "fighter", level: 3 } });
          const source = /** @type {any} */ (await Item.create(/** @type {any} */ (powerData("Lone Power", { manifester: "psion" }))));
          worldItems.push(source);
          await withSheet(actor, async (sheet) => {
            assert.notInclude(navTabs(sheet.element, "primary"), "psionics");
            await drop(sheet, source);
            const created = await waitFor(() => actor.itemTypes[POWER_TYPE].find((i) => i.name === "Lone Power"));
            assert.strictEqual(created.system.manifester, "");
            await waitFor(() => navTabs(sheet.element, "primary").includes("psionics"));
            await clickTab(sheet, "primary", "psionics");
            await waitFor(() => unlinkedRow(sheet.element, created));
          });
        });

        it("a drop with a stale remembered sub-tab links to a valid manifester", async () => {
          const actor = await psionActor({ wilder: true });
          const source = /** @type {any} */ (await Item.create(/** @type {any} */ (powerData("Stale Drop", { manifester: "" }))));
          worldItems.push(source);
          await withSheet(actor, async (sheet) => {
            await clickTab(sheet, "primary", "psionics");
            await clickTab(sheet, "manifesters", "wilder");
            await actor.itemTypes[`${MODULE_ID}.manifester`].find((i) => i.system.identifier === "wilder").delete();
            sheet.tabGroups.manifesters = "wilder"; // remembered, but gone
            await drop(sheet, source);
            const created = await waitFor(() => actor.itemTypes[POWER_TYPE].find((i) => i.name === "Stale Drop"));
            assert.strictEqual(created.system.manifester, "psion");
          });
        });
      });

      describe("NPC lite sheet", function () {
        this.timeout(20000);

        it("has no psionics tab and accepts a dropped power", async () => {
          const actor = await psionActor({ type: "npc" });
          const source = /** @type {any} */ (await Item.create(/** @type {any} */ (powerData("Lite Drop", { manifester: "" }))));
          worldItems.push(source);
          const sheet = new pf1.applications.actor.NPCLiteSheetPF({ document: actor });
          await sheet.render({ force: true });
          await waitForInputUnlock(sheet);
          try {
            assert.notInclude(navTabs(sheet.element, "primary"), "psionics");
            assert.notExists(sheet.element.querySelector('[data-application-part="psionics"]'));

            const dataTransfer = new globalThis.DataTransfer();
            dataTransfer.setData("text/plain", JSON.stringify(source.toDragData()));
            await sheet._onDrop(new globalThis.DragEvent("drop", { dataTransfer, bubbles: true }));
            const created = await waitFor(() => actor.itemTypes[POWER_TYPE].find((i) => i.name === "Lite Drop"));
            assert.strictEqual(created.system.manifester, "");
          }
          finally {
            await sheet.close();
          }
        });
      });

      describe("combat tab", function () {
        this.timeout(20000);

        it("lists powers with showInCombat in a powers section", async () => {
          const actor = await psionActor();
          const shown = await createOwnedItem(actor, powerData("Combat Power", { showInCombat: true }));
          const hidden = await createOwnedItem(actor, powerData("Utility Power"));
          await withSheet(actor, async (_sheet, el) => {
            const combat = el.querySelector('.tab[data-group="primary"][data-tab="combat"]');
            const section = combat.querySelector('.item-list[data-list="power"]');
            assert.exists(section);
            assert.exists(section.querySelector(`.item[data-item-id="${shown.id}"]`));
            assert.notExists(combat.querySelector(`.item[data-item-id="${hidden.id}"]`));
          });
        });
      });
    },
    { displayName: "PF1 Psionics: Actor Psionics tab" },
  );
}
