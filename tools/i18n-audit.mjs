#!/usr/bin/env node
/**
 * i18n audit.
 *  - `PF1.*` keys used in scripts/ and templates/ must exist in the PF1 system's lang/en.json.
 *  - `PF1-Psionics.*` keys used must exist in lang/en.json, and keys in lang/en.json that nothing
 *    references (scripts, templates, packs-source, test) are reported as unused.
 *
 * Usage: node tools/i18n-audit.mjs [--prune]   (--prune deletes unused keys from lang/en.json)
 * Env:   PF1_LANG overrides the PF1 lang file path.
 * Dynamic keys (template literals like `PF1-Psionics.Discipline.${id}`) count as a prefix that
 * keeps every key beginning with the part before `${`.
 * Exits 1 when a used key is missing.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PF1_LANG = process.env.PF1_LANG ?? path.resolve(ROOT, "../../systems/pf1/lang/en.json");
const OWN_LANG = path.join(ROOT, "lang/en.json");
const PRUNE = process.argv.includes("--prune");

/** @returns {string[]} every file under dir with one of the extensions */
function walk(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, exts));
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(full);
  }
  return out;
}

/** Flatten nested lang JSON into dotted keys. */
function flatten(obj, prefix = "", out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object") flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

const read = (files) => files.map((f) => fs.readFileSync(f, "utf8")).join("\n");
const KEY = /\b(PF1(?:-Psionics)?\.[A-Za-z0-9_.${}@-]*[A-Za-z0-9_}])/g;

/** @returns {{exact: Set<string>, prefixes: Set<string>}} keys and dynamic prefixes found in text */
function collect(text, root) {
  const exact = new Set();
  const prefixes = new Set();
  for (const [, raw] of text.matchAll(KEY)) {
    if (!raw.startsWith(`${root}.`)) continue;
    const dynamic = raw.indexOf("${");
    if (dynamic >= 0) prefixes.add(raw.slice(0, dynamic));
    else exact.add(raw);
  }
  return { exact, prefixes };
}

const codeFiles = [...walk(path.join(ROOT, "scripts"), [".mjs"]), ...walk(path.join(ROOT, "templates"), [".hbs", ".html"])];
const codeText = read(codeFiles);
const allText = [codeText, read(walk(path.join(ROOT, "packs-source"), [".yaml"])), read(walk(path.join(ROOT, "test"), [".mjs"]))].join("\n");

const pf1Lang = flatten(JSON.parse(fs.readFileSync(PF1_LANG, "utf8")));
const ownRaw = JSON.parse(fs.readFileSync(OWN_LANG, "utf8"));
const ownLang = flatten(ownRaw);

// PF1 keys: a key is also valid when it is a namespace (object) in the lang file
const pf1Used = collect(codeText, "PF1").exact;
const pf1Missing = [...pf1Used].filter((k) => !(k in pf1Lang) && !Object.keys(pf1Lang).some((l) => l.startsWith(`${k}.`)));

// Own keys. Lang flattening may use either nested JSON or flat dotted keys; flatten handles both.
const ownCode = collect(codeText, "PF1-Psionics");
const ownAll = collect(allText, "PF1-Psionics");
const ownMissing = [...ownCode.exact].filter((k) => !(k in ownLang) && !Object.keys(ownLang).some((l) => l.startsWith(`${k}.`)));
const unused = Object.keys(ownLang).filter((k) => {
  if (k.startsWith("TYPES.")) return false; // Foundry resolves document type labels itself
  if (ownAll.exact.has(k)) return false;
  if ([...ownAll.prefixes].some((p) => k.startsWith(p))) return false;
  // a used namespace key keeps its children
  return ![...ownAll.exact].some((u) => k.startsWith(`${u}.`));
});

console.log(`PF1.* keys used: ${pf1Used.size}, missing from the system lang: ${pf1Missing.length}`);
for (const k of pf1Missing) console.log(`  MISSING ${k}`);
console.log(`PF1-Psionics.* keys used: ${ownCode.exact.size} (+${ownCode.prefixes.size} dynamic prefixes), missing from lang/en.json: ${ownMissing.length}`);
for (const k of ownMissing) console.log(`  MISSING ${k}`);
console.log(`lang/en.json keys: ${Object.keys(ownLang).length}, unused: ${unused.length}`);
for (const k of unused) console.log(`  UNUSED ${k}`);

if (PRUNE && unused.length) {
  const keep = (obj, prefix) => {
    const result = {};
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === "object") {
        const child = keep(v, key);
        if (Object.keys(child).length) result[k] = child;
      }
      else if (!unused.includes(key)) result[k] = v;
    }
    return result;
  };
  fs.writeFileSync(OWN_LANG, `${JSON.stringify(keep(ownRaw, ""), null, 2)}\n`);
  console.log(`Pruned ${unused.length} keys from lang/en.json`);
}

process.exit(pf1Missing.length || ownMissing.length ? 1 : 0);
