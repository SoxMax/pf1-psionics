/**
 * Common utilities for web scraping from metzo.miraheze.org, shared by every scraper.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, URL } from "node:url";
import { dirname, join } from "node:path";
import fs from "node:fs";
import yaml from "js-yaml";

const execFileAsync = promisify(execFile);

const WIKI_HOST = "https://metzo.miraheze.org";
const WIKI_BASE = `${WIKI_HOST}/wiki/`;

/** Wait before every wiki request, to be nice to the server */
const REQUEST_DELAY_MS = 1000;

/**
 * Get paths relative to the scrapers directory
 *
 * @param {string} scriptUrl - import.meta.url from the calling script
 * @returns {object} Object containing __filename, __dirname, TOOLS_DIR, and dataDir
 */
export function getScraperPaths(scriptUrl) {
  const __filename = fileURLToPath(scriptUrl);
  const __dirname = dirname(__filename);
  const TOOLS_DIR = dirname(__dirname);

  return {
    __filename,
    __dirname,
    TOOLS_DIR,
    dataDir: join(TOOLS_DIR, "data")
  };
}

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "\u2014", ndash: "\u2013", hellip: "\u2026",
};

/**
 * Decode HTML entities, each one once: named ones in NAMED_ENTITIES and numeric ones
 * (`&#8212;`, `&#x2014;`). `&amp;lt;` stays `&lt;`. Unknown entities are left as they are.
 *
 * @param {string} text - Text containing HTML entities
 * @returns {string} - Decoded text
 */
export function decodeHTMLEntities(text) {
  if (!text) return text;

  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (entity, code) => {
    if (code[0] !== "#") return NAMED_ENTITIES[code.toLowerCase()] ?? entity;
    const isHex = code[1] === "x" || code[1] === "X";
    const codePoint = isHex ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    const isValid = codePoint <= 0x10ffff;
    return isValid ? String.fromCodePoint(codePoint) : entity;
  });
}

/**
 * Fetch the rendered HTML of a page with curl (follows redirects, fails on HTTP errors).
 * Waits REQUEST_DELAY_MS first, so callers never need their own delay.
 *
 * @param {string} url - URL to fetch
 * @returns {Promise<string>} - HTML content
 */
