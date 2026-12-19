import { describe, it, expect } from "vitest";
import { psionicChangeTargets } from "../../scripts/actor/transparency.mjs";

const actor = {
  system: { psionics: { manifesters: { psion: {}, wilder: {} } }, spells: { primary: {} } },
};
const P = "system.psionics.manifesters";

describe("psionicChangeTargets", () => {
  it("cl reaches every manifester", () => {
    expect(psionicChangeTargets("cl", actor)).toEqual([`${P}.psion.cl.total`, `${P}.wilder.cl.total`]);
  });

  it("concentration reaches every manifester", () => {
    expect(psionicChangeTargets("concentration", actor)).toEqual([
      `${P}.psion.concentration.total`,
      `${P}.wilder.concentration.total`,
    ]);
  });

  it("per-manifester targets reach only that manifester", () => {
    expect(psionicChangeTargets("cl.manifester.psion", actor)).toEqual([`${P}.psion.cl.total`]);
    expect(psionicChangeTargets("concentration.manifester.wilder", actor)).toEqual([`${P}.wilder.concentration.total`]);
    expect(psionicChangeTargets("cl.manifester.nobody", actor)).toEqual([]);
  });

  it("manifesterLevel and concentration also reach spellcasting", () => {
    const cl = psionicChangeTargets("pf1-psionics.manifesterLevel", actor);
    expect(cl).toContain(`${P}.psion.cl.total`);
    expect(cl).toContain("system.spells.primary.cl.total");
    const conc = psionicChangeTargets("pf1-psionics.concentration", actor);
    expect(conc).toContain(`${P}.wilder.concentration.total`);
    expect(conc).toContain("system.spells.primary.concentration.total");
  });

  it("psionicDC reaches the all-school DC", () => {
    expect(psionicChangeTargets("pf1-psionics.psionicDC", actor)).toEqual(["system.magic.school.all.dc"]);
  });

  it("discipline targets map to schools; psychoportation has none", () => {
    expect(psionicChangeTargets("pf1-psionics.discipline.telepathy.dc", actor)).toEqual(["system.magic.school.enc.dc"]);
    expect(psionicChangeTargets("pf1-psionics.discipline.psychokinesis.cl", actor)).toEqual(["system.magic.school.evo.cl"]);
    expect(psionicChangeTargets("pf1-psionics.discipline.psychoportation.dc", actor)).toEqual([]);
  });

  it("psionicResistance aliases spell resistance", () => {
    expect(psionicChangeTargets("pf1-psionics.psionicResistance", actor)).toEqual(["system.attributes.sr.total"]);
  });

  it("unrelated targets and actors without psionics give nothing", () => {
    expect(psionicChangeTargets("ac", actor)).toEqual([]);
    expect(psionicChangeTargets("cl", { system: {} })).toEqual([]);
  });
});
