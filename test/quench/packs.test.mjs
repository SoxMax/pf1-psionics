import { MODULE_ID } from "../../scripts/const.mjs";
import { reloadPrompt } from "../../scripts/skills.mjs";
import { createTestActor, cleanupTestDocuments } from "./helpers.mjs";

/**
 * Poll until `fn` returns a truthy value.
 * @param {() => any} fn
 * @param {number} [timeout]
 * @returns {Promise<any>}
 */
async function waitFor(fn, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const result = await fn();
    if (result) return result;
    await new Promise((resolve) => globalThis.setTimeout(resolve, 50));
  }
  throw new Error(`waitFor timed out: ${fn}`);
}

/** Every Item compendium this module ships. */
const itemPacks = () => game.packs.filter((pack) => pack.metadata.packageName === MODULE_ID && pack.documentName === "Item");

const findPsionClass = async () => {
  const pack = /** @type {any} */ (game.packs.get(`${MODULE_ID}.classes`));
  const entry = pack.index.find((e) => e.type === "class" && e.name === "Psion");
  return entry ? pack.getDocument(entry._id) : null;
};

export function registerPacksTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.packs`,
    ({ describe, it, after, assert }) => {
      after(async function () {
        this.timeout(60000);
        await pf1.applications.compendiums.psionicPowers?.close();
        await cleanupTestDocuments();
      });

      describe("Compendium content", function () {
        this.timeout(300000);

        it("loads every document of every Item pack without validation errors or pending migrations", async () => {
          const packs = itemPacks();
          assert.isAtLeast(packs.length, 6);
          const problems = [];
          let count = 0;
          for (const pack of packs) {
            const docs = await pack.getDocuments();
            count += docs.length;
            if (pack.invalidDocumentIds.size) {
              problems.push(`${pack.collection}: invalid ${[...pack.invalidDocumentIds].join(", ")}`);
            }
            for (const doc of docs) {
              const pending = /** @type {any} */ (doc).system?._pending;
              if (!foundry.utils.isEmpty(pending ?? {})) {
                problems.push(`${pack.collection} ${doc.name}: _pending ${Object.keys(pending).join(", ")}`);
              }
            }
          }
          assert.isAbove(count, 1500);
          assert.deepEqual(problems, []);
        });

        it("links the psion class to a manifester via supplements", async () => {
          const psion = await findPsionClass();
          assert.exists(psion, "Psion class in the classes pack");
          assert.strictEqual(psion.system.tag, "psion");
          const supplements = psion.system.links?.supplements ?? [];
          const linked = await Promise.all(supplements.map((link) => fromUuid(link.uuid)));
          const manifester = linked.find((item) => item?.type === `${MODULE_ID}.manifester`);
          assert.exists(manifester, "manifester supplement");
          assert.strictEqual(manifester.system.class, "psion");
          assert.strictEqual(manifester.system.progression, "high");
          assert.strictEqual(manifester.system.ability, "int");
        });

        it("creates the manifester when the psion class is added to a character", async () => {
          const actor = await createTestActor();
          const psion = await findPsionClass();
          await actor.createEmbeddedDocuments("Item", [game.items.fromCompendium(psion)]);
          const manifesters = await waitFor(() => {
            const found = actor.itemTypes[`${MODULE_ID}.manifester`];
            return found?.length ? found : null;
          });
          assert.lengthOf(manifesters, 1);
          assert.strictEqual(manifesters[0].system.class, "psion");
          assert.strictEqual(manifesters[0].system.identifier, "psion");
          assert.exists(actor.system.psionics?.manifesters?.psion, "manifester prepared on the actor");
        });

        it("ships Knowledge (Psionics) and Autohypnosis in the skills pack, registered as a PF1 skill source", async () => {
          const pack = /** @type {any} */ (game.packs.get(`${MODULE_ID}.skills`));
          assert.exists(pack, "skills pack");
          const index = await pack.getIndex({ fields: ["system.identifier", "system.grouping"] });
          const ids = index.map((e) => (e.system.grouping ? `${e.system.grouping}.${e.system.identifier}` : e.system.identifier));
          assert.includeMembers(ids, ["knowledge.psionics", "autohypnosis"]);
          assert.isTrue(/** @type {any} */ (game.settings).get("pf1", "skills").packs.has(`${MODULE_ID}.skills`), "pack in pf1.skills packs");
          const skills = await pf1.utils.packs.generateSkillCache();
          assert.exists(skills["knowledge.psionics"]);
          assert.exists(skills.autohypnosis);
        });

        it("the one-time reload prompt tells the GM to remove the pack from Skill Presets before uninstalling", async () => {
          const prompt = reloadPrompt();
          /** @type {any} */
          const dialog = await waitFor(() => foundry.applications.instances.get(`${MODULE_ID}-skills-reload`)?.rendered
            && foundry.applications.instances.get(`${MODULE_ID}-skills-reload`));
          const text = dialog.element.textContent;
          await dialog.close(); // closing declines: no reload
          assert.isFalse(await prompt);
          assert.include(text, game.i18n.localize("PF1-Psionics.Skills.UninstallNote"));
          assert.include(text, `${MODULE_ID}.skills`);
          assert.include(text, "Skill Presets");
        });

        it("gives new characters Knowledge (Psionics) and Autohypnosis", async () => {
          const actor = await createTestActor();
          const ids = actor.itemTypes.skill.map((skill) => skill.system.fullIdentifier);
          assert.includeMembers(ids, ["knowledge.psionics", "autohypnosis"]);
          const kps = actor.getSkillInfo("knowledge.psionics");
          assert.strictEqual(kps.fullName, "Knowledge (Psionics)");
          assert.strictEqual(kps.ability, "int");
          assert.isTrue(kps.rt);
          const ahp = actor.getSkillInfo("autohypnosis");
          assert.strictEqual(ahp.fullName, "Autohypnosis");
          assert.strictEqual(ahp.ability, "wis");
          assert.isTrue(ahp.rt);
        });

        it("indexes the real powers in the psionic browser and filters level 2 psion powers", async () => {
          const browser = /** @type {any} */ (pf1.applications.compendiums.psionicPowers);
          await browser.render({ force: true, filters: { level: ["2"], class: ["psion"] } });
          await waitFor(() => browser.entries.size > 500, 60000);
          const entries = await waitFor(() => {
            const filtered = browser.getFilteredEntries();
            return filtered.length ? filtered : null;
          });
          for (const entry of entries) assert.strictEqual(entry.system.learnedAt.class.psion, 2, entry.name);
          await browser.close();
        });

        it("enriches the converted @Condition links into PF1 condition links", async () => {
          const pack = /** @type {any} */ (game.packs.get(`${MODULE_ID}.powers`));
          const entry = pack.index.find((e) => e.name === "Blinding Flash");
          const power = await pack.getDocument(entry._id);
          const texts = JSON.stringify(power.system.toObject()).match(/@Condition\[[^\]]*\]/g) ?? [];
          assert.lengthOf(texts, 2);
          const conditions = [];
          for (const text of texts) {
            const html = await foundry.applications.ux.TextEditor.implementation.enrichHTML(text, {
              rollData: { augments: { duration: 1, blind: 1 } },
            });
            const div = document.createElement("div");
            div.innerHTML = html;
            const link = /** @type {HTMLElement} */ (div.querySelector("a[data-condition]"));
            assert.exists(link, text);
            assert.isFalse(link.classList.contains("broken"), text);
            conditions.push(link.dataset.condition);
          }
          assert.sameMembers(conditions, ["blind", "dazzled"]);
        });
      });
    },
    { displayName: "PF1 Psionics: Packs" },
  );
}
