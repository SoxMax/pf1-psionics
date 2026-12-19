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
import { buildClassFromHtml } from "../../tools/scrapers/classes-scraper.mjs";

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
