import { MODULE_ID } from "../../scripts/const.mjs";
import { registerSmokeTests } from "./smoke.test.mjs";
import { registerPowerModelTests } from "./power-model.test.mjs";

// fvtt-types does not know the quenchReady hook name.
Hooks.on(/** @type {any} */ ("quenchReady"), (/** @type {any} */ quench) => {
  registerSmokeTests(quench);
  registerPowerModelTests(quench);
  console.log(`${MODULE_ID} | Quench batches registered`);
});