export async function fetchHTML(url) {
  await sleep(REQUEST_DELAY_MS);

  // Decode then re-encode the path, so names with accents work whether or not they come encoded
  const urlObj = new URL(url);
  const decodedPath = decodeURIComponent(urlObj.pathname);
  const encodedPath = decodedPath.split("/").map(encodeURIComponent).join("/");
  const encodedUrl = `${urlObj.protocol}//${urlObj.host}${encodedPath}${urlObj.search}`;

  try {
    // execFile: no shell, so the URL is never interpreted by one
    const { stdout } = await execFileAsync("curl", ["-sSfL", encodedUrl], { maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    const reason = error.stderr?.trim() || error.message;
    throw new Error(`Failed to fetch ${url}: ${reason}`);
  }
}

/**
 * Extract text from an infobox data field
 * Handles both <div class="pi-data-value"> and <td> formats
 *
 * @param {string} html - HTML content
 * @param {string} fieldName - Name of the data-source field
 * @returns {string|null} - Extracted and decoded text, or null if not found
 */
export function extractInfoboxData(html, fieldName) {
  // Try div format first (for fields like discipline, display, etc.)
  let regex = new RegExp(`data-source="${fieldName}"[^>]*>[\\s\\S]*?<div class="pi-data-value[^"]*">([\\s\\S]*?)<\\/div>`, "i");
  let match = html.match(regex);

  // Try td format (for fields like range, duration, target in horizontal tables)
  if (!match) {
    regex = new RegExp(`<td[^>]*data-source="${fieldName}"[^>]*>([\\s\\S]*?)<\\/td>`, "i");
    match = html.match(regex);
  }

  if (match) {
    const text = match[1]
      .replace(/<[^>]+>/g, "") // Strip HTML tags
      .trim();
    return decodeHTMLEntities(text);
  }
  return null;
}

/**
 * Text of an infobox table cell (`<td data-source="bab">`), or null. Use it for table-style
 * infobox rows: their header cell shares the data-source attribute, and `extractInfoboxData` tries
 * the `<div>` row form first, which can run past the header to another row's value.
 *
 * @param {string} html - Page HTML
 * @param {string} key - data-source value
 * @returns {string | null}
 */
export function extractInfoboxCell(html, key) {
  const match = html.match(new RegExp(`<td[^>]*data-source="${key}"[^>]*>([\\s\\S]*?)</td>`, "i"));
  return match ? decodeHTMLEntities(match[1].replace(/<[^>]+>/g, "")).trim() : null;
}

/**
 * Extract title from infobox or page heading
 *
 * @param {string} html - HTML content
 * @returns {string|null} - Extracted and decoded title, or null if not found
 */
export function extractTitle(html) {
  // Try infobox title first
  const infoboxTitleMatch = html.match(/<h2[^>]*class="pi-item[^"]*pi-title"[^>]*data-source="name">([^<]+)<\/h2>/);
  if (infoboxTitleMatch) {
    return decodeHTMLEntities(infoboxTitleMatch[1].trim());
  }

  // Fall back to page title
  const h1TitleMatch = html.match(/<span class="mw-page-title-main">([^<]+)<\/span>/);
  if (h1TitleMatch) {
    return decodeHTMLEntities(h1TitleMatch[1].trim());
  }

  return null;
}

// ---------------------------------------------------------------------------
// Tags and ids
// ---------------------------------------------------------------------------

/**
 * Same result as PF1 v12 `pf1.utils.createTag(str)` with default options (utils/lib.mjs).
 * Use it for every tag, never `sluggify`: PF1 strips hyphens on edit, which breaks links.
 *
 * @param {string} str
 * @returns {string}
 */
export function createTag(str) {
  if (typeof str !== "string") return "";

  str = str
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .replaceAll(/[^a-zA-Z0-9_\s]/g, "")
    .trim();
  str = str.replace(/^\d+/, "");
  if (!str) return "";

  // Already looks like a tag
  if (/^[a-z][A-Za-z0-9_]+$/.test(str)) return str;

  return str
    .split(/\s+/)
    .map((word, index) => {
      word = word.toLowerCase();
      if (index > 0) return word.slice(0, 1).toUpperCase() + word.slice(1);
      return word;
    })
    .join("");
}

const ID_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/**
 * Deterministic alphanumeric id from a seed string, so a rescrape gives the same ids.
 *
 * @param {string} seed
 * @param {number} [length=16]
 * @returns {string}
 */
export function stableId(seed, length = 16) {
  const hash = createHash("sha256").update(seed).digest();
  let id = "";
  for (let i = 0; i < length; i++) id += ID_CHARS[hash[i] % ID_CHARS.length];
  return id;
}

/** Foundry core version stamped on scraped documents (`_stats.coreVersion`) */
export const CORE_VERSION = "14.371";

/** Module root (packs-source/ lives here) */
const MODULE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Find existing YAML file for an item by name (and, for class abilities, by class association)
 * @param {object} item - Item object
 * @param {string} packsSourceDir - Path to packs-source directory
 * @returns {string|null} - Full path to existing YAML file, or null if not found
 */
function findExistingItemFile(item, packsSourceDir) {
  if (!fs.existsSync(packsSourceDir)) {
    return null;
  }

  const slug = sluggify(item.name);
  const files = fs.readdirSync(packsSourceDir);

  // Look for files matching the pattern: slug.*.(yaml|yml)
  const regex = new RegExp(`^${slug}\\..*\\.(yaml|yml)$`, "i");
  const matchingFiles = files.filter(file => regex.test(file));

  if (matchingFiles.length === 0) {
    return null;
  }

  // If only one match, return it immediately
  if (matchingFiles.length === 1) {
    return join(packsSourceDir, matchingFiles[0]);
  }

  // Multiple matches found - need to disambiguate for class abilities
  // Check if this item has class associations (class abilities)
  if (item.system?.associations?.classes) {
    const targetClass = item.system.associations.classes[0];

    for (const file of matchingFiles) {
      try {
        const filepath = join(packsSourceDir, file);
        const content = fs.readFileSync(filepath, "utf8");
        const existingItem = yaml.load(content);

        // Check if class association matches
        if (existingItem.system?.associations?.classes?.[0] === targetClass) {
          return filepath;
        }
      } catch (error) {
        console.warn(`  ⚠ skipping unreadable ${join(packsSourceDir, file)}: ${error.message}`);
      }
    }

    // No match found with the same class - this is a new ability with same name
    return null;
  }

  console.warn(`  ⚠️  ${matchingFiles.length} files match "${item.name}" in ${packsSourceDir}; updating ${matchingFiles[0]}`);
  return join(packsSourceDir, matchingFiles[0]);
}

/**
 * Find or create folder directory with name.id format
 * @param {string} baseDir - Base directory (e.g., packs-source/powers)
 * @param {string} folderName - Display name for the folder
 * @param {string} type - Foundry document type (e.g., 'Item')
 * @param {Set<string>} existingIds - Set of existing IDs to avoid collisions
 * @param {string | null} [parentFolderId] - Folder id of the parent, for a nested folder
 * @returns {object} - { path: folder directory path, folderId: folder ID }
 */
function ensureFolderDirectory(baseDir, folderName, type, existingIds, parentFolderId = null) {
  const slug = sluggify(folderName);

  // Check if a folder directory already exists with this name
  if (fs.existsSync(baseDir)) {
    const entries = fs.readdirSync(baseDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.startsWith(`${slug}.`)) {
        // Found existing folder directory - check for _Folder.yml
        const folderPath = join(baseDir, entry.name);
        const folderMetadataPath = join(folderPath, "_Folder.yaml");

        if (fs.existsSync(folderMetadataPath)) {
          try {
            const content = fs.readFileSync(folderMetadataPath, "utf8");
            const folderData = yaml.load(content);
            return { path: folderPath, folderId: folderData._id };
          } catch (error) {
            console.warn(`  ⚠ unreadable ${folderMetadataPath}, creating a new folder: ${error.message}`);
          }
        }
      }
    }
  }

  // Create new folder
  const folderId = generateFoundryId(existingIds);
  existingIds.add(folderId);

  const folderDirName = `${slug}.${folderId}`;
  const folderPath = join(baseDir, folderDirName);

  // Create directory
  if (!fs.existsSync(folderPath)) {
    fs.mkdirSync(folderPath, { recursive: true });
  }

  // Create _Folder.yml metadata
  const folderData = {
    _id: folderId,
    name: folderName,
    type: type,
    sorting: "a",
    _key: `!folders!${folderId}`,
    _stats: { coreVersion: CORE_VERSION }
  };
  if (parentFolderId) folderData.folder = parentFolderId;

  const yamlContent = yaml.dump(folderData, {
    sortKeys: true,
    lineWidth: -1
  });

  const folderMetadataPath = join(folderPath, "_Folder.yaml");
  fs.writeFileSync(folderMetadataPath, yamlContent, "utf8");

  return { path: folderPath, folderId };
}

/**
 * Write items with deduplication (preserves existing IDs)
 *
 * This function handles writing items to YAML files with automatic deduplication:
 * - Existing items (matched by name) have their IDs preserved and content updated
 * - New items get fresh IDs generated
 * - Supports optional subdirectory organization (e.g., powers by discipline)
 *
 * @param {string} packName - Name of the pack (e.g., 'classes', 'feats', 'powers')
 * @param {Array} items - Array of items to write
 * @param {string} rootDir - Root directory path
 * @param {object} options - Optional configuration
 * @param {(item: object) => string | string[] | undefined} [options.getSubdirectoryName] - Folder name for an
 *   item (e.g. its discipline), a list of names for nested folders (`['Xeph', 'Alternate']`), or
 *   nothing to write it at the pack root
 * @returns {object} - Stats object with written, updated, skipped, errors
 */
export function writeItemsWithDeduplication(packName, items, rootDir, options = {}) {
  const basePacksDir = join(rootDir, "packs-source", packName);

  // Ensure base directory exists
  if (!fs.existsSync(basePacksDir)) {
    fs.mkdirSync(basePacksDir, { recursive: true });
  }

  const stats = {
    written: 0,
    updated: 0,
    skipped: 0,
    errors: []
  };

  // Collect existing IDs to prevent collisions (scan all subdirectories)
  const existingIds = new Set();
  if (fs.existsSync(basePacksDir)) {
    const scanDirectory = (dir) => {
      const items = fs.readdirSync(dir, { withFileTypes: true });
      for (const item of items) {
        if (item.isDirectory()) {
          // Recursively scan subdirectories
          scanDirectory(join(dir, item.name));
        } else if (item.name.endsWith(".yaml") || item.name.endsWith(".yml")) {
          const match = item.name.match(/\.([a-zA-Z0-9]{16})\.(yaml|yml)$/);
          if (match) {
            existingIds.add(match[1]);
          }
        }
      }
    };
    scanDirectory(basePacksDir);
  }

  for (const item of items) {
    try {
      // Determine target directory (with optional subdirectory)
      let targetDir = basePacksDir;
      let folderId = null;

      const folderNames = [options.getSubdirectoryName?.(item) ?? []].flat().filter(Boolean);
      for (const folderName of folderNames) {
        const folderInfo = ensureFolderDirectory(targetDir, folderName, "Item", existingIds, folderId);
        targetDir = folderInfo.path;
        folderId = folderInfo.folderId;
      }

      // Check if a YAML file already exists for this item
      const existingFile = findExistingItemFile(item, targetDir);

      if (existingFile) {
        // Read existing YAML to preserve the ID
        const existingContent = fs.readFileSync(existingFile, "utf8");
        const existingItem = yaml.load(existingContent);

        // Preserve the existing ID
        item._id = existingItem._id;
        stats.updated++;

        const displayPath = folderNames.length ? `${item.name} (${folderNames.join("/")})` : item.name;
        console.log(`  📝 Updating: ${displayPath}`);
      } else {
        // Keep an id the scraper chose on purpose (class links and manifester ids derive from it),
        // otherwise generate a new Foundry-compatible ID
        const hasValidId = /^[A-Za-z0-9]{16}$/.test(item._id ?? "");
        const idIsTaken = hasValidId && existingIds.has(item._id);
        if (idIsTaken) {
          console.warn(`  ⚠️  Preset id ${item._id} for "${item.name}" collides with an existing id; generating a new one`);
        }
        item._id = hasValidId && !idIsTaken ? item._id : generateFoundryId(existingIds);
        existingIds.add(item._id);
        stats.written++;

        const displayPath = folderNames.length ? `${item.name} (${folderNames.join("/")})` : item.name;
        console.log(`  ✨ Creating: ${displayPath}`);
      }

      // Add required Foundry fields
      item._key = `!items!${item._id}`;
      item._stats = { coreVersion: CORE_VERSION };

      // Set folder reference if item is in a subdirectory
      if (folderId) {
        item.folder = folderId;
      }

      // Write YAML file with .yaml extension
      const slug = sluggify(item.name);
      const filename = `${slug}.${item._id}.yaml`;
      const filepath = join(targetDir, filename);

      const yamlContent = yaml.dump(item, {
        sortKeys: true,
        lineWidth: -1
      });

      fs.writeFileSync(filepath, yamlContent, "utf8");
    } catch (error) {
      stats.errors.push({ item: item.name, error: error.message });
      stats.skipped++;
      console.error(`  ✗ Error writing ${item.name}: ${error.message}`);
    }
  }

  return stats;
}

/**
 * Sluggify a string for use in filenames
 * @param {string} name - The string to sluggify
 * @returns {string} Sluggified string
 */
export function sluggify(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-+/g, "-");
}

