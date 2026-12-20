import { MODULE_ID } from "../../scripts/const.mjs";
import { showSkillsNotice } from "../../scripts/skills.mjs";
import { getAugments } from "../../scripts/action/augments.mjs";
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

        it("ships Knowledge (Psionics) and Autohypnosis in the skills pack", async () => {
          const pack = /** @type {any} */ (game.packs.get(`${MODULE_ID}.skills`));
          assert.exists(pack, "skills pack");
          const index = await pack.getIndex({ fields: ["system.identifier", "system.grouping"] });
          const ids = index.map((e) => (e.system.grouping ? `${e.system.grouping}.${e.system.identifier}` : e.system.identifier));
          assert.includeMembers(ids, ["knowledge.psionics", "autohypnosis"]);
        });

        it("offers psionic variants of PF1's core and background skill presets", () => {
          const presets = /** @type {any} */ (pf1.config.skillPresets);
          assert.sameMembers(presets.psionicsCore.packs, ["pf1.skills-core", `${MODULE_ID}.skills`]);
          assert.notOk(presets.psionicsCore.background);
          assert.sameMembers(presets.psionicsBackground.packs, ["pf1.skills-core", "pf1.skills-background", `${MODULE_ID}.skills`]);
          assert.isTrue(presets.psionicsBackground.background);
          assert.isTrue(presets.psionicsBackground.sets);
          assert.strictEqual(presets.psionicsCore.label, "Core Skills + Psionics", "label localized by PF1");
          assert.notProperty(presets, "psionicsConsolidated");
        });

        it("PF1's Skill Presets dialog recognizes the world's psionic preset", async () => {
          // The test world uses Core Skills + Psionics (see test/README.md).
          const config = /** @type {any} */ (game.settings).get("pf1", "skills");
          assert.isTrue(config.packs.has(`${MODULE_ID}.skills`), "test world uses a psionic skill preset");
          const app = new pf1.applications.settings.SkillPresetConfig();
          await app.render({ force: true });
          try {
            /** @type {HTMLInputElement[]} */
            const radios = await waitFor(() => {
              const found = app.element?.querySelectorAll("input[name=preset]");
              return found?.length ? [...found] : null;
            });
            assert.includeMembers(radios.map((r) => r.value), ["core", "psionicsCore", "psionicsBackground"]);
            assert.strictEqual(radios.find((r) => r.checked)?.value, "psionicsCore");
          }
          finally {
            await app.close();
          }
          const skills = await pf1.utils.packs.generateSkillCache();
          assert.exists(skills["knowledge.psionics"]);
          assert.exists(skills.autohypnosis);
        });

        it("the GM notice points at Skill Presets and warns about uninstalling", () => {
          const notice = showSkillsNotice();
          const text = game.i18n.localize("PF1-Psionics.Skills.Notice");
          try {
            assert.include(text, "Core Skills + Psionics");
            assert.include(text, "Skill Preset");
            assert.include(text, "uninstalling");
            assert.strictEqual(notice.message, text);
          }
          finally {
            ui.notifications.remove(notice);
          }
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

        it("rolls every power's damage formulas cleanly with no augments spent", async () => {
          const actor = await createTestActor();
          await actor.createEmbeddedDocuments("Item", [game.items.fromCompendium(await findPsionClass())]);
          await waitFor(() => actor.system.psionics?.manifesters?.psion);
          const pack = /** @type {any} */ (game.packs.get(`${MODULE_ID}.powers`));
          const docs = await pack.getDocuments();
          // Embedded, so actions are prepared and roll data has the manifester's @cl.
          const items = await actor.createEmbeddedDocuments("Item", docs.map((doc) => game.items.fromCompendium(doc)));
          const problems = [];
          let parts = 0;
          for (const item of /** @type {any[]} */ (items)) {
            for (const action of item.actions) {
              const rollData = action.getRollData();
              rollData.augments = Object.fromEntries(getAugments(action).map((augment) => [augment.tag, 0]));
              rollData.augment = { totalCost: 0 };
              for (const part of action.damage?.parts ?? []) {
                parts++;
                const label = `${item.name} / ${action.name}: "${part.formula}"`;
                try {
                  /** @type {any} */
                  const roll = await RollPF.create(part.formula, rollData).evaluate();
                  if (roll.warning) problems.push(`${label} replaced a missing value`);
                  if (!Number.isFinite(roll.total)) problems.push(`${label} total ${roll.total}`);
                }
                catch (err) {
                  problems.push(`${label} ${err.message}`);
                }
                if (!part.types?.size && !part.types?.length) problems.push(`${item.name} / ${action.name}: untyped "${part.formula}"`);
              }
            }
          }
          assert.isAbove(parts, 100);
          assert.isEmpty(problems, `${problems.length} problems:\n${problems.slice(0, 25).join("\n")}`);
        });

        it("rolls Sanguine Displacement's Constitution damage from its effect note, scaled by Amplify", async () => {
          const pack = /** @type {any} */ (game.packs.get(`${MODULE_ID}.powers`));
          const power = await pack.getDocument(pack.index.find((e) => e.name === "Sanguine Displacement")._id);
          const action = power.actions.contents[0];
          assert.isEmpty(action.damage.parts, "no hit point damage part");
          const note = action.notes.effect.find((text) => text.includes("Constitution"));
          const html = await foundry.applications.ux.TextEditor.implementation.enrichHTML(note, {
            rollData: { augments: { amplify: 1 } },
          });
          const div = document.createElement("div");
          div.innerHTML = html;
          const roll = /** @type {HTMLElement} */ (div.querySelector(".inline-roll"));
          assert.exists(roll, html);
          const rolled = JSON.parse(decodeURIComponent(roll.dataset.roll));
          assert.strictEqual(rolled.terms[0].number, 2, "Amplify x1 rolls 2d4");
          assert.strictEqual(rolled.terms[0].faces, 4);
        });

        it("maps power activation to the unchained action economy", async () => {
          const pack = /** @type {any} */ (game.packs.get(`${MODULE_ID}.powers`));
          const entry = pack.index.find((e) => e.name === "Energy Ray");
          const power = await pack.getDocument(entry._id);
          const action = power.actions.contents[0];
          assert.strictEqual(action.activation.type, "standard");
          assert.strictEqual(action.activation.unchained.type, "action");
          assert.strictEqual(action.activation.unchained.cost, 2);
        });

        it("gives class hit dice, BAB and class skills from the class item", async () => {
          const pack = /** @type {any} */ (game.packs.get(`${MODULE_ID}.classes`));
          const find = async (name) => pack.getDocument(pack.index.find((e) => e.type === "class" && e.name === name)._id);
          const expected = {
            Soulknife: { hd: 10, bab: "high", skills: 4, cs: ["acrobatics", "autohypnosis", "knowledge.psionics"] },
            "Psychic Warrior": { hd: 8, bab: "med", skills: 4, cs: ["acrobatics", "climb", "swim", "knowledge.psionics"] },
            Psion: { hd: 6, bab: "low", skills: 2, cs: ["autohypnosis", "spellcraft", "knowledge.arcana", "knowledge.psionics"] },
          };
          for (const [name, want] of Object.entries(expected)) {
            const cls = await find(name);
            assert.strictEqual(cls.system.hd, want.hd, `${name} hd`);
            assert.strictEqual(cls.system.bab, want.bab, `${name} bab`);
            assert.strictEqual(cls.system.skillsPerLevel, want.skills, `${name} skill ranks`);
          }
          const actor = await createTestActor();
          await actor.createEmbeddedDocuments("Item", [game.items.fromCompendium(await find("Soulknife"))]);
          await waitFor(() => actor.itemTypes.class.length);
          assert.strictEqual(actor.system.attributes.bab.total, 1, "level 1 full BAB");
          for (const id of expected.Soulknife.cs) assert.isTrue(actor.getSkillInfo(id).cs, `${id} is a Soulknife class skill`);
          assert.isFalse(actor.getSkillInfo("spellcraft").cs, "spellcraft is not a Soulknife class skill");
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
