import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { createTag } from "../../tools/scrapers/common.mjs";
import { getAugments } from "../../scripts/action/augments.mjs";

const POWERS = path.join(import.meta.dirname, "../../packs-source/powers");

function* powerFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* powerFiles(file);
    else if (file.endsWith(".yaml")) yield file;
  }
}

/**
 * The runtime's augments of a pack action: `getAugments` itself, over the source data (conditionals
 * are a record keyed by id there, a collection of documents with `id` at runtime).
 */
function augmentsOf(action) {
  const conditionals = Object.entries(action.conditionals ?? {}).map(([id, conditional]) => ({ ...conditional, id }));
  return getAugments({ flags: action.flags, conditionals }, createTag);
}

/** Augment tags defined on a power, as the runtime resolves them. */
function definedTags(power) {
  const tags = new Set();
  for (const action of Object.values(power.system?.actions ?? {})) {
    for (const augment of augmentsOf(action)) tags.add(augment.tag);
  }
  return tags;
}

/** Every power in the pack, parsed. */
function* powers() {
  for (const file of powerFiles(POWERS)) yield yaml.load(fs.readFileSync(file, "utf8"));
}

describe("power augment references", () => {
  it("every @augments.<tag> resolves to an augment tag defined on the same power", () => {
    const failures = [];
    for (const file of powerFiles(POWERS)) {
      const text = fs.readFileSync(file, "utf8");
      const used = new Set([...text.matchAll(/@augments\.([A-Za-z0-9_]+)/g)].map((match) => match[1]));
      if (used.size === 0) continue;
      const power = yaml.load(text);
      const defined = definedTags(power);
      for (const tag of used) {
        if (!defined.has(tag)) failures.push(`${power.name}: @augments.${tag} (defined: ${[...defined].join(", ") || "none"})`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("no two augments on one action share a key", () => {
    const failures = [];
    for (const power of powers()) {
      for (const action of Object.values(power.system?.actions ?? {})) {
        const seen = new Set();
        for (const { tag } of augmentsOf(action)) {
          if (seen.has(tag)) failures.push(`${power.name}: @augments.${tag}`);
          seen.add(tag);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("augment conditionals carry only the charges modifier (effects live in the action formulas)", () => {
    const failures = [];
    for (const power of powers()) {
      for (const action of Object.values(power.system?.actions ?? {})) {
        for (const { conditional } of augmentsOf(action)) {
          const targets = Object.values(conditional.modifiers ?? {}).map((modifier) => modifier.target);
          if (targets.some((target) => target !== "charges")) failures.push(`${power.name}: ${conditional.name} (${targets.join(", ")})`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("augment metadata stores no tag (the key comes from the name)", () => {
    const failures = [];
    for (const power of powers()) {
      for (const action of Object.values(power.system?.actions ?? {})) {
        for (const { id, conditional } of augmentsOf(action)) {
          const stored = action.flags["pf1-psionics"].augments[id];
          if ("tag" in stored) failures.push(`${power.name}: ${conditional.name}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});

describe("@Apply links", () => {
  // Links name the buff (`@Apply[Expansion, Karak's;...]`); PF1 resolves the name through the
  // world items, then world, module and system packs. The name must match one of our buffs exactly.
  it("every @Apply link names exactly one buff in the buffs pack", () => {
    const buffNames = [];
    for (const file of powerFiles(path.join(import.meta.dirname, "../../packs-source/buffs"))) {
      buffNames.push(yaml.load(fs.readFileSync(file, "utf8")).name);
    }
    const failures = [];
    let checked = 0;
    for (const file of powerFiles(path.join(import.meta.dirname, "../../packs-source"))) {
      // Read the parsed document so YAML quoting ('' escapes, folding) is undone.
      const text = JSON.stringify(yaml.load(fs.readFileSync(file, "utf8")));
      for (const match of text.matchAll(/@Apply\[(.*?)(?:;.*?)?\]/g)) {
        checked++;
        const name = match[1];
        const count = buffNames.filter((buffName) => buffName === name).length;
        if (count !== 1) failures.push(`${path.basename(file)}: "${name}" matches ${count} buffs`);
      }
    }
    expect(checked).toBeGreaterThan(100);
    expect(failures).toEqual([]);
  });
});