/**
 * Generate a Foundry VTT-compatible random ID
 * Format: 16-character alphanumeric string (a-zA-Z0-9)
 * @param {Set<string>} existingIds - Optional set of existing IDs to avoid collisions
 * @returns {string} Random ID
 */
export function generateFoundryId(existingIds = null) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  let attempts = 0;
  const maxAttempts = 100;

  do {
    id = "";
    for (let i = 0; i < 16; i++) {
      id += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    attempts++;

    if (attempts >= maxAttempts) {
      throw new Error("Failed to generate unique ID after 100 attempts");
    }
  } while (existingIds && existingIds.has(id));

  return id;
}

/** Wiki pages in the site navigation, which every page links to; never category members */
const SITE_NAVIGATION_PAGES = new Set([
  "Library_of_Metzofitz", "Publisher", "Publication", "Rules", "Race", "Trait", "Class", "Archetype",
  "Prestige_Class", "Feat", "Mythic_Path", "Equipment", "Magic_Items", "Psionic_Items", "Deity", "Spell",
  "Sphere", "Power", "Martial_Ability", "Veil", "Affliction", "Monster",
]);

/** Wiki namespaces: "Category:...", "Special:...", "Talk:...", "Library_of_Metzofitz:About", ... */
const NAMESPACE_PAGE = /^(?:Category|Special|File|Template|Help|MediaWiki|User|Talk|Library_of_Metzofitz|[A-Za-z_]+_talk):/i;

