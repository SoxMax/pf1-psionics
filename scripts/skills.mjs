import { MODULE_ID } from "./const.mjs";

const SKILLS_PACK = `${MODULE_ID}.skills`;
const NOTICE_SETTING = "skillsNoticeShown";

/**
 * Offer the module's skills pack (Knowledge (Psionics), Autohypnosis) through PF1's skill presets.
 *
 * PF1 v12 builds actor skills from the packs in the world setting `pf1.skills`. The GM picks
 * them in System Settings > Skill Presets (or the campaign setup wizard), both of which list
 * `pf1.config.skillPresets`. So the module adds psionic variants of PF1's core and background
 * presets and leaves the choice to the GM. The Skill Presets "Custom" option also lists this pack
 * on its own, since PF1 offers every Item pack that holds skills.
 *
 * The consolidated preset gets no psionic variant: it folds the Knowledge skills together, and
 * Knowledge (Psionics) has no place there.
 *
 * Disabling the module while a psionic preset is selected breaks PF1 skill loading (PF1 does not
 * skip a missing pack) until the GM picks another preset. The notice and the README say so.
 *
 * Call from `init`, after PF1's init (PF1 localizes preset labels after init).
 */
export function registerSkillsPack() {
  const presets = /** @type {Record<string, any>} */ (pf1.config.skillPresets);
  presets.psionicsCore = {
    label: "PF1-Psionics.Skills.Presets.Core",
    packs: ["pf1.skills-core", SKILLS_PACK],
  };
  presets.psionicsBackground = {
    label: "PF1-Psionics.Skills.Presets.Background",
    packs: ["pf1.skills-core", "pf1.skills-background", SKILLS_PACK],
    background: true,
    sets: true,
  };

  /** @type {any} */ (game.settings).register(MODULE_ID, NOTICE_SETTING, {
    scope: "world",
    config: false,
    type: Boolean,
    default: false,
  });

  Hooks.once("ready", () => {
    noticeOnce().catch((err) => console.error(`${MODULE_ID} | Skills notice failed`, err));
  });
}

/** First ready as GM, when the pack is not in use yet: point the GM at Skill Presets, once per world. */
async function noticeOnce() {
  if (!game.user.isGM) return;
  const settings = /** @type {any} */ (game.settings);
  if (settings.get(MODULE_ID, NOTICE_SETTING)) return;

  const inUse = settings.get("pf1", "skills").packs.has(SKILLS_PACK);
  if (!inUse) showSkillsNotice();
  await settings.set(MODULE_ID, NOTICE_SETTING, true);
}

/**
 * Tell the GM how to turn on the psionic skills, and how to turn them off before uninstalling.
 * @returns {any} the notification
 */
export function showSkillsNotice() {
  console.log(`${MODULE_ID} | Psionic skills not in PF1's skill packs; showing the Skill Presets notice`);
  return ui.notifications.info("PF1-Psionics.Skills.Notice", { localize: true, permanent: true });
}
