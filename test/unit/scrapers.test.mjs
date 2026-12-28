/**
 * Scraper document builders against saved metzo.miraheze.org pages (test/fixtures/scrapers).
 * No network: the builders take HTML. Output must be PF1 v12 shaped.
 */
import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parsePowerData, parseRange, parseDuration, unchainedActivation } from "../../tools/scrapers/powers-scraper.mjs";
import { parseFeatData } from "../../tools/scrapers/feats-scraper.mjs";
import { parseRaceData } from "../../tools/scrapers/races-scraper.mjs";
import {
  buildClassFromHtml,
  parseClassStats,
  extractClassSkills,
  mapSkillsToIds,
  extractProficiencies,
  parseManifesting,
  matchFeaturesToLevels,
} from "../../tools/scrapers/classes-scraper.mjs";
import {
  extractManifestingHtml, extractClassTable, linkTables, buildTablesJournal, bonusPowerPointsTable,
  TABLES_JOURNAL_ID, classTablePageId, bonusTablePageId,
} from "../../tools/scrapers/manifesting-docs.mjs";
import { parseSourceInfo, rewriteWikiLinks, extractCategoryLinks, createTag, stableId, decodeHTMLEntities, CORE_VERSION } from "../../tools/scrapers/common.mjs";

const FIXTURES = path.join(import.meta.dirname, "../fixtures/scrapers");
const html = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** Shape checks shared by every item type */
function expectV12Item(doc) {
  const system = doc.system;
  expect(system.classAssociations).toBeUndefined();
  expect(system.links?.classAssociations).toBeUndefined();
  for (const key of ["changes", "contextNotes", "scriptCalls", "actions"]) {
    if (system[key] !== undefined) expect(isRecord(system[key]), `${doc.name} system.${key} is a record`).toBe(true);
  }
  if (system.classSkills !== undefined) {
    expect(Array.isArray(system.classSkills)).toBe(true);
    for (const id of system.classSkills) expect(id).not.toMatch(/^(kps|kar|crf|prf|pro)$/);
  }
  if (system.changeFlags !== undefined) expect(Array.isArray(system.changeFlags)).toBe(true);
  expect(doc._stats?.coreVersion ?? CORE_VERSION).toBe(CORE_VERSION);
}

describe("powers scraper", () => {
  const power = parsePowerData(html("power-Energy_ray.html"), "https://example.test/Energy_ray");

  it("emits a v12 power", () => {
    expect(power.type).toBe("pf1-psionics.power");
    expectV12Item(power);
  });
  it("actions are a record with sort order", () => {
    const actions = Object.values(power.system.actions);
    expect(actions.length).toBeGreaterThan(0);
    expect(actions[0].name).toBe("Use");
    expect(typeof actions[0].sort).toBe("number");
    expect(actions[0].damage.parts[0].formula).toBe("1d6");
    expect(actions[0].activation).toEqual({ cost: 1, type: "standard", unchained: { type: "action", cost: 2 } });
  });
  it("the action id is stable across rescrapes", () => {
    const again = parsePowerData(html("power-Energy_ray.html"), "u");
    expect(Object.keys(again.system.actions)).toEqual(Object.keys(power.system.actions));
  });
  it("uses pr, array subdiscipline and descriptors, no 0.x junk", () => {
    expect(Array.isArray(power.system.subdiscipline)).toBe(true);
    expect(Array.isArray(power.system.descriptors)).toBe(true);
    expect(power.system.sr).toBeUndefined();
    expect(power.system.augments).toBeUndefined();
  });
  it("learnedAt class keys are class tags", () => {
    const keys = Object.keys(power.system.learnedAt?.class ?? {});
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(key).toMatch(/^[a-z][A-Za-z0-9_]*$/);
  });
  it("skips pages that are not powers", () => {
    expect(parsePowerData("<html><body>nothing</body></html>", "u")?.name ?? "").toBe("");
  });
  it("a power without a save or attack is an 'other' action", () => {
    const mindlink = parsePowerData(html("power-Mindlink.html"), "u");
    expect(Object.values(mindlink.system.actions)[0].actionType).toBe("other");
  });
  it("descriptors are PF1 spellDescriptors keys", () => {
    const mindlink = parsePowerData(html("power-Mindlink.html"), "u");
    expect(mindlink.system.descriptors).toEqual(["mindAffecting"]);
  });
});