/**
 * Names of the wiki pages a category page links to, without the site navigation, other
 * namespaces and links with a query (edit, history, oldid). Callers still check each page's
 * content (feats and races drop pages that are not psionic feats or races).
 *
 * @param {string} html - HTML content
 * @returns {string[]} - Sorted, decoded page names ("Power_Leech")
 */
export function extractCategoryLinks(html) {
  const links = new Set();
  const linkRegex = /<a href="\/wiki\/([^"]+)"[^>]*>([^<]+)<\/a>/g;
  for (const match of html.matchAll(linkRegex)) {
    const pageName = match[1];
    const isNavigation = SITE_NAVIGATION_PAGES.has(pageName);
    const isNamespace = NAMESPACE_PAGE.test(pageName);
    const hasQuery = pageName.includes("?");
    if (isNavigation || isNamespace || hasQuery) continue;
    links.add(decodeURIComponent(pageName));
  }
  return Array.from(links).sort();
}

/**
 * URLs of every page in a wiki category, following its "next page" links.
 *
 * @param {string} categoryUrl - e.g. https://metzo.miraheze.org/wiki/Category:Dreamscarred_Press_powers
 * @returns {Promise<string[]>}
 */
export async function collectCategoryUrls(categoryUrl) {
  const categoryName = categoryUrl.match(/\/Category:([^?&#\s]+)/)?.[1];
  if (!categoryName) throw new Error(`Not a category URL: ${categoryUrl}`);
  const escapedName = categoryName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const nextPageRegex = new RegExp(`<a href="(/wiki/Category:${escapedName}[^"]*)"[^>]*>next page</a>`, "i");

  const pageNames = new Set();
  let pageUrl = categoryUrl;
  for (let page = 1; pageUrl; page++) {
    console.log(`Category page ${page}: ${pageUrl}`);
    const html = await fetchHTML(pageUrl);
    const names = extractCategoryLinks(html);
    console.log(`  Found ${names.length} pages`);
    for (const name of names) pageNames.add(name);

    const nextHref = html.match(nextPageRegex)?.[1];
    pageUrl = nextHref ? WIKI_HOST + decodeHTMLEntities(nextHref) : null;
  }
  console.log(`Total pages found: ${pageNames.size}\n`);
  return [...pageNames].sort().map(name => WIKI_BASE + name);
}

/**
 * Page URLs from a scraper's command line: page URLs, `--list <file>` (one URL per line, `#`
 * comments) or, when neither is given, every page of `--category <url>` / the default category.
 *
 * @param {string[]} args - process.argv.slice(2)
 * @param {string} defaultCategoryUrl
 * @returns {Promise<string[]>}
 */
export async function urlsFromArgs(args, defaultCategoryUrl) {
  const urls = [];
  let categoryUrl = defaultCategoryUrl;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--category" || arg === "--list") {
      const value = args[++i];
      if (!value) throw new Error(`${arg} needs a value`);
      if (arg === "--category") categoryUrl = value;
      else urls.push(...readUrlList(value));
    } else if (arg.startsWith("http")) {
      urls.push(arg);
    } else {
      throw new Error(`Unknown argument "${arg}": expected a page URL, --list <file> or --category <url>`);
    }
  }
  if (urls.length > 0) return urls;
  console.log(`No URLs given: scraping every page of ${categoryUrl}\n`);
  return collectCategoryUrls(categoryUrl);
}

/**
 * URLs from a list file: one per line, blank lines and `#` comments ignored.
 *
 * @param {string} file
 * @returns {string[]}
 */
function readUrlList(file) {
  return fs.readFileSync(file, "utf8")
    .split("\n")
    .map(line => line.trim())
    .filter(line => line && !line.startsWith("#"));
}

/**
 * Valid psionic source books (not Path of War, Akashic, ...), matched as substrings of a source
 * or category name: "Psionics Augmented" covers every Psionics Augmented book.
 */
const PSIONIC_SOURCES = [
  "Psionics Unleashed",
  "Psionics Expanded",
  "Ultimate Psionics",
  "Psionics Augmented",
  "Psionic Bestiary",
  "Psionics Embodied",
  "Psionic Items of Legend",
  "Seventh Path",
  "Psionic Power Cards",
  "Occult Compilation",
  "Lords of the Night",
];

/**
 * Whether a source text or category name names a psionic book.
 *
 * @param {string | null | undefined} text - e.g. "Ultimate Psionics, pg. 23" or "Ultimate Psionics feats"
 * @returns {boolean}
 */
export function isPsionicSource(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return PSIONIC_SOURCES.some(source => lower.includes(source.toLowerCase()));
}

/**
 * Known source metadata for Dreamscarred Press publications.
 *
 * Loaded from tools/data/dsp-publications.json, which is the canonical reference
 * for every DSP psionic book cited by this module. To add or correct an entry,
 * edit the JSON file rather than this constant.
 *
 * Aliases (e.g. "Psionics Augmented: Soulknives 2" → "Psionics Augmented: Soulknives II")
 * are flattened into the lookup so legacy data with typo'd titles still resolves.
 */
const PUBLICATIONS_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "dsp-publications.json");
const PUBLICATIONS_DATA = JSON.parse(fs.readFileSync(PUBLICATIONS_PATH, "utf8"));

