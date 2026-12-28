import { describe, it, expect } from "vitest";
import { basePowerPoints, maxPowerLevel } from "../../scripts/models/power-points.mjs";
import { POINTS_PER_LEVEL } from "../../scripts/data/powerpoints.mjs";

describe("POINTS_PER_LEVEL", () => {
  it("has the expected anchor values", () => {
    expect(POINTS_PER_LEVEL.high[1]).toBe(2);
    expect(POINTS_PER_LEVEL.high[20]).toBe(343);
    expect(POINTS_PER_LEVEL.med[20]).toBe(128);
    expect(POINTS_PER_LEVEL.low[20]).toBe(70);
  });

  it.each(["low", "med", "high"])("%s table covers levels 1-20", (table) => {
    const keys = Object.keys(POINTS_PER_LEVEL[table]).map(Number);
    expect(keys).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
});

describe("basePowerPoints", () => {
  it("adds half level times ability mod to the table value", () => {
    const pp = basePowerPoints({ progression: "high", classLevel: 1, abilityMod: 3, auto: true });
    expect(pp).toBe(POINTS_PER_LEVEL.high[1] + 1);
    expect(pp).toBe(3);
  });

  it("uses the table at higher levels", () => {
    const pp = basePowerPoints({ progression: "high", classLevel: 5, abilityMod: 2, auto: true });
    expect(pp).toBe(POINTS_PER_LEVEL.high[5] + 5);
  });

  it("returns 0 when auto is off", () => {
    expect(basePowerPoints({ progression: "high", classLevel: 5, abilityMod: 2, auto: false })).toBe(0);
  });

  it("never gives a negative ability bonus", () => {
    const pp = basePowerPoints({ progression: "med", classLevel: 5, abilityMod: -2, auto: true });
    expect(pp).toBe(POINTS_PER_LEVEL.med[5]);
  });

  it("returns 0 for class level 0 or unknown progression", () => {
    expect(basePowerPoints({ progression: "high", classLevel: 0, abilityMod: 3, auto: true })).toBe(0);
    expect(basePowerPoints({ progression: "bogus", classLevel: 3, abilityMod: 3, auto: true })).toBe(0);
  });
});

// Maximum power level known, from the psionic class tables on the wiki (Psion: high,
// Psychic Warrior: med, Marksman: low). Regression: low used PF1's prepared "low" spell
// table (1st at 4th level), so a 1st-3rd level Marksman could not know 1st-level powers.
describe("maxPowerLevel", () => {
  const levelsAt = (progression) => Array.from({ length: 20 }, (_, i) => maxPowerLevel(progression, i + 1));

  it("high: 1st at 1, +1 every two levels, 9th at 17", () => {
    expect(levelsAt("high")).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 9, 9]);
  });

  it("med: 1st at 1, 2nd at 4, ..., 6th at 16", () => {
    expect(levelsAt("med")).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 6, 6]);
  });

  it("low: 1st at 1, 2nd at 5, 3rd at 9, 4th at 13 (Marksman table)", () => {
    expect(levelsAt("low")).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4]);
  });

  it("is -1 without a class level; unknown progression counts as high", () => {
    expect(maxPowerLevel("high", 0)).toBe(-1);
    expect(maxPowerLevel("bogus", 3)).toBe(2);
  });
});
