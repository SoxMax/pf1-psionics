import { describe, it, expect } from "vitest";
import { augmentTotals, clampAugmentCount, isGeneratedCharges, uniqueAugmentName } from "../../scripts/action/augments.mjs";
import { createTag } from "../../tools/convert/transforms.mjs";

describe("augmentTotals", () => {
  const augments = [
    { tag: "a", cost: 1, requiresFocus: false },
    { tag: "b", cost: 4, requiresFocus: true },
  ];

  it("totalCost is the sum of cost x count", () => {
    expect(augmentTotals(augments, { a: 3, b: 1 }).totalCost).toBe(7);
  });

  it("a used augment that requires focus requires focus", () => {
    expect(augmentTotals(augments, { a: 3, b: 1 }).focusRequired).toBe(true);
  });

  it("an unused augment that requires focus does not", () => {
    expect(augmentTotals(augments, { a: 3, b: 0 })).toEqual({ totalCost: 3, focusRequired: false });
  });

  it("missing counts count as 0", () => {
    expect(augmentTotals(augments, {})).toEqual({ totalCost: 0, focusRequired: false });
  });
});

describe("clampAugmentCount", () => {
  it("clamps to 0..maxUses", () => {
    expect(clampAugmentCount(5, 3)).toBe(3);
    expect(clampAugmentCount(-2, 3)).toBe(0);
    expect(clampAugmentCount(2, 3)).toBe(2);
  });

  it("no maxUses means unlimited", () => {
    expect(clampAugmentCount(40, null)).toBe(40);
    expect(clampAugmentCount(40, 0)).toBe(40);
  });

  it("non-numbers become 0, fractions are floored", () => {
    expect(clampAugmentCount(NaN, 3)).toBe(0);
    expect(clampAugmentCount("x", 3)).toBe(0);
    expect(clampAugmentCount(2.7, null)).toBe(2);
  });
});

describe("isGeneratedCharges", () => {
  it("matches the generated formula for the cost and key", () => {
    expect(isGeneratedCharges("2 * @augments.damage", 2, "damage")).toBe(true);
  });

  it("ignores whitespace", () => {
    expect(isGeneratedCharges("2*@augments.damage", 2, "damage")).toBe(true);
  });

  it("rejects a different cost", () => {
    expect(isGeneratedCharges("3 * @augments.damage", 2, "damage")).toBe(false);
  });

  it("rejects a customized formula", () => {
    expect(isGeneratedCharges("2 * @augments.damage + 1", 2, "damage")).toBe(false);
  });

  it("rejects a missing formula", () => {
    expect(isGeneratedCharges(undefined, 2, "damage")).toBe(false);
  });
});

describe("uniqueAugmentName", () => {
  it("keeps the name when its key is free", () => {
    expect(uniqueAugmentName("New Augment", new Set(), createTag)).toBe("New Augment");
  });

  it("numbers the name when its key is taken", () => {
    expect(uniqueAugmentName("New Augment", new Set(["newAugment"]), createTag)).toBe("New Augment 2");
  });

  it("skips numbered names whose keys are taken", () => {
    expect(uniqueAugmentName("New Augment", new Set(["newAugment", "newAugment2"]), createTag)).toBe("New Augment 3");
  });
});
