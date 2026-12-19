import { MODULE_ID } from "../../scripts/const.mjs";

export function registerSmokeTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.smoke`,
    ({ describe, it, assert }) => {
      describe("smoke", () => {
        it("module is active on PF1 12+", () => {
          assert.isTrue(game.modules.get(MODULE_ID).active);
          assert.isTrue(foundry.utils.isNewerVersion(game.system.version, "11.99"));
        });
      });
    },
    { displayName: "PF1 Psionics: Smoke" },
  );
}
