import { describe, it, expect } from "vitest";
import { basePowerPoints } from "../../scripts/models/power-points.mjs";
import { POINTS_PER_LEVEL } from "../../scripts/data/powerpoints.mjs";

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
