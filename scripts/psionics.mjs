import { MODULE_ID } from "./const.mjs";

Hooks.once("init", () => {
  console.log(`${MODULE_ID} | 1.0 loaded`);
});

// Quench test registration (only when Quench is installed and active)
Hooks.once("init", () => {
  if (game.modules.get("quench")?.active) {
    import("../test/quench/index.mjs").catch((err) => {
      console.warn(`${MODULE_ID} | Quench tests not loaded:`, err);
    });
  }
});
