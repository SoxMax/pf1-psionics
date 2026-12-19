#!/usr/bin/env node
/**
 * One-shot 0.x -> 1.0 (PF1 v12) conversion of packs-source/, in place.
 *
 * Usage: node tools/convert/run.mjs [--dry-run]
 *
 * - Converts every YAML document with `convertDocument` (transforms.mjs).
 * - Normalizes class tags to `createTag(<class name>)` (PF1 sanitizes tags on edit, so a tag like
 *   `psychic-warrior` would lose its hyphen and break links) and rewrites power `learnedAt.class`
 *   keys the same way (`psychic warrior` -> `psychicWarrior`).
 * - Writes one manifester item per manifesting class into a new `classes/manifesters.<id>/` folder
 *   and links it from the class with a level 1 `links.supplements` entry, so PF1 creates it (with
 *   `system.class` set to the class tag) when the class is added to an actor.
 * - Prints warnings grouped by kind. They need a review pass; the script does not fix content.
 *
 * Refuses to run when the manifesters folder already exists: the input must be 0.x data.
 * `--dry-run` converts in memory and prints the warnings without writing anything.
 */
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import yaml from "js-yaml";
import { convertDocument, createTag, manifesterForClass, stableId } from "./transforms.mjs";

const rootDir = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const PACK_SRC = path.join(rootDir, "packs-source");
const MANIFESTER_FOLDER_ID = stableId("pf1-psionics.classes.manifesters");
const MANIFESTER_FOLDER = path.join(PACK_SRC, "classes", `manifesters.${MANIFESTER_FOLDER_ID}`);
const CORE_VERSION = "14.371";

const dryRun = process.argv.includes("--dry-run");

/** Same YAML style as tools/packs.mjs extract (js-yaml, sorted keys) */
const dump = (doc) => yaml.dump(doc, { sortKeys: true });

/** Slug for filenames, same as tools/packs.mjs `sluggify` */
const sluggify = (name) => name.toLowerCase().replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").replace(/-+/g, "-");

/**
 * @param {string} dir
 * @returns {string[]} Every .yaml file below `dir`, sorted
 */
function listYaml(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listYaml(file));
    else if (file.endsWith(".yaml")) files.push(file);
  }
  return files;
}

/**
 * Power `learnedAt.class` keys -> class tags. Two keys that land on the same tag keep the lower level.
 * @param {any} system Converted power system data (mutated)
 * @param {(kind: string, detail: string) => void} warn
 */
function normalizeLearnedAt(system, warn) {
  const learned = system.learnedAt?.class;
  if (!learned) return;
  const result = {};
  for (const [key, level] of Object.entries(learned)) {
    const tag = createTag(key);
    if (!tag) {
      warn("learned-at-key", `"${key}" has no tag form; dropped`);
      continue;
    }
    result[tag] = tag in result ? Math.min(result[tag], level) : level;
  }
  system.learnedAt.class = result;
}

if (fs.existsSync(MANIFESTER_FOLDER)) {
  console.error(`${path.relative(rootDir, MANIFESTER_FOLDER)} exists: packs-source is already converted.`);
  process.exit(1);
}

const entries = listYaml(PACK_SRC).map((file) => ({
  file,
  pack: path.relative(PACK_SRC, file).split(path.sep)[0],
  doc: /** @type {any} */ (yaml.load(fs.readFileSync(file, "utf8"))),
}));

/** @type {Record<string, string>} */
const buffUuidsByName = {};
for (const { pack, doc } of entries) {
  if (pack === "buffs" && doc.type === "buff") buffUuidsByName[doc.name] = `Compendium.pf1-psionics.buffs.Item.${doc._id}`;
}
const ctx = { buffUuidsByName };

const warnings = [];
const tagRenames = [];
const manifesters = [];
let written = 0;

for (const entry of entries) {
  const { doc: original } = entry;
  const result = convertDocument(original, ctx);
  const doc = result.doc;
  warnings.push(...result.warnings);
  const warn = (kind, detail) => warnings.push(`${kind}: ${doc.name}: ${detail}`);

  if (doc.type === "pf1-psionics.power") normalizeLearnedAt(doc.system, warn);

  if (doc.type === "class") {
    const tag = createTag(doc.name);
    if (doc.system.tag !== tag) tagRenames.push(`${doc.name}: ${doc.system.tag} -> ${tag}`);
    doc.system.tag = tag;

    // manifesterForClass reads the 0.x `manifesting` block, so give it the original with the new tag
    const manifester = manifesterForClass({ ...original, system: { ...original.system, tag } });
    if (manifester) {
      manifester._stats = { coreVersion: CORE_VERSION };
      manifester.folder = MANIFESTER_FOLDER_ID;
      manifesters.push(manifester);
      const uuid = `Compendium.pf1-psionics.classes.Item.${manifester._id}`;
      doc.system.links ??= {};
      doc.system.links.supplements ??= [];
      if (!doc.system.links.supplements.some((link) => link.uuid === uuid)) {
        doc.system.links.supplements.push({ level: 1, uuid });
      }
    }
  }

  const text = dump(doc);
  if (!dryRun && text !== fs.readFileSync(entry.file, "utf8")) {
    fs.writeFileSync(entry.file, text);
    written++;
  }
}

if (!dryRun && manifesters.length) {
  fs.mkdirSync(MANIFESTER_FOLDER, { recursive: true });
  const folder = {
    _id: MANIFESTER_FOLDER_ID,
    _key: `!folders!${MANIFESTER_FOLDER_ID}`,
    _stats: { coreVersion: CORE_VERSION },
    name: "Manifesters",
    sorting: "a",
    type: "Item",
  };
  fs.writeFileSync(path.join(MANIFESTER_FOLDER, "_Folder.yaml"), dump(folder));
  for (const manifester of manifesters) {
    fs.writeFileSync(path.join(MANIFESTER_FOLDER, `${sluggify(manifester.name)}.${manifester._id}.yaml`), dump(manifester));
  }
}

// Report
const byKind = new Map();
for (const warning of warnings) {
  const kind = warning.slice(0, warning.indexOf(":"));
  if (!byKind.has(kind)) byKind.set(kind, []);
  byKind.get(kind).push(warning.slice(kind.length + 2));
}
console.log(`${dryRun ? "[dry run] " : ""}${entries.length} documents, ${written} files rewritten, ${manifesters.length} manifesters`);
console.log(`class tag renames: ${tagRenames.length ? tagRenames.join("; ") : "none"}`);
console.log(`manifesters: ${manifesters.map((m) => `${m.system.class}/${m.system.progression}/${m.system.ability}`).join(", ")}`);
for (const [kind, list] of [...byKind.entries()].sort()) {
  console.log(`\n-- ${kind} (${list.length})`);
  for (const line of list) console.log(`   ${line}`);
}
