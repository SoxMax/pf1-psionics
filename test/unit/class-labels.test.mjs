import { describe, it, expect } from "vitest";
import { humanizeTag } from "../../scripts/data/class-labels.mjs";

describe("humanizeTag", () => {
  it.each([
    ["psion", "Psion"],
    ["psychicWarrior", "Psychic Warrior"],
    ["giftedBlade", "Gifted Blade"],
    ["sightedSeeker", "Sighted Seeker"],
    ["kineticist", "Kineticist"],
    ["soul-thief", "Soul Thief"],
  ])("%s -> %s", (tag, label) => {
    expect(humanizeTag(tag)).toBe(label);
  });
});
