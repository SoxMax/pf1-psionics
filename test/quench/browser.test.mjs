import { MODULE_ID } from "../../scripts/const.mjs";
import { createTestActor, createOwnedItem, cleanupTestDocuments } from "./helpers.mjs";

const BROWSER_ID = "psionicPowers";

/**
 * Poll until `fn` returns a truthy value.
 * @param {() => any} fn
 * @param {number} [timeout]
 * @returns {Promise<any>}
 */
async function waitFor(fn, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const result = fn();
    if (result) return result;
    await new Promise((resolve) => globalThis.setTimeout(resolve, 50));
  }
  throw new Error(`waitFor timed out: ${fn}`);
}

const PACK_NAME = "psionic-browser-test";

/** Power fixtures: the packaged powers pack may be empty or in flux, so the tests bring their own. */
/** @type {any[]} */
const POWERS = [
  { name: "QB Mind Spike", level: 2, discipline: "telepathy", descriptors: ["mind-affecting"], learnedAt: { psion: 2, wilder: 3 } },
  { name: "QB Force Screen", level: 1, discipline: "psychokinesis", descriptors: ["force"], learnedAt: { psion: 3, wilder: 1 } },
  { name: "QB Body Adjustment", level: 2, discipline: "psychometabolism", descriptors: [], learnedAt: { wilder: 2 } },
  { name: "QB Verve", level: 1, discipline: "telepathy", descriptors: [], learnedAt: { psion: 1 } },
];

/** World compendium holding {@link POWERS}, added to the browser's pack list. */
async function createTestPack() {
  const pack = /** @type {any} */ (await /** @type {any} */ (foundry.documents.collections.CompendiumCollection).createCompendium({
    label: "Psionic Browser Test",
    name: PACK_NAME,
    type: "Item",
    system: game.system.id,
  }));
  const data = POWERS.map(({ name, learnedAt, ...system }) => ({
    name,
    type: `${MODULE_ID}.power`,
    system: { ...system, learnedAt: { class: learnedAt } },
  }));
  await /** @type {any} */ (Item).createDocuments(data, { pack: pack.collection });
  return pack;
}

const testNames = (browser) => browser.getFilteredEntries().filter((e) => e.name.startsWith("QB ")).map((e) => e.name);

const activeKeys = (browser, filterId) => browser.filters.get(filterId).choices.filter((c) => c.active).map((c) => c.key);

/** Wait until the browser has indexed its packs and applied render-time filters. */
function filtersApplied(browser, filterIds) {
  return waitFor(() => browser.entries.size > 0 && filterIds.every((id) => activeKeys(browser, id).length > 0));
}

