#!/usr/bin/env node
/**
 * Extract the PF1 system source from its bundled source map.
 * Usage: node tools/extract-pf1-source.mjs [outDir]   (default /tmp/pf1src)
 */
import fs from "node:fs";
import path from "node:path";

const MAP = "/home/cobrien/Applications/Foundry/v14/userdata/Data/systems/pf1/pf1.mjs.map";
const outDir = path.resolve(process.argv[2] ?? "/tmp/pf1src");

const map = JSON.parse(fs.readFileSync(MAP, "utf8"));
let count = 0;
map.sources.forEach((source, i) => {
  const content = map.sourcesContent?.[i];
  if (content == null) return;
  // Strip leading "../" segments and any scheme so output stays under outDir.
  const relative = source.replace(/^[a-z-]+:\/\//, "").replace(/^(\.\.\/)+/, "").replace(/^\/+/, "");
  const target = path.join(outDir, relative);
  if (!target.startsWith(outDir)) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  count++;
});
console.log(`Wrote ${count} files to ${outDir}`);
