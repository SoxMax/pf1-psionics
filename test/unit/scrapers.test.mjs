/**
 * Scraper document builders against saved metzo.miraheze.org pages (test/fixtures/scrapers).
 * No network: the builders take HTML. Output must already be PF1 v12 shaped, the same shape
 * `convertPower` / `convertNativeItem` produce.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parsePowerData } from "../../tools/scrapers/powers-scraper.mjs";
import { parseFeatData } from "../../tools/scrapers/feats-scraper.mjs";
import { parseRaceData } from "../../tools/scrapers/races-scraper.mjs";
import { buildClassFromHtml, parseClassStats, extractClassSkills, mapSkillsToCodes } from "../../tools/scrapers/classes-scraper.mjs";
import { getSkillId } from "../../tools/convert/skill-ids.mjs";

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
  expect(doc._stats?.coreVersion ?? "14.371").toBe("14.371");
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
});

describe("feats scraper", () => {
  const feat = parseFeatData(html("feat-absolute-focus.html"), "https://example.test/Absolute_Focus");
  it("emits a v12 feat", () => {
    expect(feat.name).toBe("Absolute Focus");
    expect(feat.type).toBe("feat");
    expectV12Item(feat);
    expect(feat.system.featType).toBeUndefined();
  });
});

describe("races scraper", () => {
  const race = parseRaceData(html("race-xeph.html"), "https://example.test/Xeph");
  it("emits a v12 race and trait items", () => {
    expect(race.type).toBe("race");
    expectV12Item(race);
    expect(race.system.changes === undefined || isRecord(race.system.changes)).toBe(true);
    expect(race._parsedTraits.length).toBeGreaterThan(0);
    for (const trait of race._parsedTraits) expectV12Item(trait);
  });
  it("race changes are keyed records with 8-char ids", () => {
    for (const [key, change] of Object.entries(race.system.changes)) {
      expect(key).toBe(change._id);
      expect(key).toHaveLength(8);
    }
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
    const codes = Object.keys(mapSkillsToCodes(names));
    expect(codes.map((code) => getSkillId(code))).toEqual(["acrobatics", "autohypnosis", "knowledge.psionics", "swim"]);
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
    const ids = Object.keys(mapSkillsToCodes(names)).map((code) => getSkillId(code));
    expect(ids).toContain("knowledge.arcana");
    expect(ids).toContain("knowledge.psionics");
    expect(ids.filter((id) => id.startsWith("knowledge."))).toHaveLength(11);
    expect(ids).not.toContain("disguise");

    const cryptic = "<p>The cryptic's class skills are Disable Device (Dex), Knowledge (all) (Int), and Use Magic Device(Cha).</p>";
    const crypticNames = extractClassSkills(cryptic);
    expect(crypticNames).toEqual(["Disable Device", "Knowledge (all)", "Use Magic Device"]);
    expect(Object.keys(mapSkillsToCodes(crypticNames))).toHaveLength(13);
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
