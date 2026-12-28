/** Tags in a power's `learnedAt.class` that are not classes (disciplines, archetypes): tag -> i18n key. */
const OTHER_TAG_LABELS = {
  conduit: "PF1-Psionics.LearnedAt.conduit",
  egoist: "PF1-Psionics.LearnedAt.egoist",
  empath: "PF1-Psionics.LearnedAt.empath",
  gambler: "PF1-Psionics.LearnedAt.gambler",
  genesis: "PF1-Psionics.LearnedAt.genesis",
  gifted: "PF1-Psionics.LearnedAt.gifted",
  giftedBlade: "PF1-Psionics.LearnedAt.giftedBlade",
  guardian: "PF1-Psionics.LearnedAt.guardian",
  kineticist: "PF1-Psionics.LearnedAt.kineticist",
  mender: "PF1-Psionics.LearnedAt.mender",
  nomad: "PF1-Psionics.LearnedAt.nomad",
  seer: "PF1-Psionics.LearnedAt.seer",
  shaper: "PF1-Psionics.LearnedAt.shaper",
  sightedSeeker: "PF1-Psionics.LearnedAt.sightedSeeker",
  sort: "PF1-Psionics.LearnedAt.sort",
  soulthief: "PF1-Psionics.LearnedAt.soulthief",
  telepath: "PF1-Psionics.LearnedAt.telepath",
  thug: "PF1-Psionics.LearnedAt.thug",
};

/**
 * Add names for the non-class tags above to PF1's class cache (`pf1.utils.packs.classes`,
 * tag -> name). The psionic classes themselves come from our classes pack, which PF1 indexes
 * because a class sorts first in it (see pack-data.test.mjs). Call from the `ready` hook.
 */
export async function registerOtherClassNames() {
  const classes = await pf1.utils.packs.generateClassCache();

  for (const [tag, key] of Object.entries(OTHER_TAG_LABELS)) {
    if (!(tag in classes)) classes[tag] = game.i18n.localize(key);
  }
}
