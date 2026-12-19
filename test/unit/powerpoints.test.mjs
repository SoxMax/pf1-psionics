import { describe, it, expect } from "vitest";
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