describe("unchained activation", () => {
  it.each([
    [{ type: "standard", cost: 1 }, { type: "action", cost: 2 }],
    [{ type: "round", cost: 2 }, { type: "action", cost: 6 }],
    [{ type: "full", cost: 1 }, { type: "action", cost: 3 }],
    [{ type: "swift", cost: 1 }, { type: "action", cost: 1 }],
    [{ type: "move", cost: 1 }, { type: "action", cost: 1 }],
    [{ type: "immediate", cost: 1 }, { type: "reaction", cost: 1 }],
    [{ type: "free", cost: 1 }, { type: "free", cost: 1 }],
    [{ type: "minute", cost: 10 }, { type: "minute", cost: 10 }],
    [{ type: "hour", cost: 8 }, { type: "hour", cost: 8 }],
    [{ type: "nonaction", cost: 1 }, { type: "nonaction", cost: 1 }],
  ])("maps %j to %j", (activation, expected) => {
    expect(unchainedActivation(activation)).toEqual(expected);
  });
});

describe("createTag (PF1 v12 pf1.utils.createTag)", () => {
  it("camel-cases words", () => {
    expect(createTag("Wizard of Oz 2")).toBe("wizardOfOz2");
    expect(createTag("Hit Dice")).toBe("hitDice");
    expect(createTag("psychic warrior")).toBe("psychicWarrior");
  });
  it("drops punctuation and leading digits", () => {
    // PF1's doc comment says "dartagnan", but its code returns this: after the apostrophe is
    // removed the string already looks like a tag and is returned unchanged
    expect(createTag("d'Artagnan")).toBe("dArtagnan");
    expect(createTag("Expansion, Karak's")).toBe("expansionKaraks");
    // PF1 trims before stripping leading digits, so the leftover space splits off an empty first word
    expect(createTag("2 Targets")).toBe("Targets");
  });
  it("keeps something that already looks like a tag", () => {
    expect(createTag("damage")).toBe("damage");
    expect(createTag("hitDice")).toBe("hitDice");
  });
});

describe("stableId", () => {
  it("is deterministic and alphanumeric", () => {
    expect(stableId("seed")).toBe(stableId("seed"));
    expect(stableId("seed")).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(stableId("seed", 8)).toHaveLength(8);
    expect(stableId("seed")).not.toBe(stableId("other"));
  });
  it("manifester ids of the existing classes derive from the class id", () => {
    // packs-source/classes: Psion 45rDg9TutKCEyvgP -> manifesters/psion-manifesting.GZYif24PN0AXlZWR
    expect(stableId("45rDg9TutKCEyvgP.manifester")).toBe("GZYif24PN0AXlZWR");
  });
});

describe("category links", () => {
  // Any wiki page carries the site navigation (/wiki/Power, /wiki/Feat, /wiki/Class, ...)
  const members = [
    '<a href="/wiki/Power_Leech" title="Power Leech">Power Leech</a>',
    '<a href="/wiki/Feat_Leech" title="Feat Leech">Feat Leech</a>',
    '<a href="/wiki/Power_Resistance" title="Power Resistance">Power Resistance</a>',
    '<a href="/wiki/Class_Feature_Theft" title="x">Class Feature Theft</a>',
    '<a href="/wiki/Spell_Shard" title="x">Spell Shard</a>',
  ].join("");
  const links = extractCategoryLinks(html("power-Mindlink.html") + members);

  it("keeps member pages whose names start like a site section", () => {
    for (const page of ["Power_Leech", "Feat_Leech", "Power_Resistance", "Class_Feature_Theft", "Spell_Shard"]) {
      expect(links).toContain(page);
    }
  });
  it("skips the site navigation, namespaces and links with a query", () => {
    for (const page of ["Power", "Feat", "Class", "Race", "Spell", "Trait", "Veil", "Monster", "Library_of_Metzofitz"]) {
      expect(links).not.toContain(page);
    }
    for (const link of links) {
      expect(link).not.toMatch(/^(?:Category|Special|File|Talk|Library_of_Metzofitz):/);
      expect(link).not.toContain("?");
    }
  });
});

