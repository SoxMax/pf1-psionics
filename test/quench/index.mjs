import { MODULE_ID } from "../../scripts/const.mjs";
import { registerSmokeTests } from "./smoke.test.mjs";
import { registerPowerModelTests } from "./power-model.test.mjs";
import { registerManifesterModelTests } from "./manifester-model.test.mjs";
import { registerActorPsionicsTests } from "./actor-psionics.test.mjs";
import { registerManifesterRollsTests } from "./manifester-rolls.test.mjs";
import { registerTransparencyTests } from "./transparency.test.mjs";
import { registerManifesterSheetTests } from "./manifester-sheet.test.mjs";
import { registerPowerBehaviourTests } from "./power-behaviour.test.mjs";
import { registerPowerSheetTests } from "./power-sheet.test.mjs";
import { registerAugmentTests } from "./augments.test.mjs";
import { registerAugmentSheetTests } from "./augment-sheet.test.mjs";
import { registerAugmentBuffTests } from "./augment-buffs.test.mjs";
import { registerActorTabTests } from "./actor-tab.test.mjs";
import { registerBrowserTests } from "./browser.test.mjs";
import { registerPacksTests } from "./packs.test.mjs";
import { registerMacroTests } from "./macros.test.mjs";

/**
 * Mocha's default 2 s test timeout is too short in this world: creating a PF1 actor takes about
 * 1 s, and the first one in a session about 10 s (PF1 loads the skill packs). Each batch gets a
 * `beforeEach` giving its tests 15 s; a test that calls `this.timeout()` itself still overrides it.
 * @param {any} quench
 * @returns {any} quench, with `registerBatch` wrapped
 */
function withTestTimeout(quench) {
  return {
    registerBatch(key, fn, options) {
      const wrapped = (/** @type {any} */ context) => {
        context.beforeEach(function () {
          this.currentTest?.timeout(15000);
        });
        return fn(context);
      };
      return quench.registerBatch(key, wrapped, options);
    },
  };
}

// fvtt-types does not know the quenchReady hook name.
Hooks.on(/** @type {any} */ ("quenchReady"), (/** @type {any} */ quenchApi) => {
  const quench = withTestTimeout(quenchApi);
  registerSmokeTests(quench);
  registerPowerModelTests(quench);
  registerManifesterModelTests(quench);
  registerActorPsionicsTests(quench);
  registerManifesterRollsTests(quench);
  registerTransparencyTests(quench);
  registerManifesterSheetTests(quench);
  registerPowerBehaviourTests(quench);
  registerPowerSheetTests(quench);
  registerAugmentTests(quench);
  registerAugmentSheetTests(quench);
  registerAugmentBuffTests(quench);
  registerActorTabTests(quench);
  registerBrowserTests(quench);
  registerPacksTests(quench);
  registerMacroTests(quench);
  console.log(`${MODULE_ID} | Quench batches registered`);
});
