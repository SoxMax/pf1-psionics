import { MODULE_ID } from "./const.mjs";
import { registerConfig } from "./config.mjs";
import { definePowerModel, registerPowerDC, preloadPowerTemplates, onActionMessageConfigure, onChatMessageContextOptions } from "./models/power-model.mjs";
import { defineManifesterModel } from "./models/manifester-model.mjs";
import { registerManifesterSheet } from "./sheets/manifester-sheet.mjs";
import { registerPowerSheet } from "./sheets/power-sheet.mjs";
import { registerOtherClassNames } from "./class-names.mjs";
import { registerClassSheetHooks, preloadClassSheetTemplates } from "./sheets/class-manifesting.mjs";
import { registerActorPsionicsTab } from "./sheets/actor-psionics-tab.mjs";
import { registerActorPsionics } from "./actor/psionics-actor.mjs";
import { registerActionUseHooks } from "./action/action-use.mjs";
import { registerActionDialogHooks, preloadActionDialogTemplates } from "./action/action-dialog.mjs";
import { registerActionSheetHooks, preloadActionSheetTemplates } from "./action/action-sheet.mjs";
import { registerPsionicBrowser } from "./browser/psionic-browser.mjs";
import { registerEnrichers } from "./enrichers.mjs";
import { registerSkillsPack } from "./skills.mjs";

// Registered at top level: PF1 fires `pf1.register.scriptCalls` during its own
// init (before this module's init hook), but all scripts are loaded by then.
// Hook id uses the registry class name (`this.name`), i.e. "ScriptCalls".
Hooks.on(/** @type {any} */ ("pf1.register.ScriptCalls"), (/** @type {any} */ registry) => {
  for (const category of ["use", "postUse"]) {
    registry.get(category)?.itemTypes.add(`${MODULE_ID}.power`);
  }
});

Hooks.once("init", () => {
  console.log(`${MODULE_ID} | 1.0 loaded`);

  registerConfig();
  registerActorPsionics();

  const PowerModel = definePowerModel();
  registerPowerDC();
  Hooks.on(/** @type {any} */ ("pf1.action.message.configure"), onActionMessageConfigure);
  Hooks.on(/** @type {any} */ ("getChatMessageContextOptions"), onChatMessageContextOptions);
  registerActionUseHooks();
  registerActionDialogHooks();
  registerActionSheetHooks();
  registerClassSheetHooks();
  registerEnrichers();
  // PF1's synchronous `renderCachedTemplate` (power header, augment counter) reads these from
  // Handlebars' cache; they load in the background during init, long before any use or chat card.
  Promise.all([preloadPowerTemplates(), preloadActionDialogTemplates(), preloadActionSheetTemplates(), preloadClassSheetTemplates()])
    .catch((err) => console.error(`${MODULE_ID} | Failed to preload templates`, err));
  /** @type {any} */ (CONFIG.Item.dataModels)[`${MODULE_ID}.power`] = PowerModel;

  const ManifesterModel = defineManifesterModel();
  /** @type {any} */ (CONFIG.Item.dataModels)[`${MODULE_ID}.manifester`] = ManifesterModel;

  registerManifesterSheet();
  registerPowerSheet();
  registerActorPsionicsTab();
  registerPsionicBrowser();
  registerSkillsPack();

  Hooks.once("ready", () => {
    registerOtherClassNames().catch((err) => console.error(`${MODULE_ID} | Class names failed`, err));
  });

  // Quench test registration (only when Quench is installed and active)
  if (game.modules.get("quench")?.active) {
    import("../test/quench/index.mjs").catch((err) => {
      console.warn(`${MODULE_ID} | Quench tests not loaded:`, err);
    });
  }
});
