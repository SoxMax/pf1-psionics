import { MODULE_ID } from "../../scripts/const.mjs";
import { createTestActor, createOwnedItem, cleanupTestDocuments } from "./helpers.mjs";

const FLAGS = `flags.${MODULE_ID}`;

/** Every macro of the module's macro pack, by name. @returns {Promise<Map<string, any>>} */
async function loadMacros() {
  const pack = /** @type {any} */ (game.packs.get(`${MODULE_ID}.macros`));
  const docs = await pack.getDocuments();
  return new Map(docs.map((/** @type {any} */ macro) => [macro.name, macro]));
}

/**
 * Run a macro against a test actor, without any token or user character.
 * @param {any} macro
 * @param {object} scope Extra script scope (actor, item, shared, state...)
 */
function run(macro, scope) {
  return macro.execute(scope);
}

/** Psion 3 with int 16, 5 power points, focused. */
async function psionActor() {
  const actor = await createTestActor();
  await actor.update({ "system.abilities.int.value": 16 });
  await createOwnedItem(actor, { name: "Psion", type: "class", system: { tag: "psion", level: 3 } });
  await createOwnedItem(actor, {
    name: "Psion Manifesting",
    type: `${MODULE_ID}.manifester`,
    system: { identifier: "psion", class: "psion", ability: "int", progression: "high" },
  });
  await actor.update({ [`${FLAGS}.powerPoints`]: { current: 5, temporary: 0 }, [`${FLAGS}.focus.current`]: 1 });
  return actor;
}

/** Feat carrying dictionary flags, the way a script call item does. */
const flagItem = (/** @type {any} */ actor, /** @type {Record<string, any>} */ dictionary) =>
  createOwnedItem(actor, { name: "Macro Test Feat", type: "feat", system: { flags: { dictionary } } });

/**
 * Poll until a DialogV2 matching `predicate` is open.
 * @param {(app: any) => any} [predicate]
 */
async function waitForDialog(predicate = () => true) {
  const DialogV2 = foundry.applications.api.DialogV2;
  for (let i = 0; i < 200; i++) {
    const app = [...foundry.applications.instances.values()].find((a) => a instanceof DialogV2 && predicate(a));
    if (app) return /** @type {any} */ (app);
    await new Promise((resolve) => globalThis.setTimeout(resolve, 50));
  }
  throw new Error("dialog did not open");
}

async function closeDialogs() {
  const DialogV2 = foundry.applications.api.DialogV2;
  for (const app of [...foundry.applications.instances.values()]) {
    if (app instanceof DialogV2) await app.close();
  }
}

/** Newest chat message containing `text`, if any. */
const findMessage = (/** @type {string} */ text) => game.messages.contents.reverse().find((m) => m.content.includes(text));

