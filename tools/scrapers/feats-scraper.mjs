/**
 * Psionic Feats Web Scraper
 *
 * This script scrapes psionic feat data from metzo.miraheze.org
 * and outputs YAML files directly to packs-source/feats/ for version control.
 *
 * Usage:
 *   node feats-scraper.mjs                                   # Scrape all feats (default category)
 *   node feats-scraper.mjs <url>                             # Single feat to YAML
 *   node feats-scraper.mjs --list <file>                     # URL list file to YAML
 *   node feats-scraper.mjs --category <url>                  # Use custom base category URL
 *
 * Examples:
 *   node feats-scraper.mjs                                   # Scrape all → packs-source/feats/*.yaml
 *   node feats-scraper.mjs --list my-feats.txt               # Bulk import to YAML
 *   node feats-scraper.mjs "https://metzo.miraheze.org/wiki/Empower_Power"  # Single feat
 *   node feats-scraper.mjs --category "https://metzo.miraheze.org/wiki/Category:Custom_Feats"
 *
 * After scraping, run `npm run packs:compile` to build the LevelDB compendium.
 */

import { join } from "path";
import {
  getScraperPaths,
  fetchHTML,
  extractInfoboxData,
  extractTitle,
  extractDescription,
  writeItemsWithDeduplication,
  urlsFromArgs,
  isPsionicSource,
  parseSourcebooks,
  parseSourceInfo,
  extractPageCategories,
} from "./common.mjs";

const { TOOLS_DIR } = getScraperPaths(import.meta.url);

const CATEGORY_URL = "https://metzo.miraheze.org/wiki/Category:Dreamscarred_Press_feats";

/**
 * Determine feat type from text
 */
function determineFeatTypes(typeText) {
  if (!typeText) return [];

  const types = [];
  const typeLower = typeText.toLowerCase();

  // Word boundary: "metapsionic" is not also "psionic"
  if (/\bpsionic\b/.test(typeLower)) types.push("psionic");
  if (typeLower.includes("metapsionic")) types.push("metapsionic");
  if (typeLower.includes("combat")) types.push("combat");
  if (typeLower.includes("item creation")) types.push("itemCreation");
  if (typeLower.includes("metamagic")) types.push("metamagic");
  if (typeLower.includes("teamwork")) types.push("teamwork");
  if (typeLower.includes("critical")) types.push("critical");

  // Default to feat if no specific type found
  if (types.length === 0) types.push("feat");

  return types;
}

/**
 * Extract source information from categories
 * Categories like "Source: Ultimate Psionics" or "Source: Psionics Unleashed"
 *
 * @param {Array} categories - Array of category objects
 * @returns {Array} - Array of source objects
 */
function extractSourcesFromCategories(categories) {
  const sources = [];
  const sourceCategories = categories.filter(cat =>
    cat.name.startsWith("Source:") || cat.slug.startsWith("Source:")
  );

  for (const cat of sourceCategories) {
    const sourceName = (cat.name.startsWith("Source:") ? cat.name : cat.slug)
      .replace(/^Source:\s*/, "")
      .trim();

    // No page numbers in categories; parseSourceInfo adds the canonical title and release date
    const source = parseSourceInfo(sourceName);
    if (source) sources.push(source);
  }

  return sources;
}

/**
 * Check if a feat is psionic based on its categories
 *
 * @param {Array} categories - Array of category objects
 * @returns {boolean} - True if feat belongs to psionic source categories
 */
function isPsionicFeatByCategories(categories) {
  return categories.some(cat => isPsionicSource(cat.name || cat.slug));
}

/**
 * Check if categories contain "feat" or "feats"
 *
 * @param {Array} categories - Array of category objects
 * @returns {boolean} - True if any category name contains "feat" or "feats"
 */
function hasFeatCategory(categories) {
  return categories.some(cat => {
    const catName = (cat.name || cat.slug || "").toLowerCase();
    return catName.includes("feat");
  });
}

/**
 * Extract feat types from categories
 * Categories like "Metapsionic feats", "Combat feats", "Psionic feats"
 *
 * @param {Array} categories - Array of category objects
 * @returns {Array} - Array of feat type strings
 */
function extractFeatTypesFromCategories(categories) {
  const types = [];

  const typeMap = {
    "metapsionic feats": "metapsionic",
    "psionic feats": "psionic",
    "combat feats": "combat",
    "item creation feats": "itemCreation",
    "metamagic feats": "metamagic",
    "teamwork feats": "teamwork",
    "critical feats": "critical"
  };

  for (const cat of categories) {
    const catNameLower = (cat.name || cat.slug).toLowerCase();

    // Use exact match instead of includes to prevent "metapsionic feats"
    // from matching both "metapsionic" and "psionic"
    for (const [pattern, type] of Object.entries(typeMap)) {
      if (catNameLower === pattern && !types.includes(type)) {
        types.push(type);
      }
    }
  }

  // Default to feat if no specific type found
  if (types.length === 0) types.push("feat");

  return types;
}

