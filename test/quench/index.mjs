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

// fvtt-types does not know the quenchReady hook name.
Hooks.on(/** @type {any} */ ("quenchReady"), (/** @type {any} */ quench) => {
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