export const SOURCE_METADATA = (() => {
  const out = {};
  for (const entry of Object.values(PUBLICATIONS_DATA.publications)) {
    const metadata = { title: entry.title, release: entry.date ?? null, publisher: entry.publisher };
    out[entry.title] = metadata;
    for (const alias of entry.aliases ?? []) out[alias] = metadata;
  }
  return out;
})();

/**
 * Parse a single source text into a PF1 v12 source entry (models/components/source-model.mjs).
 * Aliased titles become the canonical one. `release` is the publication date from
 * dsp-publications.json; it and `pages` are left out when unknown (SourceModel string fields
 * reject blanks). There is no `date` field: PF1 drops unknown keys on load.
 *
 * @param {string} sourceText - Source text (e.g., "Ultimate Psionics, pgs. 69–72")
 * @returns {{title: string, pages?: string, publisher: string, release?: string}|null}
 */
export function parseSourceInfo(sourceText) {
  // Match pattern: "Book Name, pg(s). page-numbers"
  const match = sourceText.match(/^([^,]+?)(?:,\s*pgs?\.?\s*([\d–-]+))?$/);

  if (!match) return null;

  const rawTitle = match[1].trim();
  const pages = match[2] || "";
  const metadata = SOURCE_METADATA[rawTitle];
  if (!metadata) console.warn(`  ⚠ unknown source "${rawTitle}": add it to tools/data/dsp-publications.json`);

  const source = { title: metadata?.title ?? rawTitle, publisher: metadata?.publisher ?? "Dreamscarred Press" };
  if (pages) source.pages = pages;
  if (metadata?.release) source.release = metadata.release;
  return source;
}