export function registerBrowserTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.browser`,
    ({ describe, it, before, after, assert }) => {
      const browser = () => pf1.applications.compendiums[BROWSER_ID];

      before(async function () {
        this.timeout(60000);
        await createTestPack();
        browser()._initPacks();
      });

      after(async function () {
        this.timeout(60000);
        await browser()?.close();
        await game.packs.get(`world.${PACK_NAME}`)?.deleteCompendium();
        browser()._initPacks();
        await cleanupTestDocuments();
      });

      describe("Psionic power browser", function () {
        this.timeout(60000);

        it("is registered at init and instantiated by PF1", () => {
          const cls = pf1.applications.compendiumBrowser.CompendiumBrowser.BROWSERS[BROWSER_ID];
          assert.exists(cls);
          assert.instanceOf(browser(), cls);
          assert.isString(cls.icon);
          assert.strictEqual(cls.typeName, "PF1-Psionics.Powers.Plural");
        });

        it("has the level/discipline/subdiscipline/descriptor/class filters", () => {
          const { filters } = browser();
          assert.sameMembers(
            filters.map((f) => f.id).filter((id) => ["level", "discipline", "subdiscipline", "descriptor", "class"].includes(id)),
            ["level", "discipline", "subdiscipline", "descriptor", "class"],
          );
          const OR = pf1.applications.compendiumBrowser.filters.CheckboxFilter.BOOLEAN_OPERATOR.OR;
          for (const id of ["subdiscipline", "descriptor", "class"]) {
            assert.strictEqual(filters.get(id).booleanOperator, OR, id);
          }
        });

        it("adds a button to the compendium sidebar", async () => {
          await ui.compendium.render({ force: true });
          const button = await waitFor(() => ui.compendium.element?.querySelector(`section.pf1.compendium-buttons button.${BROWSER_ID}`));
          assert.exists(button);
        });

        it("shows only level 2 psion powers for level=2 and class=psion", async () => {
          await browser().render({ force: true, filters: { level: ["2"], class: ["psion"] } });
          await filtersApplied(browser(), ["level", "class"]);

          assert.deepEqual(activeKeys(browser(), "level"), [2]);
          assert.deepEqual(activeKeys(browser(), "class"), ["psion"]);
          // Class tags show as names, including tags no indexed class pack has (archetypes, disciplines)
          const classChoices = browser().filters.get("class").choices;
          assert.strictEqual(classChoices.get("psion").label, "Psion");
          assert.strictEqual(classChoices.get("psychicWarrior").label, "Psychic Warrior");
          assert.strictEqual(classChoices.get("giftedBlade").label, "Gifted Blade");

          // Psion learns Mind Spike at 2, Force Screen at 3 (its own level is 1), Verve at 1
          assert.deepEqual(testNames(browser()), ["QB Mind Spike"]);
          for (const entry of browser().getFilteredEntries()) {
            assert.strictEqual(entry.type, `${MODULE_ID}.power`, entry.name);
            assert.strictEqual(entry.system.learnedAt.class.psion, 2, entry.name);
          }
          await browser().close();
        });

        it("filters by discipline", async () => {
          await browser().render({ force: true, filters: { discipline: ["telepathy"] } });
          await filtersApplied(browser(), ["discipline"]);
          assert.sameMembers(testNames(browser()), ["QB Mind Spike", "QB Verve"]);
          for (const entry of browser().getFilteredEntries()) assert.strictEqual(entry.system.discipline, "telepathy", entry.name);
          await browser().close();
        });

        it("filters by level alone on the power's own level", async () => {
          await browser().render({ force: true, filters: { level: ["2"] } });
          await filtersApplied(browser(), ["level"]);
          assert.sameMembers(testNames(browser()), ["QB Mind Spike", "QB Body Adjustment"]);
          await browser().close();
        });

        it("combines classes with OR", async () => {
          await browser().render({ force: true, filters: { class: ["psion", "wilder"], level: ["1"] } });
          await filtersApplied(browser(), ["class", "level"]);
          assert.sameMembers(testNames(browser()), ["QB Force Screen", "QB Verve"]);
          await browser().close();
        });

        it("opens with level and class filters from the actor sheet Browse button", async () => {
          const actor = await createTestActor();
          await actor.update({ "system.abilities.int.value": 16 });
          await createOwnedItem(actor, { name: "Psion", type: "class", system: { tag: "psion", level: 5 } });
          await createOwnedItem(actor, {
            name: "Psion Manifesting",
            type: `${MODULE_ID}.manifester`,
            system: { identifier: "psion", class: "psion", ability: "int", progression: "high" },
          });
          actor.reset();

          const sheet = actor.sheet;
          await sheet.render({ force: true, editMode: true });
          await waitFor(() => sheet.form && !sheet.form.inert);
          try {
            const link = sheet.element.querySelector(
              '.tab[data-group="manifesters"][data-tab="psion"] .item-list[data-level="2"] [data-action="browse"]',
            );
            assert.exists(link);
            assert.strictEqual(link.dataset.filters, "level=2;class=psion");
            link.click();
            await filtersApplied(browser(), ["level", "class"]);
            assert.deepEqual(activeKeys(browser(), "level"), [2]);
            assert.deepEqual(activeKeys(browser(), "class"), ["psion"]);
          }
          finally {
            await browser().close();
            await sheet.close();
          }
        });
      });
    },
    { displayName: "PF1 Psionics: Browser" },
  );
}
