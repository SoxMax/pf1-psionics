import { MODULE_ID } from "../../scripts/const.mjs";
import { createTestActor, createOwnedItem, cleanupTestDocuments } from "./helpers.mjs";

/** Actor with a level-5 psion (int 16: CL 5, concentration 8) and a level-5 PF1 wizard-style spellbook. */
async function mixedCaster() {
  const actor = await createTestActor();
  await actor.update({ "system.abilities.int.value": 16 });
  await createOwnedItem(actor, { name: "Psion", type: "class", system: { tag: "psion", level: 5 } });
  await createOwnedItem(actor, { name: "Wizard", type: "class", system: { tag: "wizard", level: 5 } });
  await createOwnedItem(actor, {
    name: "Psion Manifesting",
    type: `${MODULE_ID}.manifester`,
    system: { identifier: "psion", class: "psion", ability: "int", progression: "high" },
  });
  await createOwnedItem(actor, {
    name: "Wizard Casting",
    type: "spellcasting",
    system: { identifier: "arcane", class: "wizard", ability: "int" },
  });
  return actor;
}

/** Buff with one change. */
function buff(target, formula, type = "untyped") {
  return {
    name: `Buff ${target}`,
    type: "buff",
    system: { active: true, changes: { abc12345: { formula, target, type } } },
  };
}