/**
 * Parse sourcebook HTML into sources array with metadata
 * Format: "<i>Psionics Unleashed</i>, pgs. 106–107<br /><i>Ultimate Psionics</i>, pg. 196"
 *
 * @param {string} html - Raw HTML from sourcebook field
 * @returns {Array} - Array of source objects with title, pages, publisher, and date
 */
export function parseSourcebooks(html) {
  const sources = [];

  // Split by <br /> tags
  const sourceEntries = html.split(/<br\s*\/?>/i).filter(s => s.trim());

  for (const entry of sourceEntries) {
    // Remove HTML tags but preserve the text
    const cleanEntry = decodeHTMLEntities(entry.replace(/<[^>]+>/g, "")).trim();

    if (!cleanEntry) continue;

    const sourceInfo = parseSourceInfo(cleanEntry);
    if (sourceInfo) {
      sources.push(sourceInfo);
    }
  }

  return sources;
}

/**
 * Extract page categories from the categories section
 *
 * @param {string} html - HTML content
 * @returns {Array} - Array of category objects with slug and name
 */
export function extractPageCategories(html) {
  const categories = [];

  // Look for the categories section (mw-normal-catlinks)
  const categoryMatch = html.match(/<div id="mw-normal-catlinks"[^>]*>([\s\S]*?)<\/div>/);
  if (!categoryMatch) {
    return categories;
  }

  // Extract category links
  const linkRegex = /<a[^>]*href="\/wiki\/Category:([^"]+)"[^>]*>([^<]+)<\/a>/g;
  let match;

  while ((match = linkRegex.exec(categoryMatch[1])) !== null) {
    const slug = decodeURIComponent(match[1].replace(/_/g, " "));
    const name = decodeHTMLEntities(match[2]);
    categories.push({ slug, name });
  }

  return categories;
}

/**
 * Extract and clean description content from wiki page HTML
 * Preserves HTML formatting while removing wiki-specific markup
 *
 * @param {string} html - Full HTML content of the page
 * @returns {string} - Cleaned HTML description or empty string if not found
 */