describe("feats scraper", () => {
  const feat = parseFeatData(html("feat-absolute-focus.html"), "https://example.test/Absolute_Focus");
  it("emits a v12 feat", () => {
    expect(feat.name).toBe("Absolute Focus");
    expect(feat.type).toBe("feat");
    expectV12Item(feat);
    expect(feat.system.featType).toBeUndefined();
  });

  /** Minimal feat page: title, optional infobox type, wiki categories */
  const featPage = (name, { type, categories }) => [
    `<span class="mw-page-title-main">${name}</span>`,
    type ? `<div data-source="type"><h3>Type</h3><div class="pi-data-value pi-font">${type}</div></div>` : "",
    '<div id="mw-normal-catlinks">',
    ...categories.map((category) => `<a href="/wiki/Category:${category.replace(/ /g, "_")}">${category}</a>`),
    "</div>",
  ].join("");

  it("a metapsionic feat is not also tagged psionic", () => {
    const page = featPage("Quicken Power", { type: "Metapsionic", categories: ["Ultimate Psionics feats", "Metapsionic feats"] });
    expect(parseFeatData(page, "u").system.tags).toEqual(["metapsionic"]);
  });
  it("item creation feats get the item creation icon", () => {
    const page = featPage("Craft Cognizance Crystal", { categories: ["Ultimate Psionics feats", "Item creation feats"] });
    const craft = parseFeatData(page, "u");
    expect(craft.system.tags).toEqual(["itemCreation"]);
    expect(craft.img).toBe("icons/containers/chest/chest-oak-steel-brown.webp");
  });
});

describe("races scraper", () => {
  const { race, traits, alternateTraits } = parseRaceData(html("race-xeph.html"), "https://example.test/Xeph");
  it("emits a v12 race and trait items, with no helper keys on the race", () => {
    expect(race.type).toBe("race");
    expectV12Item(race);
    expect(race.system.changes === undefined || isRecord(race.system.changes)).toBe(true);
    expect(traits.length).toBeGreaterThan(0);
    for (const trait of [...traits, ...alternateTraits]) expectV12Item(trait);
    expect(Object.keys(race).filter((key) => key.startsWith("_"))).toEqual([]);
  });
  it("race changes are keyed records with 8-char ids", () => {
    for (const [key, change] of Object.entries(race.system.changes)) {
      expect(key).toBe(change._id);
      expect(key).toHaveLength(8);
    }
  });
  it("ability modifiers come from the infobox stat cells (regression: none were read)", () => {
    const modifiers = Object.values(race.system.changes).map((change) => [change.target, change.formula]);
    expect(modifiers).toEqual([["str", "-2"], ["dex", "2"], ["cha", "2"]]);
  });
  it("race change ids are the same on every scrape (regression: random ids)", () => {
    const again = parseRaceData(html("race-xeph.html"), "https://example.test/Xeph").race;
    expect(Object.keys(again.system.changes)).toEqual(Object.keys(race.system.changes));
  });
});

describe("classes scraper", () => {
  const built = buildClassFromHtml(html("class-psion.html"), "Psion");
  it("emits a v12 class with createTag tag and no classAssociations", () => {
    expect(built.classItem.type).toBe("class");
    expect(built.classItem.system.tag).toBe("psion");
    expect(built.classItem.system.manifesting).toBeUndefined();
    expectV12Item(built.classItem);
    expect(built.abilities.length).toBeGreaterThan(0);
    for (const ability of built.abilities) expectV12Item(ability);
  });
  it("emits a manifester item linked from the class supplements", () => {
    const { classItem, manifester } = built;
    expect(manifester.type).toBe("pf1-psionics.manifester");
    expect(manifester.system.class).toBe("psion");
    const uuid = `Compendium.pf1-psionics.classes.Item.${manifester._id}`;
    expect(classItem.system.links.supplements).toContainEqual({ level: 1, uuid });
    expect(classItem.system.links.supplements[0]).toEqual({ level: 1, uuid });
  });
  it("links class abilities in the classes pack", () => {
    const uuids = built.classItem.system.links.supplements.map((link) => link.uuid);
    expect(uuids.some((uuid) => uuid.includes(built.abilities[0]._id))).toBe(true);
    expect(uuids.every((uuid) => uuid.startsWith("Compendium.pf1-psionics.classes.Item."))).toBe(true);
  });
});

