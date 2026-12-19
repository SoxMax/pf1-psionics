#!/usr/bin/env node
/**
 * Extract the PF1 system source from its bundled source map.
 * Usage: node tools/extract-pf1-source.mjs [outDir]   (default /tmp/pf1src)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Module root is <Data>/modules/pf1-psionics; the PF1 system sits in <Data>/systems/pf1.
// Override with PF1_SOURCE_MAP when the module lives elsewhere.
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAP = process.env.PF1_SOURCE_MAP ?? path.resolve(MODULE_ROOT, "../../systems/pf1/pf1.mjs.map");
const outDir = path.resolve(process.argv[2] ?? "/tmp/pf1src");

const map = JSON.parse(fs.readFileSync(MAP, "utf8"));
let count = 0;
map.sources.forEach((source, i) => {
  const content = map.sourcesContent?.[i];
  if (content == null) return;
  // Strip leading "../" segments and any scheme so output stays under outDir.
  const relative = source.replace(/^[a-z-]+:\/\//, "").replace(/^(\.\.\/)+/, "").replace(/^\/+/, "");
  const target = path.join(outDir, relative);
  if (path.relative(outDir, target).startsWith("..")) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  count++;
});
console.log(`Wrote ${count} files to ${outDir}`);