export function registerTransparencyTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.transparency`,
    ({ describe, it, after, assert }) => {
      after(async function () {
        this.timeout(60000);
        await cleanupTestDocuments();
      });

      const psion = (actor) => actor.system.psionics.manifesters.psion;
      const arcane = (actor) => actor.system.spells.arcane;

      describe("PF1-native targets reach manifesters", () => {
        it("fixture: both casters exist", async function () {
          this.timeout(15000);
          const actor = await mixedCaster();
          assert.isDefined(psion(actor));
          assert.isDefined(arcane(actor));
        });

        it("a concentration change raises both concentration totals", async function () {
          this.timeout(15000);
          const actor = await mixedCaster();
          const manifester0 = psion(actor).concentration.total;
          const spell0 = arcane(actor).concentration.total;
          await createOwnedItem(actor, buff("concentration", "2"));
          assert.strictEqual(psion(actor).concentration.total, manifester0 + 2);
          assert.strictEqual(arcane(actor).concentration.total, spell0 + 2);
        });

        it("a cl change raises manifester CL and, through it, concentration", async function () {
          this.timeout(15000);
          const actor = await mixedCaster();
          const cl0 = psion(actor).cl.total;
          const conc0 = psion(actor).concentration.total;
          await createOwnedItem(actor, buff("cl", "2"));
          assert.strictEqual(psion(actor).cl.total, cl0 + 2);
          assert.strictEqual(psion(actor).concentration.total, conc0 + 2);
        });

        it("a spellResist change is shown as the actor's SR", async function () {
          this.timeout(15000);
          const actor = await mixedCaster();
          await createOwnedItem(actor, buff("spellResist", "5"));
          assert.strictEqual(actor.system.attributes.sr.total, 5);
        });

        it("a multiclass actor gets the bonus on every manifester", async function () {
          this.timeout(20000);
          const actor = await mixedCaster();
          await createOwnedItem(actor, {
            name: "Wilder Manifesting",
            type: `${MODULE_ID}.manifester`,
            system: { identifier: "wilder", class: "psion", ability: "int", progression: "high" },
          });
          const before = { psion: psion(actor).cl.total, wilder: actor.system.psionics.manifesters.wilder.cl.total };
          await createOwnedItem(actor, buff("cl", "3"));
          assert.strictEqual(psion(actor).cl.total, before.psion + 3);
          assert.strictEqual(actor.system.psionics.manifesters.wilder.cl.total, before.wilder + 3);
        });
      });

      describe("module targets", () => {
        it("per-manifester target affects only that manifester", async function () {
          this.timeout(15000);
          const actor = await mixedCaster();
          const spell0 = arcane(actor).cl.total;
          const cl0 = psion(actor).cl.total;
          await createOwnedItem(actor, buff("cl.manifester.psion", "4"));
          assert.strictEqual(psion(actor).cl.total, cl0 + 4);
          assert.strictEqual(arcane(actor).cl.total, spell0);
        });

        it("manifesterLevel also raises spellcasting CL", async function () {
          this.timeout(15000);
          const actor = await mixedCaster();
          const spell0 = arcane(actor).cl.total;
          const cl0 = psion(actor).cl.total;
          await createOwnedItem(actor, buff(`${MODULE_ID}.manifesterLevel`, "1"));
          assert.strictEqual(psion(actor).cl.total, cl0 + 1);
          assert.strictEqual(arcane(actor).cl.total, spell0 + 1);
        });

        it("psionicResistance alias feeds spell resistance", async function () {
          this.timeout(15000);
          const actor = await mixedCaster();
          await createOwnedItem(actor, buff(`${MODULE_ID}.psionicResistance`, "7"));
          assert.strictEqual(actor.system.attributes.sr.total, 7);
        });

        it("discipline DC applies to the equivalent school", async function () {
          this.timeout(15000);
          const actor = await mixedCaster();
          await createOwnedItem(actor, buff(`${MODULE_ID}.discipline.telepathy.dc`, "2"));
          assert.strictEqual(actor.system.magic.school.enc.dc, 2);
        });
      });

      describe("buff target configuration", () => {
        const targets = () => pf1.utils.internal.getBuffTargets("buffs", {});

        it("registers static targets in the psionics category", () => {
          for (const key of ["manifesterLevel", "concentration", "psionicDC", "discipline.telepathy.dc", "discipline.psychokinesis.cl"]) {
            assert.strictEqual(pf1.config.buffTargets[`${MODULE_ID}.${key}`]?.category, "psionics", key);
          }
        });

        it("offers no discipline targets for psychoportation (no equivalent school)", () => {
          assert.isUndefined(pf1.config.buffTargets[`${MODULE_ID}.discipline.psychoportation.dc`]);
          assert.isUndefined(pf1.config.buffTargets[`${MODULE_ID}.discipline.psychoportation.cl`]);
        });

        it("offers per-manifester targets for an actor's manifesters", async function () {
          this.timeout(15000);
          const actor = await mixedCaster();
          const options = pf1.utils.internal.getBuffTargets("buffs", { actor });
          assert.isDefined(options["cl.manifester.psion"]);
          assert.isDefined(options["concentration.manifester.psion"]);
          assert.isUndefined(targets()["cl.manifester.psion"]);
        });

        it("offers per-manifester note targets, not change targets, for context notes", async function () {
          this.timeout(15000);
          const actor = await mixedCaster();
          const options = pf1.utils.internal.getBuffTargets("contextNotes", { actor });
          assert.isDefined(options[`${MODULE_ID}.cl.psion`]);
          assert.isDefined(options[`${MODULE_ID}.concentration.psion`]);
          assert.isUndefined(options["cl.manifester.psion"]);
          assert.isUndefined(options["concentration.manifester.psion"]);
          const buffs = pf1.utils.internal.getBuffTargets("buffs", { actor });
          assert.isUndefined(buffs[`${MODULE_ID}.cl.psion`]);
        });

        it("registers the psionic context-note targets", () => {
          assert.isDefined(pf1.config.contextNoteTargets[`${MODULE_ID}.cl`]);
          assert.isDefined(pf1.config.contextNoteTargets[`${MODULE_ID}.concentration`]);
        });
      });

      describe("roll parts with real changes", () => {
        const quiet = { skipDialog: true, chatMessage: false, dice: "10" };

        it("cl roll: base part is the CL, change part follows, totals match", async function () {
          this.timeout(15000);
          const actor = await mixedCaster();
          await createOwnedItem(actor, buff("cl", "2"));
          const result = await psion(actor).rollCasterLevel({ ...quiet });
          assert.strictEqual(result.roll.total, 10 + 7);
          assert.match(result.roll.formula, /5\[/);
          assert.match(result.roll.formula, /2\[/);
          assert.notMatch(result.roll.formula, /- ?\d/);
        });

        it("concentration roll: formula bonus is a positive remainder part", async function () {
          this.timeout(15000);
          const actor = await mixedCaster();
          await createOwnedItem(actor, buff("concentration", "2"));
          await actor.items.getName("Psion Manifesting").update({ "system.concentration.formula": "1" });
          const result = await psion(actor).rollConcentration({ ...quiet });
          // d20 + CL 5 + int 3 + formula 1 + change 2
          assert.strictEqual(result.roll.total, 10 + 5 + 3 + 1 + 2);
          assert.notMatch(result.roll.formula, /- ?\d/);
        });
      });
    },
    { displayName: "PF1 Psionics: transparency" },
  );
}