describe("class stats and skills parsing", () => {
  // Snippets copied from metzo.miraheze.org class pages
  const infobox = (hd, ranks, bab, fort, ref, will) => `
    <div class="pi-item pi-data" data-source="hitdie"><h3 class="pi-data-label">Hit Die</h3>
    <div class="pi-data-value pi-font">${hd}</div></div>
    <div class="pi-item pi-data" data-source="skilleachlevel"><h3 class="pi-data-label">Skill Points each Level</h3>
    <div class="pi-data-value pi-font">${ranks}</div></div>
    <table class="pi-horizontal-group"><thead><tr>
    <th data-source="bab">BAB</th><th data-source="savefort">Fort<br />Save</th></tr></thead><tbody><tr>
    <td class="pi-horizontal-group-item" data-source="bab">${bab}</td>
    <td class="pi-horizontal-group-item" data-source="savefort"><span title="Base Good: 1/2 + 2">${fort}</span></td>
    <td class="pi-horizontal-group-item" data-source="saveref"><span title="Base Poor: 1/3">${ref}</span></td>
    <td class="pi-horizontal-group-item" data-source="savewill"><span title="Base Poor: 1/3">${will}</span></td>
    </tr></tbody></table>`;

  const psychicWarrior = `${infobox("d8", "4 + Int modifier", "3/4", "Good", "Poor", "Poor")}
    <p><b>Hit Die: </b>d8.\n</p><dl><dt>Class Skills</dt></dl>
    <p>The psychic warrior's class skills are <a href="/wiki/Acrobatics">Acrobatics</a> (<a href="/wiki/Dexterity">Dex</a>), <a href="/wiki/Autohypnosis">Autohypnosis</a> (<a href="/wiki/Wisdom">Wis</a>), <a href="/wiki/Knowledge">Knowledge</a> (<a href="/wiki/Knowledge_(psionics)">psionics</a>) (<a href="/wiki/Intelligence">Int</a>), and <a href="/wiki/Swim">Swim</a> (<a href="/wiki/Strength">Str</a>).
    </p><p><b>Skill Ranks at each Level: </b>4 + Int modifier.\n</p>`;

  it("reads hit die, BAB, saves and ranks from the page", () => {
    expect(parseClassStats(psychicWarrior)).toEqual({
      hd: "d8",
      bab: "3/4",
      saves: { fort: "Good", ref: "Poor", will: "Poor" },
      skillsPerLevel: "4",
    });
  });

  it("prefers the body text over the infobox (Marksman says d8 and 6 in the infobox, d10 and 4 in the text)", () => {
    const marksman = `${infobox("d8", "6 + Int modifier", "1", "Poor", "Good", "Good")}
      <p>Hit Die: d10\n</p><p>Skill Ranks Per Level: 4 + Int modifier\n</p>`;
    const stats = parseClassStats(marksman);
    expect(stats.hd).toBe("d10");
    expect(stats.skillsPerLevel).toBe("4");
    expect(stats.bab).toBe("1");
  });

  it("falls back to the infobox when the text has no hit die", () => {
    const dread = infobox("d8", "6 + Int modifier", "3/4", "Poor", "Good", "Good");
    const stats = parseClassStats(dread);
    expect(stats.hd).toBe("d8");
    expect(stats.skillsPerLevel).toBe("6");
  });

  it("maps class skills to v12 skill ids", () => {
    const names = extractClassSkills(psychicWarrior);
    expect(names).toEqual(["Acrobatics", "Autohypnosis", "Knowledge (psionics)", "Swim"]);
    expect(mapSkillsToIds(names)).toEqual(["acrobatics", "autohypnosis", "knowledge.psionics", "swim"]);
  });

  it("parses the (and the key ability for each skill) wording and entries without abilities", () => {
    const aegis = "<p>Class Skills: The aegis's class skills (and the key ability for each skill) are Fly (Dex), Knowledge (Engineering) (Int), and Use Magic Device (Cha).</p>";
    expect(extractClassSkills(aegis)).toEqual(["Fly", "Knowledge (Engineering)", "Use Magic Device"]);
    const vitalist = "<p>Class Skills: The vitalist's class skills are Autohypnosis, Bluff, Knowledge (history), and Survival.</p>";
    expect(extractClassSkills(vitalist)).toEqual(["Autohypnosis", "Bluff", "Knowledge (history)", "Survival"]);
  });

  it("expands Knowledge (all) to every knowledge skill and stops at the end of the sentence", () => {
    const psion = "<p>Class Skills: The psion's class skills are Craft (Int), Knowledge (all skills, taken individually)* (Int), and Spellcraft (Int). In addition, a psion gains access to additional class skills based on his discipline:</p>";
    const names = extractClassSkills(psion);
    expect(names).toEqual(["Craft", "Knowledge (all skills, taken individually)", "Spellcraft"]);
    const ids = mapSkillsToIds(names);
    expect(ids).toContain("knowledge.arcana");
    expect(ids).toContain("knowledge.psionics");
    expect(ids.filter((id) => id.startsWith("knowledge."))).toHaveLength(11);
    expect(ids).not.toContain("disguise");

    const cryptic = "<p>The cryptic's class skills are Disable Device (Dex), Knowledge (all) (Int), and Use Magic Device(Cha).</p>";
    const crypticNames = extractClassSkills(cryptic);
    expect(crypticNames).toEqual(["Disable Device", "Knowledge (all)", "Use Magic Device"]);
    expect(mapSkillsToIds(crypticNames)).toHaveLength(13);
  });

  it("gives the built class item the parsed values", () => {
    const { classItem } = buildClassFromHtml(psychicWarrior, "Psychic Warrior");
    const system = classItem.system;
    expect(system.hd).toBe(8);
    expect(system.bab).toBe("med");
    expect(system.skillsPerLevel).toBe(4);
    expect(system.savingThrows.fort.value).toBe("high");
    expect(system.savingThrows.ref.value).toBe("low");
    expect(system.classSkills).toEqual(["acrobatics", "autohypnosis", "knowledge.psionics", "swim"]);
  });
});