/**
 * Select an appropriate icon for a feat based on its characteristics
 */
function selectFeatIcon(feat) {
  const tags = feat.system.tags || [];
  const name = feat.name.toLowerCase();

  // Check name keywords first for most specific matches
  // Use high-quality webp icons from Foundry base installation (validated against AVAILABLE-ICONS.md)
  if (name.includes("psicrystal")) return "icons/commodities/gems/gem-faceted-diamond-blue.webp";
  if (name.includes("focus") || name.includes("meditation")) return "icons/magic/perception/third-eye-blue-red.webp";
  if (name.includes("empower") || name.includes("maximize") || name.includes("augment")) return "icons/magic/symbols/runes-triangle-orange.webp";
  if (name.includes("shield") || name.includes("defend") || name.includes("armor")) return "icons/equipment/shield/heater-crystal-blue.webp";
  if (name.includes("mental") || name.includes("mind")) return "icons/magic/perception/eye-ringed-glow-angry-small-teal.webp";
  if (name.includes("body") || name.includes("physical")) return "icons/magic/life/heart-glowing-red.webp";
  if (name.includes("weapon")) return "icons/weapons/swords/greatsword-crossguard-blue.webp";
  if (name.includes("power") && name.includes("attack")) return "icons/magic/fire/projectile-fireball-smoke-large-orange.webp";
  if (name.includes("manifesting") || name.includes("manifest")) return "icons/magic/symbols/question-stone-yellow.webp";
  if (name.includes("throw") || name.includes("shot")) return "icons/weapons/thrown/bomb-fuse-black.webp";

  // Check feat type from tags (more general categories)
  if (tags.includes("metapsionic")) return "icons/magic/symbols/runes-carved-stone-purple.webp";
  if (tags.includes("psionic")) return "icons/magic/symbols/runes-star-magenta.webp";
  if (tags.includes("combat")) return "icons/skills/melee/hand-grip-sword-orange.webp";
  if (tags.includes("itemCreation")) return "icons/containers/chest/chest-oak-steel-brown.webp";
  if (tags.includes("metamagic")) return "icons/magic/symbols/runes-etched-steel-blade.webp";
  if (tags.includes("teamwork")) return "icons/skills/social/diplomacy-unity-alliance.webp";
  if (tags.includes("critical")) return "icons/skills/melee/hand-grip-sword-strike-orange.webp";

  // Default feat icon
  return "icons/sundries/books/book-embossed-blue.webp";
}


/**
 * Parse a feat page into a PF1 v12 feat document.
 *
 * @param {string} html - Page HTML
 * @param {string} url - Source URL
 * @returns {object | null} - v12 feat item, or null when the page is not a psionic feat
 */