export function extractDescription(html) {
  // Find where content starts
  // Powers have infoboxes (</aside>), feats don't
  let contentStart = html.indexOf("</aside>");

  if (contentStart === -1) {
    // No infobox - look for mw-parser-output div (common for feat pages)
    const parserOutputStart = html.indexOf('<div class="mw-content-ltr mw-parser-output"');
    if (parserOutputStart === -1) {
      return "";
    }
    // Find where the content actually starts (after the opening tag)
    contentStart = html.indexOf(">", parserOutputStart) + 1;
  }

  // Find where content ends using multiple fallback strategies
  let contentEnd = html.indexOf("<hr />", contentStart);

  const notesSection = html.indexOf('id="Notes"', contentStart);
  if (notesSection > -1 && (contentEnd === -1 || notesSection < contentEnd)) {
    contentEnd = html.lastIndexOf('<div class="mw-heading', notesSection);
  }

  if (contentEnd === -1) {
    contentEnd = html.indexOf("<!-- NewPP limit report", contentStart);
  }

  if (contentEnd === -1) {
    const footerStart = html.indexOf("<footer", contentStart);
    const navStart = html.indexOf("<nav", contentStart);
    if (footerStart > -1) contentEnd = footerStart;
    if (navStart > -1 && (contentEnd === -1 || navStart < contentEnd)) contentEnd = navStart;
  }

  // Look for printfooter or catlinks (common end markers on wiki pages)
  if (contentEnd === -1) {
    const printfooter = html.indexOf("printfooter", contentStart);
    const catlinks = html.indexOf("catlinks", contentStart);
    if (printfooter > -1) {
      contentEnd = html.lastIndexOf("<div", printfooter);
    }
    if (catlinks > -1 && (contentEnd === -1 || catlinks < contentEnd)) {
      const catlinksDiv = html.lastIndexOf("<div", catlinks);
      if (catlinksDiv > contentStart) contentEnd = catlinksDiv;
    }
  }

  if (contentEnd === -1) {
    contentEnd = html.indexOf("</div><!-- mw-parser-output -->", contentStart);
  }

  // Look for "Related" section and cut off there (for feats and powers)
  const relatedMatch = html.match(/<h[23][^>]*>\s*Related\s*<\/h[23]>/i);
  if (relatedMatch) {
    const relatedIndex = html.indexOf(relatedMatch[0], contentStart);
    if (relatedIndex > contentStart && (contentEnd === -1 || relatedIndex < contentEnd)) {
      contentEnd = relatedIndex;
    }
  }

  if (contentEnd <= contentStart) {
    return "";
  }

  let descriptionSection = html.substring(contentStart, contentEnd);

  // Remove empty paragraphs at start
  descriptionSection = descriptionSection.replace(/^[\s\S]*?<p class="mw-empty-elt"><\/p>/i, "");

  // Decode HTML entities, make wiki links resolvable, and return
  return rewriteWikiLinks(decodeHTMLEntities(cleanWikiHtml(descriptionSection)));
}

/**
 * Clean a fragment of rendered wiki HTML for an item description: semantic tags, wiki chrome
 * (headings, edit links, spans, divs) removed, block elements on their own lines.
 * Links are left as they are (see rewriteWikiLinks); entities are not decoded.
 *
 * @param {string} html - Rendered wiki HTML fragment
 * @returns {string}
 */
export function cleanWikiHtml(html) {
  const cleaned = html
    // Normalize paragraph tags
    .replace(/<p[^>]*>/gi, "<p>")
    .replace(/<\/p>/gi, "</p>")
    // Convert <b> to <strong> and <i> to <em> for semantic HTML
    .replace(/<b>/gi, "<strong>")
    .replace(/<\/b>/gi, "</strong>")
    .replace(/<i>/gi, "<em>")
    .replace(/<\/i>/gi, "</em>")
    // Convert headings to bold paragraphs
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, "<p><strong>$1</strong></p>")
    .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, "<p><strong>$1</strong></p>")
    // Handle lists - keep ul/ol/li structure
    .replace(/<ul[^>]*>/gi, "<ul>")
    .replace(/<ol[^>]*>/gi, "<ol>")
    .replace(/<li[^>]*>/gi, "<li>")
    // Handle definition lists and convert to structured format
    .replace(/<dl[^>]*>([\s\S]*?)<\/dl>/gi, (match, content) => {
      return "<ul>" + content
        .replace(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/gi, "<li><strong>$1:</strong> $2</li>")
        .replace(/<dd[^>]*>([\s\S]*?)<\/dd>/gi, "<li>$1</li>")
        + "</ul>";
    })
    // Handle tables - preserve basic structure
    .replace(/<table[^>]*>/gi, "<table>")
    .replace(/<tbody[^>]*>/gi, "")
    .replace(/<\/tbody>/gi, "")
    .replace(/<tr[^>]*>/gi, "<tr>")
    .replace(/<td[^>]*>/gi, "<td>")
    .replace(/<th[^>]*>/gi, "<th>")
    // Remove Wiki-specific elements
    .replace(/<div[^>]*class="[^"]*mw-heading[^"]*"[^>]*>[\s\S]*?<\/div>/gi, "")
    .replace(/<span[^>]*class="mw-editsection"[^>]*>[\s\S]*?<\/span>/gi, "")
    .replace(/<div[^>]*class="[^"]*mw-empty-elt[^"]*"[^>]*><\/div>/gi, "")
    // Remove noscript, script tags that might appear
    .replace(/<noscript>[\s\S]*?<\/noscript>/gi, "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    // Clean up anchor tags - keep links but remove edit links
    .replace(/<a[^>]*href="\/w\/index\.php\?title=[^"]*&action=edit[^"]*"[^>]*>[\s\S]*?<\/a>/gi, "")
    .replace(/<a[^>]*class="new"[^>]*>/gi, "<a>")
    // Remove remaining spans and divs with classes but keep content
    .replace(/<span[^>]*>/gi, "")
    .replace(/<\/span>/gi, "")
    .replace(/<div[^>]*>/gi, "")
    .replace(/<\/div>/gi, "")
    // Remove comments and category links leaked from wikitext
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\[\[Category:[^\]]*\]\]/gi, "")
    // Clean up excessive whitespace between tags
    .replace(/>\s+</g, "><")
    // Clean up empty paragraphs
    .replace(/<p>\s*<\/p>/gi, "")
    // Ensure proper spacing between block elements
    .replace(/<\/p><p>/gi, "</p>\n<p>")
    .replace(/<\/ul>/gi, "</ul>\n")
    .replace(/<\/ol>/gi, "</ol>\n")
    .replace(/<\/table>/gi, "</table>\n")
    .trim();
  return cleaned;
}