describe("power range and duration parsing", () => {
  it("spell ranges need no value; medium is PF1's `medium`", () => {
    expect(parseRange("Close (25 ft. + 5 ft./2 levels)")).toEqual({ units: "close" });
    expect(parseRange("Medium (100 ft. + 10 ft./level)")).toEqual({ units: "medium" });
    expect(parseRange("Personal")).toEqual({ units: "personal" });
  });
  it("feet and miles get a number or @cl formula", () => {
    expect(parseRange("60 feet")).toEqual({ units: "ft", value: "60" });
    expect(parseRange("10 ft./level")).toEqual({ units: "ft", value: "10 * @cl" });
    expect(parseRange("5 ft. + 5 ft./2 levels")).toEqual({ units: "ft", value: "5 + 5 * floor(@cl / 2)" });
    expect(parseRange("1 mile/level")).toEqual({ units: "mi", value: "@cl" });
  });
  it("prose ranges become spec with the text as label", () => {
    expect(parseRange("One plane")).toEqual({ units: "spec", value: "One plane" });
    expect(parseRange("0 ft.; see text")).toEqual({ units: "spec", value: "0 ft.; see text" });
  });
  it("concentration with a timed limit is the timed duration + concentration, not a `conc` unit", () => {
    expect(parseDuration("Concentration, up to 1 min./level (D)")).toEqual({
      units: "minute",
      value: "@cl",
      concentration: true,
      dismiss: true,
    });
    expect(parseDuration("Concentration, up to 10 min./level")).toEqual({
      units: "minute",
      value: "10 * @cl",
      concentration: true,
    });
  });
  it("concentration without a timed limit is spec + concentration", () => {
    expect(parseDuration("Concentration")).toEqual({ units: "spec", value: "concentration", concentration: true });
    expect(parseDuration("Concentration, up to 1 round/level; see text")).toEqual({
      units: "spec",
      value: "concentration, up to 1 round/level; see text",
      concentration: true,
    });
  });
  it("timed durations get a number or @cl formula, spelled-out numbers included", () => {
    expect(parseDuration("1 round/level")).toEqual({ units: "round", value: "@cl" });
    expect(parseDuration("10 min./level")).toEqual({ units: "minute", value: "10 * @cl" });
    expect(parseDuration("One day/level (D)")).toEqual({ units: "day", value: "@cl", dismiss: true });
    expect(parseDuration("1 hour/2 levels")).toEqual({ units: "hour", value: "floor(@cl / 2)" });
    expect(parseDuration("Instantaneous")).toEqual({ units: "inst" });
  });
  it("timed durations with extra prose become spec", () => {
    expect(parseDuration("1 hour/level; see text")).toEqual({ units: "spec", value: "1 hour/level; see text" });
    expect(parseDuration("One day/level (D) or until discharged").units).toBe("spec");
  });
  it("Energy Ray and Mindlink pages give valid units", () => {
    const units = ["Energy_ray", "Mindlink"].map((name) => {
      const power = parsePowerData(html(`power-${name}.html`), "u");
      const action = Object.values(power.system.actions)[0];
      return [action.range?.units, action.duration?.units, power.system.manifestTime.units];
    });
    for (const [range, duration, time] of units) {
      expect(["close", "medium", "long", "personal", "touch", "ft", "mi", "spec", "unlimited"]).toContain(range);
      expect(["inst", "round", "minute", "hour", "day", "perm", "spec"]).toContain(duration);
      expect(time).not.toBe("fullRound");
    }
  });
});

