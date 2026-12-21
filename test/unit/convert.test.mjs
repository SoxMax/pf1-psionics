import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import {
  convertPower,
  convertNativeItem,
  convertDocument,
  manifesterForClass,
  rewriteLinks,
  createTag,
  unchainedActivation,
  foldAugmentEffects,
} from "../../tools/convert/transforms.mjs";
import { getSkillId, replaceSkillPaths } from "../../tools/convert/skill-ids.mjs";

const FIXTURES = path.join(import.meta.dirname, "../fixtures/convert");
const load = (name) => yaml.load(fs.readFileSync(path.join(FIXTURES, `${name}.yaml`), "utf8"));

const ctx = {
  buffUuidsByName: {
    "Expansion, Karak's": "Compendium.pf1-psionics.buffs.Item.rLWfluK66XdaQeUw",
  },
};

const actionsOf = (doc) => Object.values(doc.system.actions);
const modifiersOf = (conditional) => Object.values(conditional.modifiers);
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

describe("createTag (PF1 v12 pf1.utils.createTag)", () => {
  it("camel-cases words", () => {
    expect(createTag("Wizard of Oz 2")).toBe("wizardOfOz2");
    expect(createTag("Hit Dice")).toBe("hitDice");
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

describe("skill ids (PF1 OLD_SKILL_DATA + module ids)", () => {
  it("renames legacy ids", () => {
    expect(getSkillId("dip")).toBe("diplomacy");
    expect(getSkillId("kpl")).toBe("knowledge.planes");
    expect(getSkillId("crf.alchemy")).toBe("craft.alchemy");
    expect(getSkillId("crf.alchemy", { path: true })).toBe("craft.subSkills.alchemy");
    expect(getSkillId("piloting")).toBe("piloting");
  });
  it("renames the module's psionic skills", () => {
    expect(getSkillId("kps")).toBe("knowledge.psionics");
    expect(getSkillId("ahp")).toBe("autohypnosis");
  });
  it("rewrites formula paths", () => {
    expect(replaceSkillPaths("@skills.kps.rank + @skill.per.mod")).toBe(
      "@skills.knowledge.subSkills.psionics.rank + @skill.perception.mod",
    );
  });
});

describe("convertPower: actions", () => {
  it("does not mutate its input", () => {
    const input = load("mindlink");
    const before = structuredClone(input);
    convertPower(input, ctx);
    expect(input).toEqual(before);
  });

  it("turns the actions array into a record keyed by the original _id, sorted 0, 100000, ...", () => {
    const { doc } = convertPower(load("energy-ray"), ctx);
    expect(isRecord(doc.system.actions)).toBe(true);
    const ids = Object.keys(doc.system.actions);
    expect(ids.slice(0, 2)).toEqual(["cuz2rDTlH2QViFrl", "AUqmpmwwu9rq4heT"]);
    expect(actionsOf(doc).map((action) => action.sort)).toEqual(ids.map((_, i) => i * 100000));
    for (const [id, action] of Object.entries(doc.system.actions)) {
      expect(action._id).toBe(id);
      expect(action.augments).toBeUndefined();
    }
  });

  it("turns existing conditionals (and their modifiers) into records", () => {
    const { doc } = convertPower(load("energy-ray"), ctx);
    const electricity = doc.system.actions.AUqmpmwwu9rq4heT;
    const metal = electricity.conditionals.EmGj02tumWqDtLpE;
    expect(metal.name).toBe("vs metal armor");
    expect(isRecord(metal.modifiers)).toBe(true);
    expect(metal.modifiers["78oJJtrSBfvdr1zU"]).toMatchObject({ formula: "3", target: "attack" });
  });

  it("converts measureTemplate to areaTemplate with v12 type names", () => {
    const power = load("mindlink");
    const action = power.system.actions[0];
    action.measureTemplate = { size: "10", type: "rect" };
    const { doc } = convertPower(power, ctx);
    const converted = actionsOf(doc)[0];
    expect(converted.measureTemplate).toBeUndefined();
    expect(converted.areaTemplate).toEqual({ size: "10", type: "rectangle" });

    action.measureTemplate = { size: "60", type: "ray" };
    expect(actionsOf(convertPower(power, ctx).doc)[0].areaTemplate.type).toBe("line");
  });

  it("moves action uses.autoDeductChargesCost to uses.cost", () => {
    const power = load("mindlink");
    power.system.actions[0].uses = { autoDeductChargesCost: "max(0, @sl * 2 - 1) + 2" };
    const { doc } = convertPower(power, ctx);
    expect(actionsOf(doc)[0].uses).toEqual({ cost: "max(0, @sl * 2 - 1) + 2" });
  });
});

describe("convertPower: augments -> conditionals", () => {
  it("makes each augment a conditional keyed by its _id, with a charges modifier and metadata", () => {
    const { doc } = convertPower(load("mindlink"), ctx);
    const action = doc.system.actions.Dzu6GNs5NxnfkOHb;
    const targets = action.conditionals.y6DFaRKb15k9aeT3;
    expect(targets.name).toBe("Targets");
    expect(modifiersOf(targets)).toEqual([
      expect.objectContaining({ target: "charges", formula: "1 * @augments.targets" }),
    ]);
    const unwilling = action.conditionals.ewsKpFdjggB2SQSq;
    expect(modifiersOf(unwilling)).toEqual([
      expect.objectContaining({ target: "charges", formula: "4 * @augments.unwilling" }),
    ]);

    expect(action.flags["pf1-psionics"].augments.y6DFaRKb15k9aeT3).toEqual({
      cost: 1,
      maxUses: null,
      requiresFocus: false,
      effectNotes: [],
      footerNotes: ["+[[@augments.targets]] targets, 15 ft. max distance between targets"],
    });
    expect(action.flags["pf1-psionics"].augments.ewsKpFdjggB2SQSq.maxUses).toBe(1);
  });

  it("modifier ids are valid and unique and the conditional _id matches its key", () => {
    const { doc } = convertPower(load("spasm"), ctx);
    for (const action of actionsOf(doc)) {
      for (const [id, conditional] of Object.entries(action.conditionals)) {
        expect(conditional._id).toBe(id);
        for (const [modId, modifier] of Object.entries(conditional.modifiers)) {
          expect(modifier._id).toBe(modId);
          expect(modId).toMatch(/^[a-zA-Z0-9]{16}$/);
        }
      }
    }
  });

  it("damage 1d6 per augment and dc 0.5 fold into the action's damage and save DC", () => {
    const { doc, warnings } = convertPower(load("spasm"), ctx);
    const action = actionsOf(doc)[0];
    const damage = action.conditionals.Kx1tTmZ9gP5dDn6w;
    expect(modifiersOf(damage).map((m) => [m.target, m.formula])).toEqual([["charges", "1 * @augments.damage"]]);
    expect(action.damage.parts[0].formula).toBe("5d6 + (@augments.damage)d6");
    expect(action.save.dc).toBe(
      "floor(0.5 * @augments.damage) + floor(0.5 * @augments.targets) + floor(0.5 * @augments.range)",
    );
    // Spasm's damage part has no type: warn so the type can be filled in by hand
    expect(warnings.some((w) => w.startsWith("damage-type-missing:"))).toBe(true);
  });

  it("a damage bonus of the same type folds into the action's first damage part", () => {
    const power = load("energy-ray");
    power.system.actions[0].augments[0].effects = { damageBonus: "2d6" };
    const { doc } = convertPower(power, ctx);
    const action = doc.system.actions.cuz2rDTlH2QViFrl;
    expect(action.damage.parts).toHaveLength(1);
    expect(action.damage.parts[0].formula).toBe("(1+@augments.damage)d6+(1+@augments.damage) + (2 * @augments.damage)d6");
    expect(action.damage.parts[0].types).toEqual(["cold"]);
  });

  it("flat damage and whole-number DC bonuses scale with the count in the action formulas", () => {
    const power = load("energy-ray");
    power.system.actions[0].augments[0].effects = { damageBonus: "10", dcBonus: 2 };
    const { doc } = convertPower(power, ctx);
    const action = doc.system.actions.cuz2rDTlH2QViFrl;
    const conditional = action.conditionals.TNQHtin5kCvA3HXH;
    expect(modifiersOf(conditional).map((m) => m.target)).toEqual(["charges"]);
    expect(action.damage.parts[0].formula).toMatch(/ \+ 10 \* @augments\.damage$/);
    expect(action.save.dc).toBe("2 * @augments.damage");
  });

  it("warns when an augment's damage is already in the action formula (0.x added both)", () => {
    const power = load("energy-ray");
    power.system.actions[0].augments[0].effects = { damageBonus: "1d6" };
    const { warnings } = convertPower(power, ctx);
    expect(warnings.some((w) => w.startsWith("augment-double-count:"))).toBe(true);
  });

  it("Energy Ray: empty augment effects give only the charges modifier; stray system.augments is dropped", () => {
    const { doc } = convertPower(load("energy-ray"), ctx);
    const conditional = doc.system.actions.cuz2rDTlH2QViFrl.conditionals.TNQHtin5kCvA3HXH;
    expect(modifiersOf(conditional).map((m) => m.target)).toEqual(["charges"]);
    expect(doc.system.augments).toBeUndefined();
  });

  it("durationMultiplier produces a warning (manual rewrite)", () => {
    const { warnings } = convertPower(load("borrowed-future-self"), ctx);
    expect(warnings.some((w) => w.startsWith("augment-duration-multiplier:"))).toBe(true);
  });

  it("special moves into the augment's effect notes with a warning", () => {
    const { doc, warnings } = convertPower(load("unearthly-terror"), ctx);
    const metadata = Object.values(actionsOf(doc)[0].flags["pf1-psionics"].augments);
    const notes = metadata.flatMap((m) => m.effectNotes);
    expect(notes.some((note) => note.includes("@Condition[frightened;duration=@cl]"))).toBe(true);
    expect(warnings.some((w) => w.startsWith("augment-special:"))).toBe(true);
  });

  it("an explicit 0.x tag that differs from the name warns and the key comes from the name", () => {
    const power = load("mindlink");
    power.system.actions[0].augments[1].tag = "extra";
    const { doc, warnings } = convertPower(power, ctx);
    const action = doc.system.actions.Dzu6GNs5NxnfkOHb;
    expect(action.flags["pf1-psionics"].augments.y6DFaRKb15k9aeT3).not.toHaveProperty("tag");
    expect(modifiersOf(action.conditionals.y6DFaRKb15k9aeT3)[0].formula).toBe("1 * @augments.targets");
    expect(warnings.some((w) => w.startsWith("augment-tag-name:"))).toBe(true);
  });

  it("an invalid augment _id gets a generated 16-character id", () => {
    const power = load("mindlink");
    power.system.actions[0].augments[0]._id = "bad id!";
    const { doc } = convertPower(power, ctx);
    const ids = Object.keys(doc.system.actions.Dzu6GNs5NxnfkOHb.conditionals);
    expect(ids).not.toContain("bad id!");
    for (const id of ids) expect(id).toMatch(/^[a-zA-Z0-9]{16}$/);
  });

  it("is deterministic (same input, same generated ids)", () => {
    const power = load("mindlink");
    power.system.actions[0].augments[0]._id = "";
    expect(convertPower(power, ctx).doc).toEqual(convertPower(power, ctx).doc);
  });

  it("rewrites @augment.<tag> to @augments.<tag> when the power has that augment", () => {
    const { doc, warnings } = convertPower(load("telepathic-lash"), ctx);
    const action = actionsOf(doc)[0];
    expect(action.save.dc).toContain("3 * @augments.stunned");
    expect(JSON.stringify(doc)).not.toMatch(/@augment\./);
    expect(warnings.filter((w) => w.startsWith("augment-ref:"))).toEqual([]);
  });

  it("warns on @augment.<x> it cannot map, keeps @augment.totalCost", () => {
    const power = load("mindlink");
    power.system.actions[0].duration.value = "10 * @cl + @augment.dcBonus + @augment.totalCost";
    const { doc, warnings } = convertPower(power, ctx);
    expect(actionsOf(doc)[0].duration.value).toBe("10 * @cl + @augment.dcBonus + @augment.totalCost");
    expect(warnings.filter((w) => w.startsWith("augment-ref:"))).toHaveLength(1);
  });
});

describe("convertPower: item fields", () => {
  it("sr -> pr, uses.autoDeductChargesCost -> uses.cost, junk dropped", () => {
    const { doc } = convertPower(load("mindlink"), ctx);
    const system = doc.system;
    expect(system.pr).toBe(true);
    expect(system.sr).toBeUndefined();
    expect(system.uses).toEqual({ cost: "max(0, @sl * 2 - 1)" });
    for (const key of ["filePathFields", "htmlFields", "known", "prepared", "augments"]) {
      expect(system[key]).toBeUndefined();
    }
  });

  it("normalizes descriptors to PF1 keys and keeps unknown ones with a warning", () => {
    const power = load("mindlink");
    power.system.descriptors = ["mind-affecting", "network"];
    const { doc, warnings } = convertPower(power, ctx);
    expect(doc.system.descriptors).toEqual(["mindAffecting", "network"]);
    expect(warnings.some((w) => w.startsWith("descriptor-unknown:") && w.includes("network"))).toBe(true);
  });

  it("drops an empty manifester and fixes display.olefactory", () => {
    const power = load("mindlink");
    power.system.manifester = "";
    power.system.display = { olefactory: true };
    const { doc } = convertPower(power, ctx);
    expect("manifester" in doc.system).toBe(false);
    expect(doc.system.display).toEqual({ olfactory: true });
  });
});

describe("links", () => {
  it("@PsionicApply -> @Apply with the buff name and the options text unchanged", () => {
    const { doc } = convertPower(load("expansion-karaks-power"), ctx);
    const footer = actionsOf(doc)[0].notes.footer[0];
    expect(footer).toBe(
      "@Apply[Expansion, Karak's;level=@cl;dFlags.augmentBonus=@augments.amplify;dFlags.augmentDuration=ifelse(@augments.duration, 10, 1)]",
    );
  });

  it("keeps an @PsionicApply it cannot resolve and warns", () => {
    const warnings = [];
    const text = "@PsionicApply[Nope;level=@cl]{Click}";
    expect(rewriteLinks(text, ctx, warnings)).toBe(text);
    expect(warnings).toEqual([expect.stringMatching(/^apply-unresolved:.*Nope/)]);
  });

  it("native @Apply to one of our buffs, by UUID or any-case name, gets its exact name; other native links stay", () => {
    expect(rewriteLinks("@Apply[Compendium.pf1-psionics.buffs.Item.rLWfluK66XdaQeUw;level=@cl]", ctx, [])).toBe(
      "@Apply[Expansion, Karak's;level=@cl]",
    );
    expect(rewriteLinks("@Apply[expansion, karak's;level=@cl]", ctx, [])).toBe("@Apply[Expansion, Karak's;level=@cl]");
    const warnings = [];
    expect(rewriteLinks("@Apply[Haste;level=@cl]", ctx, warnings)).toBe("@Apply[Haste;level=@cl]");
    expect(rewriteLinks("@Apply[Compendium.pf1.buffs.Item.abc]", ctx, warnings)).toBe("@Apply[Compendium.pf1.buffs.Item.abc]");
    expect(warnings).toEqual([]);
  });

  it("keeps the label of an @PsionicApply", () => {
    expect(rewriteLinks("@PsionicApply[Expansion, Karak's]{Grow}", ctx, [])).toBe("@Apply[Expansion, Karak's]{Grow}");
  });

  it("@PsionicCondition -> @Condition", () => {
    const { doc } = convertPower(load("blinding-flash"), ctx);
    const text = JSON.stringify(doc);
    expect(text).toContain("@Condition[blind;duration=1+@augments.duration]");
    expect(text).not.toContain("@Psionic");
  });

  it("@PsionicBrowse -> @Browse with a clean label", () => {
    const { doc } = convertNativeItem(load("medic-powers"), ctx);
    expect(doc.system.description.value).toContain(
      "@Browse[psionicPowers;subdiscipline=healing]{healing subdiscipline}",
    );
  });
});

describe("convertNativeItem", () => {
  it("buff changes list -> record with the same _ids, skill.dip -> skill.diplomacy", () => {
    const { doc } = convertNativeItem(load("broker-buff"), ctx);
    expect(isRecord(doc.system.changes)).toBe(true);
    expect(doc.system.changes.hw19qoAk).toMatchObject({
      _id: "hw19qoAk",
      formula: "2 + @item.dFlags.augmentBonus",
      target: "skill.diplomacy",
      type: "insight",
    });
  });

  it("changeFlags map -> array of true keys", () => {
    const buff = load("broker-buff");
    buff.system.changeFlags.seeInDarkness = true;
    buff.system.changeFlags.noEncumbrance = true;
    const { doc } = convertNativeItem(buff, ctx);
    expect(doc.system.changeFlags).toEqual(["seeInDarkness", "noMediumEncumbrance", "noHeavyEncumbrance"]);
  });

  it("drops an all-false changeFlags map", () => {
    const { doc } = convertNativeItem(load("broker-buff"), ctx);
    expect(doc.system.changeFlags).toBeUndefined();
  });

  it("declares every dictionary flag the buff references, keeping existing values", () => {
    const buff = load("expansion-karaks-buff");
    delete buff.system.flags.dictionary.augmentDuration;
    buff.system.contextNotes = [{ target: "misc", text: "+[[@item.dFlags.augmentDamage]]" }];
    const { doc } = convertNativeItem(buff, ctx);
    expect(doc.system.flags.dictionary).toEqual({ augmentBonus: "0", augmentDuration: 0, augmentDamage: 0 });
  });

  it("rewrites a bare @augmentBonus to @item.dFlags.augmentBonus with a warning", () => {
    const { doc, warnings } = convertNativeItem(load("claws-of-the-beast-buff"), ctx);
    const action = Object.values(doc.system.actions)[0];
    expect(action.damage.parts[0].formula).toBe("sizeRoll(1, 4, @size+@item.dFlags.augmentBonus)");
    expect(warnings.some((w) => w.startsWith("bare-dflag:"))).toBe(true);
  });

  it("contextNotes and scriptCalls -> records", () => {
    const buff = load("expansion-karaks-buff");
    buff.system.contextNotes = [{ target: "skill.per", text: "+2 @skills.kps.rank" }];
    const { doc } = convertNativeItem(buff, ctx);
    const notes = Object.entries(doc.system.contextNotes);
    expect(notes).toHaveLength(1);
    expect(notes[0][0]).toMatch(/^[a-zA-Z0-9]{8,16}$/);
    expect(notes[0][1]).toEqual({ target: "skill.perception", text: "+2 @skills.knowledge.subSkills.psionics.rank" });
    expect(doc.system.scriptCalls.Ui39azRc).toMatchObject({ _id: "Ui39azRc", category: "toggle" });
  });

  it("race trait: old skill target renamed, all-false class skills dropped, featType dropped", () => {
    const trait = load("keen-senses");
    trait.system.featType = "racial";
    const { doc } = convertNativeItem(trait, ctx);
    expect(doc.system.changes.LX9bONWs.target).toBe("skill.perception");
    expect(doc.system.classSkills).toBeUndefined();
    expect(doc.system.featType).toBeUndefined();
  });

  it("class skills map -> array of new ids", () => {
    const trait = load("keen-senses");
    trait.system.classSkills.kps = true;
    trait.system.classSkills.crf = true;
    trait.system.classSkills.ahp = true;
    const { doc } = convertNativeItem(trait, ctx);
    expect(doc.system.classSkills).toEqual(["autohypnosis", "craft", "knowledge.psionics"]);
  });

  it("psionicResistance change target -> spellResist; sub-skill targets follow getSkillId", () => {
    const trait = load("keen-senses");
    trait.system.changes.push(
      { _id: "aaaaaaaa", formula: "10 + @attributes.hd.total", operator: "add", target: "pf1-psionics.psionicResistance", type: "untyped" },
      { _id: "bbbbbbbb", formula: "2", operator: "add", target: "skill.crf.subSkills.alchemy", type: "racial" },
    );
    const { doc } = convertNativeItem(trait, ctx);
    expect(doc.system.changes.aaaaaaaa.target).toBe("spellResist");
    expect(doc.system.changes.bbbbbbbb.target).toBe("skill.craft.alchemy");
  });

  it("flags.boolean map -> array of true keys", () => {
    const buff = load("broker-buff");
    buff.system.flags.boolean = { stacking: true, off: false };
    const { doc } = convertNativeItem(buff, ctx);
    expect(doc.system.flags.boolean).toEqual(["stacking"]);
  });

  it("item attackNotes/effectNotes -> notes record", () => {
    const trait = load("keen-senses");
    trait.system.attackNotes = ["hit"];
    trait.system.effectNotes = ["effect"];
    const { doc } = convertNativeItem(trait, ctx);
    expect(doc.system.attackNotes).toBeUndefined();
    expect(doc.system.effectNotes).toBeUndefined();
    expect(Object.values(doc.system.notes)).toEqual([
      { text: "hit", type: "footer" },
      { text: "effect", type: "effect" },
    ]);
  });

  it("psion class: manifesting removed, classAssociations -> supplements", () => {
    const { doc } = convertNativeItem(load("psion-class"), ctx);
    expect(doc.system.manifesting).toBeUndefined();
    expect(doc.system.links.classAssociations).toBeUndefined();
    expect(doc.system.links.supplements).toEqual([
      { level: 1, uuid: "Compendium.pf1-psionics.classes.Item.DagZqeZyWB9hu4S0" },
      { level: 1, uuid: "Compendium.pf1-psionics.classes.Item.kCywUn5mg5xjqiJ0" },
      { level: 1, uuid: "Compendium.pf1-psionics.classes.Item.vex5zB9t1i7cZaia" },
    ]);
    expect(doc.system.classSkills).toBeUndefined();
  });
});

describe("manifesterForClass", () => {
  it("builds the manifester item from 0.x system.manifesting", () => {
    const manifester = manifesterForClass(load("psion-class"));
    expect(manifester).toMatchObject({
      type: "pf1-psionics.manifester",
      name: "Psion Manifesting",
      system: { class: "psion", progression: "high", ability: "int", identifier: "psion", talents: true },
    });
    expect(manifester._id).toMatch(/^[a-zA-Z0-9]{16}$/);
    expect(manifester._key).toBe(`!items!${manifester._id}`);
  });

  it("returns null for a class that does not manifest", () => {
    const soulknife = load("psion-class");
    soulknife.system.manifesting = { progression: "none" };
    expect(manifesterForClass(soulknife)).toBeNull();
  });
});

describe("convertDocument", () => {
  it("dispatches powers and native items, leaves folders alone", () => {
    expect(convertDocument(load("mindlink"), ctx).doc.system.pr).toBe(true);
    expect(isRecord(convertDocument(load("broker-buff"), ctx).doc.system.changes)).toBe(true);
    const folder = { _id: "pBiB2BsHL0SvoKHh", _key: "!folders!pBiB2BsHL0SvoKHh", name: "Psion", type: "Item" };
    expect(convertDocument(folder, ctx)).toEqual({ doc: folder, warnings: [] });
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

  it("convertPower sets unchained, fixes fullRound and drops cost 0", () => {
    const power = load("mindlink");
    const action = power.system.actions[0];
    action.activation = { type: "fullRound", cost: 1 };
    let converted = actionsOf(convertPower(power, ctx).doc)[0];
    expect(converted.activation).toMatchObject({ type: "full", unchained: { type: "action", cost: 3 } });

    action.activation = { type: "nonaction", cost: 0 };
    converted = actionsOf(convertPower(power, ctx).doc)[0];
    expect(converted.activation.cost).toBeUndefined();
    expect(converted.activation.unchained).toEqual({ type: "nonaction", cost: 1 });
  });
});

describe("foldAugmentEffects", () => {
  const AUG = "augment000000001";
  const PLAIN = "plain00000000001";
  /** A v12 action source with one augment conditional holding `modifiers` (plus charges) and a plain conditional. */
  const actionWith = (modifiers, extra = {}) => ({
    _id: "action0000000001",
    name: "Use",
    damage: { parts: [{ formula: "2d10", types: ["fire"] }] },
    save: { type: "fort" },
    ...extra,
    conditionals: {
      [AUG]: {
        _id: AUG,
        name: "Damage",
        modifiers: {
          chg: { _id: "chg", target: "charges", formula: "1 * @augments.damage" },
          ...modifiers,
        },
      },
      [PLAIN]: { _id: PLAIN, name: "Plain", modifiers: { dc: { _id: "dc", target: "dc", formula: "1" } } },
    },
    flags: { "pf1-psionics": { augments: { [AUG]: { cost: 1 } } } },
  });
  const noWarn = () => {
    throw new Error("unexpected warning");
  };

  it("a dc effect becomes the save DC offset when there is none", () => {
    const action = actionWith({ m: { _id: "m", target: "dc", formula: "1 * @augments.dc" } });
    foldAugmentEffects(action, noWarn);
    expect(action.save.dc).toBe("1 * @augments.dc");
  });

  it("a dc effect is added to an existing save DC offset", () => {
    const action = actionWith({ m: { _id: "m", target: "dc", formula: "1 * @augments.dc" } }, { save: { dc: "2" } });
    foldAugmentEffects(action, noWarn);
    expect(action.save.dc).toBe("2 + 1 * @augments.dc");
  });

  it("a damage effect of the same type is added to that damage part", () => {
    const action = actionWith({ m: { _id: "m", target: "damage", formula: "(@augments.damage)d10", damageType: ["fire"] } });
    foldAugmentEffects(action, noWarn);
    expect(action.damage.parts).toEqual([{ formula: "2d10 + (@augments.damage)d10", types: ["fire"] }]);
  });

  it("a damage effect of another type becomes its own damage part", () => {
    const action = actionWith({ m: { _id: "m", target: "damage", formula: "(@augments.damage)d6", damageType: ["cold"] } });
    foldAugmentEffects(action, noWarn);
    expect(action.damage.parts).toEqual([
      { formula: "2d10", types: ["fire"] },
      { formula: "(@augments.damage)d6", types: ["cold"] },
    ]);
  });

  it("a damage effect without a type is added to the first damage part", () => {
    const action = actionWith({ m: { _id: "m", target: "damage", formula: "(@augments.damage)d10" } });
    foldAugmentEffects(action, noWarn);
    expect(action.damage.parts[0].formula).toBe("2d10 + (@augments.damage)d10");
  });

  it("other targets stay on the conditional with a warning", () => {
    const action = actionWith({ m: { _id: "m", target: "cl", formula: "@augments.damage" } });
    const warnings = [];
    foldAugmentEffects(action, (kind) => warnings.push(kind));
    expect(Object.keys(action.conditionals[AUG].modifiers)).toEqual(["chg", "m"]);
    expect(warnings).toEqual(["augment-effect-unfolded"]);
  });

  it("removes folded effects; charges and plain conditionals are untouched", () => {
    const action = actionWith({ m: { _id: "m", target: "dc", formula: "1 * @augments.dc" } });
    foldAugmentEffects(action, noWarn);
    expect(Object.keys(action.conditionals[AUG].modifiers)).toEqual(["chg"]);
    expect(action.conditionals[PLAIN].modifiers.dc.formula).toBe("1");
  });
});

describe("v12 target renames", () => {
  const buff = (system) => ({ _id: "buffAAAAAAAAAAAA", _key: "!items!buffAAAAAAAAAAAA", _stats: { coreVersion: "13.351" }, name: "B", type: "buff", system });

  it("save change targets and energy resistance", () => {
    const { doc } = convertDocument(buff({
      changes: [
        { _id: "aaaaaaaa", formula: "2", target: "willSave", type: "morale" },
        { _id: "bbbbbbbb", formula: "1", target: "refSave", type: "morale" },
        { _id: "cccccccc", formula: "10", target: "eres.acid", type: "untyped" },
      ],
    }));
    expect(doc.system.changes.aaaaaaaa.target).toBe("will");
    expect(doc.system.changes.bbbbbbbb.target).toBe("ref");
    expect(doc.system.changes.cccccccc).toBeUndefined();
    expect(doc.system.eres).toEqual([{ formula: "10", types: ["acid"] }]);
    expect(doc._stats.coreVersion).toBe("14.371");
  });

  it("context note targets map to v12 keys; misc and bad buff durations warn", () => {
    const { doc, warnings } = convertDocument(buff({
      duration: { units: "day", value: "1" },
      contextNotes: [
        { target: "savingThrow", text: "a" },
        { target: "skill", text: "b" },
        { target: "damage", text: "c" },
        { target: "misc", text: "d" },
      ],
    }));
    expect(Object.values(doc.system.contextNotes).map((note) => note.target)).toEqual(["allSavingThrows", "skills", "attack", "misc"]);
    expect(warnings.some((warning) => warning.startsWith("note-target-misc"))).toBe(true);
    expect(warnings.some((warning) => warning.startsWith("buff-duration-units"))).toBe(true);
  });

  it("power manifestTime fullRound -> full", () => {
    const { doc } = convertPower({ _id: "powAAAAAAAAAAAAA", name: "P", type: "pf1-psionics.power", system: { manifestTime: { units: "fullRound", value: 1 } } });
    expect(doc.system.manifestTime.units).toBe("full");
  });
});