function parseFeatData(html, url) {
  const feat = {
    name: "",
    type: "feat",
    system: {
      description: {
        value: ""
      },
      tags: [],
      sources: [], // Will be populated from sourcebook field
      // Required PF1 feat fields
      subType: "feat",
      acquired: false,
      disabled: false,
      inherited: false,
      showInQuickbar: false,
      simple: false,
      summons: false,
    },
    img: "icons/svg/mystery-man.svg",
    flags: {
      "pf1-psionics": {
        sourceUrl: url
      }
    }
  };

  // Extract title using common utility
  feat.name = extractTitle(html) || "";

  // Strip "(feat)" suffix from name if present
  feat.name = feat.name.replace(/\s*\(feat\)\s*$/i, "").trim();

  // Strip book abbreviations like (PA:FaP), (APG), (UC), etc.
  // These are source book abbreviations that shouldn't be in the feat name
  feat.name = feat.name.replace(/\s*\([A-Z]+:[A-Z]+\)\s*$/i, "").trim();
  feat.name = feat.name.replace(/\s*\([A-Z]+\)\s*$/i, "").trim();

  // Exclude Mythic feats entirely (those whose page title itself is Mythic)
  if (feat.name.includes("(Mythic)")) {
    return null; // Skip Mythic feats page variants
  }

  // Extract page categories
  const categories = extractPageCategories(html);

  // Check if this is a feat based on categories (must have "feat" in category name)
  if (!hasFeatCategory(categories)) {
    return null; // Not a feat
  }

  // Check if this is a psionic feat based on categories
  if (!isPsionicFeatByCategories(categories)) {
    // Fallback to old method if no categories found
    const sourceText = extractInfoboxData(html, "sourcebook");
    if (!isPsionicSource(sourceText)) {
      return null; // Not a psionic feat
    }
  }

  // Extract sources from infobox first (preferred - has page numbers), then fall back to categories
  const sourcebookMatch = html.match(/data-source="sourcebook"[^>]*>([\s\S]*?)<\/td>/i);
  if (sourcebookMatch) {
    feat.system.sources = parseSourcebooks(sourcebookMatch[1]);
  } else {
    // Fallback to extracting from categories
    const categorySources = extractSourcesFromCategories(categories);
    if (categorySources.length > 0) {
      feat.system.sources = categorySources;
    }
  }

  // Extract feat types from infobox first (preferred), then fall back to categories
  const typeText = extractInfoboxData(html, "type");
  let types = [];
  if (typeText) {
    types = determineFeatTypes(typeText);
  } else {
    // Fallback to extracting from categories
    types = extractFeatTypesFromCategories(categories);
  }

  // Store type subcategories in tags
  feat.system.tags.push(...types);

  // Prerequisites stay in the description text: PF1 tags are identifiers, not prose

  // Extract description using shared function
  feat.system.description.value = extractDescription(html);

  // Enhanced Mythic section truncation:
  // 1. Look for heading tags <h1>-<h6> containing "(Mythic)"
  // 2. Also look for a paragraph-strong pattern produced by heading normalization: <p><strong>... (Mythic)</strong></p>
  // Take the earliest occurrence (if any) and truncate everything from there onward.
  const mythicHeadingRegex = /<h[1-6][^>]*>[\s\S]*?\(Mythic\)[\s\S]*?$/i;
  const mythicStrongRegex = /<p>\s*<strong>[\s\S]*?\(Mythic\)[\s\S]*?$/i;

  let mythicIndex = -1;
  const headingMatch = feat.system.description.value.match(mythicHeadingRegex);
  if (headingMatch) {
    mythicIndex = feat.system.description.value.indexOf(headingMatch[0]);
  }
  const strongMatch = feat.system.description.value.match(mythicStrongRegex);
  if (strongMatch) {
    const strongIndex = feat.system.description.value.indexOf(strongMatch[0]);
    if (mythicIndex === -1 || strongIndex < mythicIndex) mythicIndex = strongIndex;
  }

  if (mythicIndex !== -1) {
    feat.system.description.value = feat.system.description.value.slice(0, mythicIndex).trim();
  }

  // Note: Sources are already extracted from categories or sourcebook field above

  // Select an appropriate icon based on feat characteristics
  feat.img = selectFeatIcon(feat);

  return feat;
}

/**
 * Scrape a single feat page
 * @returns {Promise<object | null>} - The feat, or null when the page is not a psionic feat or failed
 */
async function scrapeFeat(url) {
  console.log(`Scraping: ${url}`);

  try {
    const html = await fetchHTML(url);
    console.log(`  Fetched ${html.length} bytes`);

    const feat = parseFeatData(html, url);
    if (!feat) {
      console.log("  ⊘ Skipped: Not a psionic feat");
      return null;
    }
    console.log(`  ✓ Parsed: ${feat.name}`);
    console.log(`  Sources: ${feat.system.sources.length}, Tags: ${feat.system.tags.join(", ")}`);
    return feat;
  } catch (error) {
    console.error(`  ✗ Error scraping ${url}:`, error.message);
    console.error("  Stack:", error.stack);
    return null;
  }
}

/**
 * Scrape multiple feat pages from a list of URLs (fetchHTML spaces the requests)
 * @returns {Promise<object[]>} - The psionic feats
 */
async function scrapeFeats(urls) {
  const feats = [];
  for (const url of urls) {
    const feat = await scrapeFeat(url);
    if (feat) feats.push(feat);
  }
  return feats;
}

async function main() {
  const urls = await urlsFromArgs(process.argv.slice(2), CATEGORY_URL);
  console.log(`Scraping ${urls.length} page(s)...\n`);

  const feats = await scrapeFeats(urls);

  console.log("");
  console.log(`Scraped ${feats.length} psionic feats successfully`);
  console.log(`Skipped ${urls.length - feats.length} pages (not psionic feats, or errors above)\n`);

  // Write as YAML files to packs-source/feats/ with deduplication
  const rootDir = join(TOOLS_DIR, "..");
  const stats = writeItemsWithDeduplication("feats", feats, rootDir);

  console.log("");
  console.log(`✓ Created ${stats.written} new YAML files`);
  console.log(`✓ Updated ${stats.updated} existing YAML files`);
  if (stats.skipped > 0) {
    console.log(`⚠ Skipped ${stats.skipped} items due to errors`);
    stats.errors.forEach(err => {
      console.log(`  - ${err.item}: ${err.error}`);
    });
  }
  console.log("\nRun `npm run packs:compile` to build the compendium");
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => {
    console.error("Fatal error:", error);
    process.exit(1);
  });
}

export { scrapeFeat, scrapeFeats, parseFeatData };