describe("sources", () => {
  it("canonical title, release date from dsp-publications.json, no blanks and no date key", () => {
    expect(parseSourceInfo("Psionics Augmented: Soulknives 2, pg. 4")).toEqual({
      title: "Psionics Augmented: Soulknives II",
      pages: "4",
      publisher: "Dreamscarred Press",
      release: "2016-08-09",
    });
    expect(parseSourceInfo("Psionics Expanded: Advanced Psionics Guide").title).toBe("Psionics Expanded");
    const unknown = parseSourceInfo("Some Other Book");
    expect(unknown).toEqual({ title: "Some Other Book", publisher: "Dreamscarred Press" });
  });
  it("the feat page source has no blank fields", () => {
    const feat = parseFeatData(html("feat-absolute-focus.html"), "u");
    expect(feat.system.abilityType).toBeUndefined();
    for (const source of feat.system.sources) {
      expect(source.date).toBeUndefined();
      for (const value of Object.values(source)) expect(value).not.toBe("");
    }
  });
});

describe("wiki links", () => {
  const index = new Map([["wild talent", "Compendium.pf1-psionics.feats.Item.dtygVowbi3UPpTDb"]]);
  it("known items become @UUID links, others absolute wiki links", () => {
    expect(rewriteWikiLinks('<a href="/wiki/Wild_Talent" title="Wild Talent">Wild Talent</a>', index))
      .toBe("@UUID[Compendium.pf1-psionics.feats.Item.dtygVowbi3UPpTDb]{Wild Talent}");
    expect(rewriteWikiLinks('<a href="/wiki/Psionic_feat" title="x">psionic feat</a>', index))
      .toBe('<a href="https://metzo.miraheze.org/wiki/Psionic_feat">psionic feat</a>');
  });
  it("the private mirror host is rewritten and red links become text", () => {
    expect(rewriteWikiLinks('<a href="http://172.26.135.170:30000/wiki/Psicrystal">psicrystal</a>', index))
      .toBe('<a href="https://metzo.miraheze.org/wiki/Psicrystal">psicrystal</a>');
    expect(rewriteWikiLinks("<a>missing page</a>", index)).toBe("missing page");
  });
  it("scraped descriptions have no relative wiki links", () => {
    const feat = parseFeatData(html("feat-absolute-focus.html"), "u");
    const { race, traits } = parseRaceData(html("race-xeph.html"), "u");
    const texts = [feat, race, ...traits].map((doc) => doc.system.description.value);
    for (const text of texts) expect(text).not.toMatch(/href="\/wiki|\[\[Category:/);
  });
});

describe("class proficiencies and manifesting", () => {
  // "Weapon and Armor Proficiency" paragraphs from the 12 class pages; expected values are the
  // corrected ones in packs-source/classes
  const proficiencies = {
    Aegis: ["Aegii are proficient with all simple and martial weapons. Aegii are proficient with light armor and shields (but not tower shields).", ["simple", "martial"], ["lgt", "shl"]],
    Cryptic: ["Cryptics are proficient with all simple, plus the rapier and shortbow. Cryptics are proficient with light armor but not with shields.", ["simple", "Rapier", "Shortbow"], ["lgt"]],
    Dread: ["Dreads are proficient with all simple and martial weapons, with light armor but not with shields.", ["simple", "martial"], ["lgt"]],
    Highlord: ["A highlord is proficient with all simple and martial weapons, light, medium, and heavy armor, and shields (except tower shields).", ["simple", "martial"], ["lgt", "med", "hvy", "shl"]],
    Marksman: ["A Marksman is proficient with all simple weapons, all light, projectile, and thrown martial weapons, light armor, and with bucklers.", ["simple", "Light, Projectile and Thrown Martial Weapons"], ["lgt", "Buckler"]],
    Psion: ["Psions are proficient with the club, dagger, heavy crossbow, light crossbow, quarterstaff, and shortspear. They are not proficient with any type of armor or shield.", ["Club", "Dagger", "Heavy Crossbow", "Light Crossbow", "Quarterstaff", "Shortspear"], []],
    "Psychic Warrior": ["Psychic warriors are proficient with all simple and martial weapons, with all types of armor (heavy, medium, and light), and with shields (except tower shields).", ["simple", "martial"], ["lgt", "med", "hvy", "shl"]],
    Soulknife: ["A soulknife is proficient with all simple weapons, with her own mind blade (regardless of form), with light and medium armor, and with shields (but not tower shields).", ["simple", "Mind Blade"], ["lgt", "med", "shl"]],
    Tactician: ["Tacticians are proficient with all simple and martial weapons, with all types of light and medium armor, and with shields (except tower shields).", ["simple", "martial"], ["lgt", "med", "shl"]],
    Vitalist: ["Vitalists are proficient with all simple weapons and light armor, but not with shields.", ["simple"], ["lgt"]],
    Voyager: ["A voyager is proficient with all simple weapons and one martial weapon of her choice. She is proficient with light armor and shields (except tower shields).", ["simple", "1 martial weapon"], ["lgt", "shl"]],
    Wilder: ["Wilders are proficient with all simple weapons, with light armor, and with shields (except tower shields).", ["simple"], ["lgt", "shl"]],
  };
  for (const [name, [text, weapons, armor]] of Object.entries(proficiencies)) {
    it(`${name}`, () => {
      expect(extractProficiencies(`<p><b>Weapon and Armor Proficiency:</b> ${text}</p>`)).toEqual({ weapons, armor });
    });
  }

  const classTable = (pointsAt20) => `<div class="mw-heading mw-heading2"><h2 id="Class_Features">Class Features</h2></div>
    <table><tr><th>Level</th><th>Special</th><th>Power Points<br />Per Day</th></tr>
    <tr><td>1st</td><td>Bonus feat</td><td>2</td></tr><tr><td>20th</td><td>Bonus feat</td><td>${pointsAt20}</td></tr></table>`;

  it("reads progression from power points at 20th level and the key ability from the text", () => {
    const psion = `${classTable(343)}<p>To learn or manifest a power, a psion must have an Intelligence score of at least 10 + the power's level.</p>`;
    expect(parseManifesting(psion, ["Talents"])).toEqual({ ability: "int", progression: "high", cantrips: true });
    const aegis = `${classTable(70)}<p>he receives bonus power points per day if he has a high Intelligence score</p>`;
    expect(parseManifesting(aegis, ["Astral Suit"])).toEqual({ ability: "int", progression: "low", cantrips: false });
    const cryptic = `${classTable(128)}<p>a Wisdom score of at least 10 + the power's level. The cryptic gains 2 talents from the cryptic talent list</p>`;
    expect(parseManifesting(cryptic, [])).toEqual({ ability: "wis", progression: "med", cantrips: true });
  });
  it("a class without power points (Soulknife) gets no manifester", () => {
    const soulknife = `<div class="mw-heading mw-heading2"><h2 id="Class_Features">Class Features</h2></div>
      <table><tr><th>Level</th><th>Special</th><th>Maximum Enhancement Bonus</th></tr><tr><td>20th</td><td>x</td><td>+5</td></tr></table>`;
    expect(parseManifesting(soulknife, [])).toBeNull();
    const { manifester } = buildClassFromHtml(soulknife, "Soulknife");
    expect(manifester).toBeNull();
  });
  it("Psion page: int/high manifester, ability types from the feature headings, clean feature HTML", () => {
    const built = buildClassFromHtml(html("class-psion.html"), "Psion");
    expect(built.manifester.system).toMatchObject({ ability: "int", progression: "high", talents: true });
    expect(built.classItem.system.weaponProf).toContain("Club");
    for (const ability of built.abilities) {
      expect(ability.system.tag).not.toContain("-");
      expect(ability.name).not.toMatch(/\((Ex|Su|Sp)\)/);
      expect(ability.system.description.value).not.toMatch(/^<\/p>|<p><\/p>|mw-heading|href="\/wiki/);
    }
    expect(built.classItem.system.description.value).not.toMatch(/^<\/p>|href="\/wiki/);
  });
});

describe("race traits", () => {
  const { race, traits: standardTraits, alternateTraits } = parseRaceData(html("race-xeph.html"), "u");
  const traits = [...standardTraits, ...alternateTraits];
  const categories = ["defense", "featSkills", "magical", "movement", "senses", "offense", "other", "weakness"];

  it("reads the race sources from the infobox", () => {
    expect(race.system.sources.map((source) => source.title)).toEqual(["Psionics Unleashed", "Ultimate Psionics"]);
  });
  it("trait categories are PF1 racialTraitCategories and no helper keys leak", () => {
    for (const trait of traits) {
      if (trait.system.traitCategory !== undefined) expect(categories).toContain(trait.system.traitCategory);
      expect(trait._raceName).toBeUndefined();
      expect(trait.system.description.value).not.toContain("</li>");
    }
  });
  it("alternate traits are kept apart from standard ones, with no marker flag", () => {
    expect(standardTraits.map((trait) => trait.name)).toContain("Burst");
    expect(alternateTraits.map((trait) => trait.name)).toContain("Bladeborn");
    for (const trait of traits) expect(trait.flags["pf1-psionics"].alternate).toBeUndefined();
  });
  it("ability type comes from the heading tag, not from words in the text", () => {
    const byName = Object.fromEntries(traits.map((trait) => [trait.name, trait.system.abilityType]));
    expect(byName.Burst).toBe("su");
    expect(byName["Innate Resistance"]).toBe("na");
  });
});

describe("HTML entities", () => {
  it("decodes each entity once (regression: &amp;lt; became <)", () => {
    expect(decodeHTMLEntities("&amp;lt;b&amp;gt;")).toBe("&lt;b&gt;");
    expect(decodeHTMLEntities("Mind &amp; Body")).toBe("Mind & Body");
  });

  it("decodes numeric entities", () => {
    expect(decodeHTMLEntities("1&#8212;2 &#x2013; 3&#39;s")).toBe("1\u20142 \u2013 3's");
  });

  it("leaves unknown entities alone", () => {
    expect(decodeHTMLEntities("&bogus; &")).toBe("&bogus; &");
  });
});

describe("class table feature levels", () => {
  const page = (special) => `<h2>Class Features</h2><table>
    <tr><th>Level</th><th>Special</th></tr>
    <tr><td>1st</td><td>${special}</td></tr>
  </table>`;
  const features = new Map([
    ["psionic focus", { name: "Psionic Focus" }],
    ["greater psionic focus", { name: "Greater Psionic Focus" }],
    ["mind blade", { name: "Mind Blade" }],
  ]);

  it("matches exact names and a single partial candidate", () => {
    const levels = matchFeaturesToLevels(page("Psionic focus, blade"), features);
    expect(levels.get("Psionic Focus")).toEqual([1]);
    expect(levels.get("Mind Blade")).toEqual([1]);
  });

  it("skips an entry matching several features, with a warning (regression: first match won)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const levels = matchFeaturesToLevels(page("focus"), features);
      expect(levels.size).toBe(0);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("matches several features"));
    } finally {
      warn.mockRestore();
    }
  });

  it("reports an entry matching no feature", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(matchFeaturesToLevels(page("trance"), features).size).toBe(0);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("matches no feature"));
    } finally {
      warn.mockRestore();
    }
  });
});