export function registerMacroTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.macros`,
    ({ describe, it, before, after, afterEach, assert }) => {
      /** @type {Map<string, any>} */
      let macros;
      /** @type {any[]} */
      const messages = [];
      /** @type {any} */
      let player;

      before(async function () {
        this.timeout(60000);
        macros = await loadMacros();
        player = await User.create(/** @type {any} */ ({ name: "Quench Macro Player", role: CONST.USER_ROLES.PLAYER }));
      });

      afterEach(async () => {
        await closeDialogs();
      });

      after(async function () {
        this.timeout(60000);
        await closeDialogs();
        for (const message of messages) await message.delete();
        await player?.delete();
        await cleanupTestDocuments();
      });

      describe("Macros pack", function () {
        this.timeout(30000);

        it("ships the 1.0 macros and not the 0.x clean-up macro", () => {
          assert.strictEqual(macros.size, 15);
          assert.isFalse(macros.has("Clean Up Psionic Data"));
        });

        it("uses no AppV1 dialogs and no 0.x data paths", () => {
          const banned = [/new Dialog\(/, /system\.skills/, /flags\.pf1-psionics\.(manifesters|spellbooks)/, /psionics\.manifesters\.(primary|secondary|tertiary)/, /hasPsionics/];
          for (const [name, macro] of macros) {
            for (const pattern of banned) assert.notMatch(macro.command, pattern, `${name} matches ${pattern}`);
          }
        });
      });

      describe("Script call macros", function () {
        this.timeout(30000);

        it("Add Temporary Power Points grants temporary PP from the tempPP flag", async () => {
          const actor = await psionActor();
          const item = await flagItem(actor, { tempPP: 4 });
          const shared = {};
          await run(macros.get("Add Temporary Power Points"), { actor, item, shared });
          assert.strictEqual(actor.psionics.powerPoints.temporary, 4);
          assert.notOk(shared.reject);
        });

        it("Add Temp PP from Target HD grants PP equal to the target's HD, and rejects without a target", async () => {
          const actor = await psionActor();
          const item = await flagItem(actor, {});
          const macro = macros.get("Add Temp PP from Target HD");

          const noTarget = {};
          await run(macro, { actor, item, shared: noTarget });
          assert.isTrue(noTarget.reject);
          assert.strictEqual(actor.psionics.powerPoints.temporary, 0);

          const target = await createTestActor();
          await createOwnedItem(target, { name: "Fighter", type: "class", system: { tag: "fighter", level: 4 } });
          // Stand-in for the user's targets: the macro only calls first(); Foundry's canvas also reads
          // size and iterates the targets, so those are present but empty
          const targets = { size: 0, first: () => ({ actor: target }), *[Symbol.iterator]() {} };
          const realTargets = game.user.targets;
          Object.defineProperty(game.user, "targets", { value: targets, configurable: true, writable: true });
          try {
            const shared = {};
            await run(macro, { actor, item, shared });
            assert.notOk(shared.reject);
            assert.strictEqual(actor.psionics.powerPoints.temporary, 4);
          } finally {
            Object.defineProperty(game.user, "targets", { value: realTargets, configurable: true, writable: true });
          }
        });

        it("Spend Power Points spends the ppCost flag and rejects when too expensive", async () => {
          const actor = await psionActor();
          const macro = macros.get("Spend Power Points");

          const cheap = {};
          await run(macro, { actor, item: await flagItem(actor, { ppCost: 3 }), shared: cheap });
          assert.notOk(cheap.reject);
          assert.strictEqual(actor.psionics.powerPoints.current, 2);

          const dear = {};
          await run(macro, { actor, item: await flagItem(actor, { ppCost: 9 }), shared: dear });
          assert.isTrue(dear.reject);
          assert.strictEqual(actor.psionics.powerPoints.current, 2);
        });

        it("Require Power Points checks without spending", async () => {
          const actor = await psionActor();
          const macro = macros.get("Require Power Points");

          const enough = {};
          await run(macro, { actor, item: await flagItem(actor, { ppRequired: 5 }), shared: enough });
          assert.notOk(enough.reject);
          assert.strictEqual(actor.psionics.powerPoints.current, 5);

          const tooMuch = {};
          await run(macro, { actor, item: await flagItem(actor, { ppRequired: 6 }), shared: tooMuch });
          assert.isTrue(tooMuch.reject);
        });

        it("Spend Psionic Focus expends focus and rejects when not focused", async () => {
          const actor = await psionActor();
          const item = await flagItem(actor, {});
          const macro = macros.get("Spend Psionic Focus");

          const first = {};
          await run(macro, { actor, item, shared: first });
          assert.notOk(first.reject);
          assert.isFalse(actor.psionics.focus.isFocused);

          const second = {};
          await run(macro, { actor, item, shared: second });
          assert.isTrue(second.reject);
        });

        it("Require Psionic Focus checks without expending", async () => {
          const actor = await psionActor();
          const item = await flagItem(actor, {});
          const macro = macros.get("Require Psionic Focus");

          const focused = {};
          await run(macro, { actor, item, shared: focused });
          assert.notOk(focused.reject);
          assert.isTrue(actor.psionics.focus.isFocused);

          await actor.psionics.focus.expend();
          const unfocused = {};
          await run(macro, { actor, item, shared: unfocused });
          assert.isTrue(unfocused.reject);
        });

        it("Gain Psionic Focus focuses the actor", async () => {
          const actor = await psionActor();
          await actor.psionics.focus.expend();
          assert.isFalse(actor.psionics.focus.isFocused);
          const shared = {};
          await run(macros.get("Gain Psionic Focus"), { actor, item: await flagItem(actor, {}), shared });
          assert.notOk(shared.reject);
          assert.isTrue(actor.psionics.focus.isFocused);
        });

        it("Size Change Amplification scales the size change with augmentBonus", async () => {
          const actor = await psionActor();
          const buff = await createOwnedItem(actor, {
            name: "Macro Test Expansion",
            type: "buff",
            system: {
              flags: { dictionary: { augmentBonus: 2 } },
              changes: { sizeChg1: { _id: "sizeChg1", formula: "1", target: "size", type: "untyped" } },
            },
          });
          await run(macros.get("Size Change Amplification"), { actor, item: buff });
          assert.strictEqual(buff.system.changes.sizeChg1.formula, "3");
        });

        it("Vigor Temp HP grants 5 + 5 per augment as temporary HP when toggled on", async function () {
          if (game.modules.get("pf1-temp-hp-manager")?.active) this.skip();
          const actor = await psionActor();
          const buff = await createOwnedItem(actor, {
            name: "Macro Test Vigor",
            type: "buff",
            system: { flags: { dictionary: { augmentBonus: 1 } } },
          });
          await run(macros.get("Vigor Temp HP"), { actor, item: buff, state: true });
          assert.strictEqual(actor.system.attributes.hp.temp, 10);
        });
      });

      describe("Standalone macros", function () {
        this.timeout(30000);

        it("Psionic Status Report posts the actor's resources to chat", async () => {
          const actor = await psionActor();
          await run(macros.get("Psionic Status Report"), { actor });
          const message = findMessage("Psionic Status");
          assert.ok(message, "message created");
          messages.push(message);
          assert.include(message.content, actor.name);
          assert.include(message.content, "5 / ");
          assert.include(message.content, "Psion Manifesting");
        });

        it("Psionic API Examples whispers the reference to the user", async () => {
          await run(macros.get("Psionic API Examples"), {});
          const message = findMessage("PF1-Psionics API Reference");
          assert.ok(message, "message created");
          messages.push(message);
          assert.deepEqual(message.whisper, [game.user.id]);
        });

        it("Wild Surge either grants temporary PP or drains PP, and flags the roll", async () => {
          const actor = await psionActor();
          await run(macros.get("Wild Surge (Example)"), { actor });
          const message = game.messages.contents.reverse().find((m) => /** @type {any} */ (m).getFlag(MODULE_ID, "wildSurge"));
          assert.ok(message, "roll message created");
          messages.push(message);
          const pp = actor.psionics.powerPoints;
          const surged = pp.temporary === 2 && pp.current === 5;
          const enervated = pp.temporary === 0 && pp.current < 5;
          assert.isTrue(surged || enervated, `temp ${pp.temporary}, current ${pp.current}`);
        });
      });

      describe("Dialog macros (DialogV2)", function () {
        this.timeout(30000);

        it("Power Point Manager applies the chosen action", async () => {
          const actor = await psionActor();
          const done = run(macros.get("Power Point Manager"), { actor });
          const app = await waitForDialog((a) => a.element.querySelector('[name="action"]'));
          assert.include(app.element.textContent, "5 / ");
          app.element.querySelector('[name="action"]').value = "addTemp";
          app.element.querySelector('[name="amount"]').value = "3";
          app.element.querySelector('[data-action="apply"]').click();
          await done;
          assert.strictEqual(actor.psionics.powerPoints.temporary, 3);
        });

        it("Power Point Manager closes without changes", async () => {
          const actor = await psionActor();
          const done = run(macros.get("Power Point Manager"), { actor });
          const app = await waitForDialog();
          await app.close();
          await done;
          assert.strictEqual(actor.psionics.powerPoints.current, 5);
        });

        it("Toggle Psionic Focus expends focus when confirmed, then gains it back", async () => {
          const actor = await psionActor();
          const macro = macros.get("Toggle Psionic Focus");

          const expend = run(macro, { actor });
          const first = await waitForDialog();
          assert.include(first.element.textContent, "focused");
          first.element.querySelector('[data-action="yes"]').click();
          await expend;
          assert.isFalse(actor.psionics.focus.isFocused);

          const gain = run(macro, { actor });
          const second = await waitForDialog((a) => a.element.textContent.includes("not focused"));
          second.element.querySelector('[data-action="yes"]').click();
          await gain;
          assert.isTrue(actor.psionics.focus.isFocused);
        });

        it("Psionic Party Overview lists player-owned psionic actors", async () => {
          const actor = await psionActor();
          await actor.update({ [`ownership.${player.id}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER });
          const done = run(macros.get("Psionic Party Overview"), {});
          const app = await waitForDialog((a) => a.element.textContent.includes(actor.name));
          assert.include(app.element.textContent, actor.name);
          await app.close();
          await done;
        });
      });
    },
    { displayName: "PF1 Psionics: Macros" },
  );
}