// ---------------------------------------------------------------------------
// Wiki links
// ---------------------------------------------------------------------------

/** Packs whose items wiki links may point at, in lookup order (first name wins) */
const LINKABLE_PACKS = ["powers", "feats", "classes", "races"];

/** @type {Map<string, string> | null} */
let wikiLinkIndexCache = null;

/** Lowercase name without a wiki disambiguation suffix: "Duergar (Psionic)" -> "duergar" */
const linkKey = (name) => name.replace(/\s*\((?:power|feat|psionic|race)\)\s*$/i, "").trim().toLowerCase();

/**
 * Item name -> compendium UUID over packs-source powers, feats, classes and races, for turning
 * wiki links into @UUID links. Class features and racial traits are left out: their names repeat
 * across classes and races.
 *
 * @param {string} [rootDir] - Module root
 * @returns {Map<string, string>}
 */
export function loadWikiLinkIndex(rootDir = MODULE_ROOT) {
  if (wikiLinkIndexCache) return wikiLinkIndexCache;
  const index = new Map();
  for (const pack of LINKABLE_PACKS) {
    const dir = join(rootDir, "packs-source", pack);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir, { recursive: true })) {
      if (!String(file).endsWith(".yaml")) continue;
      const doc = yaml.load(fs.readFileSync(join(dir, String(file)), "utf8"));
      if (!doc?.name || !String(doc._key ?? "").startsWith("!items!")) continue;
      const isFeature = doc.type === "feat" && ["classFeat", "racial"].includes(doc.system?.subType);
      if (isFeature || doc.type === "pf1-psionics.manifester") continue;
      const key = linkKey(doc.name);
      if (!index.has(key)) index.set(key, `Compendium.pf1-psionics.${pack}.Item.${doc._id}`);
    }
  }
  wikiLinkIndexCache = index;
  return index;
}

/**
 * Make the links of scraped wiki HTML work inside Foundry:
 * - `<a href="/wiki/Page">label</a>` (also with the metzo.miraheze.org host or the private
 *   mirror host some pages were scraped from) becomes `@UUID[...]{label}` when an item of ours
 *   has that name, otherwise an absolute metzo.miraheze.org link
 * - anchors without a usable href (red links, in-page `#` links) become their plain label
 * - external links are left alone
 *
 * @param {string} html
 * @param {Map<string, string>} [index] - Name -> UUID, from loadWikiLinkIndex
 * @returns {string}
 */
export function rewriteWikiLinks(html, index = loadWikiLinkIndex()) {
  if (!html) return html;
  return html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (match, attributes, label) => {
    const href = /\bhref="([^"]*)"/i.exec(attributes)?.[1];
    const wikiPage = href?.match(/^(?:https?:\/\/(?:metzo\.miraheze\.org|172\.26\.135\.170:30000))?\/wiki\/([^"#?]+)/i)?.[1];
    if (!wikiPage) {
      const isExternal = /^https?:\/\//i.test(href ?? "");
      return isExternal ? match : label;
    }
    let pageName = wikiPage;
    try {
      pageName = decodeURIComponent(wikiPage);
    } catch {
      // keep the encoded name
    }
    pageName = pageName.replace(/_/g, " ");
    const uuid = index.get(linkKey(pageName));
    if (uuid) {
      const text = label.replace(/<[^>]+>/g, "").trim();
      return `@UUID[${uuid}]{${text}}`;
    }
    return `<a href="${WIKI_BASE}${wikiPage}">${label}</a>`;
  });
}