describe("manifesting docs", () => {
  const section = html("class-psion.html").match(/<h2[^>]*>Class Features<\/h2>([\s\S]*?)(?=<h2|$)/i)[1];

  it("takes the manifesting paragraphs up to the next class feature", () => {
    const text = extractManifestingHtml(section);
    expect(text).toContain("Power Points/Day:");
    expect(text).toContain("Powers Known:");
    expect(text).toContain("Maximum Power Level Known:");
    expect(text).not.toMatch(/<b>Discipline/);
    expect(text).not.toMatch(/<b>Talents/);
  });

  it("links the class table and the bonus table to the tables journal", () => {
    const linked = linkTables("See Table: Psion and Table: Ability Modifiers and Bonus Power Points.", "Psion");
    expect(linked).toContain(`JournalEntry.${TABLES_JOURNAL_ID}.JournalEntryPage.${classTablePageId("Psion")}]{Table: Psion}`);
    expect(linked).toContain(`JournalEntryPage.${bonusTablePageId()}]{Table: Ability Modifiers and Bonus Power Points}`);
    const wikiLinked = linkTables('<a href="/wiki/Table:_X" title="x">Table: Ability Modifiers and Bonus Power Points</a>; Table 2-3: The Psion', "Psion");
    expect(wikiLinked).not.toContain("<a ");
    expect(wikiLinked).toContain("]{Table 2-3: The Psion}");
  });

  it("builds a journal with a page per class table plus the bonus table", () => {
    const tableHtml = extractClassTable(section);
    expect(tableHtml.startsWith("<table>")).toBe(true);
    expect(tableHtml).not.toMatch(/<a\b|class=|style=/);
    const journal = buildTablesJournal([{ className: "Psion", tableHtml }]);
    expect(journal.pages.map((page) => page.name)).toEqual(["Table: Ability Modifiers and Bonus Power Points", "Table: Psion"]);
    expect(journal.pages.every((page) => page._key.startsWith(`!journal.pages!${journal._id}.`))).toBe(true);
  });

  it("the bonus table is floor(level x modifier / 2)", () => {
    const row20 = bonusPowerPointsTable().match(/<tr><td>20<\/td>(.*?)<\/tr>/)[1];
    expect(row20).toBe("<td>10</td><td>20</td><td>30</td><td>40</td><td>50</td><td>60</td><td>70</td><td>80</td><td>90</td><td>100</td>");
  });

  it("gives the manifester the class's sources and the manifesting text", () => {
    const { manifester, classItem } = buildClassFromHtml(html("class-psion.html"), "Psion");
    expect(manifester.system.sources).toEqual(classItem.system.sources);
    expect(manifester.system.description.value).toContain("Power Points/Day:");
  });
});
