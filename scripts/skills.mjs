import { MODULE_ID } from "./const.mjs";

const SKILLS_PACK = `${MODULE_ID}.skills`;
const ADDED_SETTING = "skillsPackAdded";

/**
 * Put the module's skills pack (Knowledge (Psionics), Autohypnosis) into PF1's skill sources.
 *
 * PF1 v12 builds actor skills and its skill cache from the packs in the world setting
 * `pf1.skills` (`packs`), which a GM edits in System Settings > Skill Presets. Modules have no
 * other hook into that list, so on the first ready as GM the pack is added to the setting once.
 * A hidden world setting remembers that, so a GM who later removes the pack keeps it removed.
 *
 * New characters then get both skills. Existing characters get them from PF1's character
 * settings (skills) dialog.
 *
 * PF1 regenerates its skill cache when the setting changes, but its cache function returns the
 * promise of the first build, so the new skills only show up after a reload, and until then
 * `pf1.utils.packs.skills` is left null (PF1 code reading it would throw). So the old cache is put
 * back and the GM is asked to reload, once per world.
 *
 * Caveat: once the pack id is in PF1's `pf1.skills.packs` setting, disabling or
 * uninstalling this module breaks PF1 skill loading (PF1 calls getIndex on an
 * undefined pack) until the GM removes "pf1-psionics.skills" in PF1's Skill Presets.
 * The one-time reload prompt says so (`reloadPrompt`), as does the README.
 *
 * Call from `init`.
 */
export function registerSkillsPack() {
  /** @type {any} */ (game.settings).register(MODULE_ID, ADDED_SETTING, {
    scope: "world",
    config: false,
    type: Boolean,
    default: false,
  });

  Hooks.once("ready", () => {
    addSkillsPack().catch((err) => console.error(`${MODULE_ID} | Failed to add ${SKILLS_PACK} to PF1 skill sources`, err));
  });
}

/** First ready as GM: add the pack to PF1's skill sources once, then ask for a reload. */
async function addSkillsPack() {
  if (!game.user.isGM) return;
  const settings = /** @type {any} */ (game.settings);
  if (settings.get(MODULE_ID, ADDED_SETTING)) return;

  const config = settings.get("pf1", "skills").toObject();
  const missing = !config.packs.includes(SKILLS_PACK);
  if (missing) {
    config.packs.push(SKILLS_PACK);
    await settings.set("pf1", "skills", config);
    console.log(`${MODULE_ID} | Added ${SKILLS_PACK} to PF1 skill sources`);
    // Connected non-GM clients' caches are nulled by the setting onChange and recover on reload.
    pf1.utils.packs.skills ??= await pf1.utils.packs.generateSkillCache();
  }
  await settings.set(MODULE_ID, ADDED_SETTING, true);
  if (missing) await reloadPrompt();
}

/**
 * Foundry's world reload prompt (`SettingsConfig.reloadConfirm({world: true})`) plus the note on
 * removing the pack from Skill Presets before disabling or uninstalling the module.
 * @returns {Promise<boolean>} whether the GM chose to reload
 */
export async function reloadPrompt() {
  const reload = await foundry.applications.api.DialogV2.confirm({
    id: `${MODULE_ID}-skills-reload`,
    modal: true,
    window: { title: "SETTINGS.ReloadPromptTitle" },
    position: { width: 440 },
    content: `<p>${game.i18n.localize("SETTINGS.ReloadPromptBody")}</p>
      <p>${game.i18n.localize("PF1-Psionics.Skills.UninstallNote")}</p>`,
  });
  if (!reload) return false;
  if (game.user.can("SETTINGS_MODIFY")) game.socket.emit("reload");
  foundry.utils.debouncedReload();
  return true;
}
