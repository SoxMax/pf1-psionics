import { MODULE_ID } from "../../scripts/const.mjs";
import { waitFor } from "./helpers.mjs";

const classesPack = () => /** @type {any} */ (game.packs.get(`${MODULE_ID}.classes`));

/** The psionic class with this tag, from our classes pack. */
async function packClass(tag) {
  const pack = classesPack();
  const index = await pack.getIndex({ fields: ["system.tag"] });
  const entry = index.find((e) => e.type === "class" && e.system?.tag === tag);
  return pack.getDocument(entry._id);
}

export function registerClassSheetTests(quench) {
  quench.registerBatch(
    `${MODULE_ID}.class-sheet`,
    ({ describe, it, assert }) => {
      describe("Class sheet manifesting section", () => {
        it("shows the linked manifester's progression, ability and talents", async () => {
          const vitalist = /** @type {any} */ (await packClass("vitalist"));
          try {
            await vitalist.sheet.render(/** @type {any} */ ({ force: true }));
            const section = await waitFor(() => /** @type {any} */ (vitalist.sheet.element)?.querySelector(".psionics-manifesting"));
            const text = section.textContent;
            assert.include(text, "Vitalist Manifesting");
            assert.include(text, "High");
            assert.include(text, pf1.config.abilities.wis);
            const before = section.previousElementSibling;
            assert.isTrue(before?.classList.contains("utility-buttons"), "directly under the Spellcasting block");
          }
          finally { await vitalist.sheet.close(); }
        });

        it("is absent from a class without a manifester", async () => {
          const soulknife = /** @type {any} */ (await packClass("soulknife"));
          try {
            await soulknife.sheet.render(/** @type {any} */ ({ force: true }));
            await new Promise((resolve) => globalThis.setTimeout(resolve, 500));
            assert.notExists(/** @type {any} */ (soulknife.sheet.element).querySelector(".psionics-manifesting"));
          }
          finally { await soulknife.sheet.close(); }
        });

        it("gives each manifester sources and a description whose table links resolve", async () => {
          const pack = classesPack();
          const manifesters = (await pack.getDocuments()).filter((d) => d.type === `${MODULE_ID}.manifester`);
          assert.isAbove(manifesters.length, 0);
          for (const manifester of manifesters) {
            assert.isAbove(manifester.system.sources.length, 0, `${manifester.name} has sources`);
            const text = manifester.system.description.value;
            assert.include(text, "Power Points/Day", manifester.name);
            const uuids = [...text.matchAll(/@UUID\[([^\]]+)\]/g)].map((m) => m[1]);
            for (const uuid of uuids) assert.exists(await fromUuid(uuid), `${manifester.name} links ${uuid}`);
          }
        });

        it("shows the description and table links on the manifester sheet", async () => {
          const manifester = /** @type {any} */ ((await classesPack().getDocuments()).find((d) => d.name === "Vitalist Manifesting"));
          try {
            await manifester.sheet.render(/** @type {any} */ ({ force: true }));
            const description = await waitFor(() => /** @type {any} */ (manifester.sheet.element)?.querySelector(".tab.description .description-body"));
            await waitFor(() => description.querySelector("a.content-link"));
            assert.include(description.textContent, "Power Points/Day");
            assert.include([...description.querySelectorAll("a.content-link")].map((a) => a.textContent.trim()), "Table: Vitalist");
          }
          finally { await manifester.sheet.close(); }
        });

        it("keeps each manifester in its class's folder", async () => {
          const pack = classesPack();
          const index = await pack.getIndex({ fields: ["system.class"] });
          const manifesters = index.filter((e) => e.type === `${MODULE_ID}.manifester`);
          assert.isAbove(manifesters.length, 0);
          for (const entry of manifesters) {
            const folder = pack.folders.get(entry.folder);
            assert.exists(folder, `${entry.name} has a folder`);
            assert.strictEqual(entry.name, `${folder.name} Manifesting`);
          }
        });
      });
    },
    { displayName: "PF1 Psionics: class sheet" },
  );
}
