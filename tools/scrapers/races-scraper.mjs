/**
 * Psionic Races Web Scraper
 *
 * This script scrapes psionic race data from metzo.miraheze.org
 * and outputs YAML files directly to packs-source/races/ for version control.
 *
 * Usage:
 *   node races-scraper.mjs                                   # Scrape all races (default category)
 *   node races-scraper.mjs <url>                             # Single race to YAML
 *   node races-scraper.mjs --list <file>                     # URL list file to YAML
 *   node races-scraper.mjs --category <url>                  # Use custom base category URL
 *
 * Examples:
 *   node races-scraper.mjs                                   # Scrape all → packs-source/races/*.yaml
 *   node races-scraper.mjs --list my-races.txt               # Bulk import to YAML
 *   node races-scraper.mjs "https://metzo.miraheze.org/wiki/Blue"  # Single race
 *   node races-scraper.mjs --category "https://metzo.miraheze.org/wiki/Category:Ultimate_Psionics_races"
 *
 * After scraping, run `npm run packs:compile` to build the LevelDB compendium.
 */

import fs from "fs";
import yaml from "js-yaml";
import { join } from "path";
import {
  getScraperPaths,
  fetchHTML,
  extractInfoboxData,
  extractInfoboxCell,
  extractTitle,
  extractDescription,
  writeItemsWithDeduplication,
  urlsFromArgs,
  isPsionicSource,
  extractPageCategories,
  sluggify,
  cleanWikiHtml,
  decodeHTMLEntities,
  rewriteWikiLinks,
  parseSourcebooks,
  stableId,
} from "./common.mjs";

const { TOOLS_DIR } = getScraperPaths(import.meta.url);

const CATEGORY_URL = "https://metzo.miraheze.org/wiki/Category:Ultimate_Psionics_races";

/**
 * Check if a race is psionic based on its categories
 */
function isPsionicRaceByCategories(categories) {
  return categories.some(cat => {
    const catName = cat.name || cat.slug;
    return isPsionicSource(catName) || catName.toLowerCase().includes("psionic");
  });
}

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];

/**
 * Racial ability score modifiers as PF1 v12 changes (a record keyed by the 8-character change id).
 * Read from the infobox table cells (`statstr`, `statdex`, ...: "+2", "-2"), else from a text field
 * ("+2 Int, +2 Dex, -2 Str"). Ids are stable per race and ability, so a rescrape gives the same ids.
 * @param {string} html - Race page HTML
 * @param {string} raceName
 * @returns {Record<string, object>}
 */
function parseAbilityScores(html, raceName) {
  const modifiers = new Map();
  for (const ability of ABILITIES) {
    const cell = extractInfoboxCell(html, `stat${ability}`);
    const value = parseInt(cell?.replace("\u2013", "-") ?? "");
    if (value) modifiers.set(ability, value);
  }

  if (modifiers.size === 0) {
    const abilityText = extractInfoboxData(html, "ability") || extractInfoboxData(html, "ability-scores") || "";
    for (const match of abilityText.matchAll(/([+-]?\d+)\s+(Str|Dex|Con|Int|Wis|Cha)/gi)) {
      modifiers.set(match[2].toLowerCase(), parseInt(match[1]));
    }
  }

  const changes = {};
  for (const [ability, value] of modifiers) {
    const id = stableId(`${raceName}.change.${ability}`, 8);
    changes[id] = {
      _id: id,
      formula: String(value),
      operator: "add",
      priority: 0,
      target: ability,
      type: "racial"
    };
  }
  return changes;
}

/**
 * Parse size from text (Small, Medium, Large, etc.)
 */
function parseSize(sizeText) {
  if (!sizeText) return "med";

  const sizeMap = {
    "fine": "fine",
    "diminutive": "dim",
    "tiny": "tiny",
    "small": "sm",
    "medium": "med",
    "large": "lg",
    "huge": "huge",
    "gargantuan": "grg",
    "colossal": "col"
  };

  const sizeLower = sizeText.toLowerCase().trim();
  return sizeMap[sizeLower] || "med";
}

/**
 * Parse creature types and subtypes
 */
function parseCreatureTypes(typeText) {
  const types = [];
  const subtypes = [];

  if (!typeText) return { types, subtypes };

  // Format can be "humanoid (goblinoid, psionic)" or just "humanoid"
  const match = typeText.match(/^([^(]+)(?:\(([^)]+)\))?/i);

  if (match) {
    // Main type
    const mainType = match[1].trim().toLowerCase();
    types.push(mainType);

    // Subtypes
    if (match[2]) {
      const subtypeList = match[2].split(",").map(s => s.trim().toLowerCase());
      subtypes.push(...subtypeList);
    }
  }

  return { types, subtypes };
}

/**
 * Parse languages from text
 */
function parseLanguages(langText) {
  if (!langText) return [];

  // Split by commas and common conjunctions
  return langText
    .replace(/\sand\s/gi, ",")
    .split(",")
    .map(lang => lang.trim().toLowerCase())
    .filter(lang => lang && lang !== "and");
}

/**
 * Select an appropriate icon for a race
 */
function selectRaceIcon(race) {
  const name = race.name.toLowerCase();
  const subtypes = race.system.creatureSubtypes || [];

  // Check for specific race keywords
  if (name.includes("blue") || name.includes("goblin")) return "systems/pf1/icons/races/goblin.png";
  if (name.includes("dromite")) return "icons/creatures/mammals/elk-moose-marked-green.webp";
  if (name.includes("dwarf")) return "systems/pf1/icons/races/dwarf.png";
  if (name.includes("elf")) return "systems/pf1/icons/races/elf.png";
  if (name.includes("half-giant")) return "systems/pf1/icons/races/half-orc.png";
  if (name.includes("halfling")) return "systems/pf1/icons/races/halfling.png";
  if (name.includes("maenad")) return "icons/magic/perception/silhouette-profile-purple.webp";
  if (name.includes("ophiduan")) return "icons/creatures/reptiles/serpent-horned-green.webp";
  if (name.includes("xeph")) return "icons/magic/movement/trail-streak-zigzag-yellow.webp";

  // Check subtypes
  if (subtypes.includes("goblinoid")) return "systems/pf1/icons/races/goblin.png";
  if (subtypes.includes("reptilian")) return "icons/creatures/reptiles/lizard-iguana-green.webp";
  if (subtypes.includes("insectoid")) return "icons/creatures/invertebrates/ant-wasp-green.webp";

  // Default to humanoid icon
  return "icons/environment/people/group.webp";
}

/**
 * Extract fluff (lore) description and raw traits block from HTML
 * Fluff ends immediately before TOC, racial traits, favored class options, or archetypes.
 * Returns { fluffHTML, traitsHTML }
 */
function extractFluffAndTraits(html) {
  // Extract complete description first
  const fullDesc = extractDescription(html);

  // Find where fluff ends - multiple possible boundaries
  const boundaries = [];

  // 1. Table of Contents (TOC)
  const tocRegex = /<input[^>]*role="button"[^>]*toctogglecheckbox|<h2[^>]*id="mw-toc-heading"/i;
  const tocMatch = fullDesc.match(tocRegex);
  if (tocMatch) {
    boundaries.push(fullDesc.indexOf(tocMatch[0]));
  }

  // 2. Racial Traits heading
  const racialHeadingRegex = /<h[2-4][^>]*>[^<]*Racial Traits[^<]*<\/h[2-4]>/i;
  const headingMatch = fullDesc.match(racialHeadingRegex);
  if (headingMatch) {
    boundaries.push(fullDesc.indexOf(headingMatch[0]));
  }

  // 3. Ability Score Modifiers list (start of traits)
  const abilityListRegex = /<ul>\s*<li>\s*<strong>Ability Score Modifiers/i;
  const listMatch = fullDesc.match(abilityListRegex);
  if (listMatch) {
    boundaries.push(fullDesc.indexOf(listMatch[0]));
  }

  // 4. Favored Class Options heading
  const fcoRegex = /<h[2-4][^>]*>[^<]*Favored Class Options[^<]*<\/h[2-4]>/i;
  const fcoMatch = fullDesc.match(fcoRegex);
  if (fcoMatch) {
    boundaries.push(fullDesc.indexOf(fcoMatch[0]));
  }

  // 5. Archetypes heading
  const archRegex = /<h[2-4][^>]*>[^<]*Archetypes?[^<]*<\/h[2-4]>/i;
  const archMatch = fullDesc.match(archRegex);
  if (archMatch) {
    boundaries.push(fullDesc.indexOf(archMatch[0]));
  }

  // Use the earliest boundary found
  if (boundaries.length === 0) {
    // No boundaries found; treat whole description as fluff
    return { fluffHTML: fullDesc, traitsHTML: "" };
  }

  const boundaryIdx = Math.min(...boundaries);
  const fluffHTML = fullDesc.slice(0, boundaryIdx).trim();
  const traitsHTML = fullDesc.slice(boundaryIdx).trim();
  return { fluffHTML, traitsHTML };
}

/**
 * Parse standard racial traits (first <ul> list containing <strong> labels)
 */
function parseStandardTraits(traitsHTML) {
  const traits = [];
  // Match list items with <strong>Name</strong>:
  const liRegex = /<li>\s*<strong>([^<:]+):?<\/strong>\s*:?\s*([\s\S]*?)(?=<li>|<\/ul>)/gi;
  let match;
  const skipNames = new Set(["Ability Score Modifiers", "Size", "Type", "Speed", "Languages"]);
  while ((match = liRegex.exec(traitsHTML)) !== null) {
    const rawName = match[1].trim();
    if (skipNames.has(rawName)) continue; // Already handled by base race fields

    // Remove parenthetical ability tags like (Su), (Ex), (Sp) from the name
    // The ability type is stored in abilityType field, not the name
    const cleanName = rawName.replace(/\s*\([^)]*\)\s*$/g, "").trim();

    // The match runs up to the next <li>, so it ends with this item's </li>
    let bodyHtml = match[2].replace(/<\/li>/gi, "").trim();

    // Separate "This trait replaces" text into its own paragraph for emphasis
    bodyHtml = bodyHtml.replace(
      /\s*(This (?:trait|racial trait) replaces[^.]+\.)/gi,
      "</p><p><em>$1</em></p><p>"
    );

    // Don't include the trait name in the description - it's already in the name field
    let cleanBody = bodyHtml.startsWith("<p>") ? bodyHtml : `<p>${bodyHtml}</p>`;

    // Clean up empty paragraphs
    cleanBody = cleanBody.replace(/<p>\s*<\/p>/g, "");

    traits.push({
      name: cleanName,
      abilityType: abilityTypeTag(rawName),
      description: cleanBody,
      isAlternate: false
    });
  }
  return traits;
}

/**
 * Parse alternate racial traits paragraphs following standard traits
 */
function parseAlternateTraits(traitsHTML) {
  const alternates = [];
  // Look for paragraphs that start with <p><strong>Trait Name ( or just Name </strong>:
  const altRegex = /<p>\s*<strong>([^<]+?)<\/strong>\s*:\s*([\s\S]*?)<\/p>/gi;
  let match;
  while ((match = altRegex.exec(traitsHTML)) !== null) {
    const nameSegment = match[1].trim();
    // Skip if it's a sentence explaining section (e.g., "The following racial traits ...")
    if (/^The following/i.test(nameSegment)) continue;

    // Remove parenthetical ability tags like (Su), (Ex)
    let cleanName = nameSegment.replace(/\([^)]*\)/g, "").trim();

    // Check if this looks like ability score modifiers (e.g., "+2 Str, +4 Con, -2 Cha")
    const abilityScorePattern = /^[+-]?\d+\s+(Str|Dex|Con|Int|Wis|Cha|Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)/i;
    if (abilityScorePattern.test(cleanName)) {
      cleanName = "Ability Score Modifiers";
    }

    let body = match[2].trim();

    // Detect explicit replacement notes
    const replaces = [];
    const replaceRegex = /replaces? the ([A-Z][A-Za-z'\s]+?) trait/gi;
    let rMatch;
    while ((rMatch = replaceRegex.exec(body)) !== null) {
      replaces.push(rMatch[1].trim());
    }

    // Separate "This trait replaces" text into its own paragraph for emphasis
    body = body.replace(
      /\s*(This (?:trait|racial trait) replaces[^.]+\.)/gi,
      "</p><p><em>$1</em></p><p>"
    );

    // Don't include the trait name in the description - it's already in the name field
    let cleanBody = body.startsWith("<p>") ? body : `<p>${body}</p>`;

    // Clean up empty paragraphs
    cleanBody = cleanBody.replace(/<p>\s*<\/p>/g, "");

    alternates.push({
      name: cleanName,
      abilityType: abilityTypeTag(nameSegment),
      description: cleanBody,
      isAlternate: true,
      replaces
    });
  }
  return alternates;
}

/**
 * "ex", "su" or "sp" from a trait heading such as "Light Sensitivity (Ex)", else null.
 * @param {string} heading
 * @returns {string | null}
 */
function abilityTypeTag(heading) {
  const tag = heading.match(/\((Ex|Su|Sp)\)/i)?.[1];
  return tag ? tag.toLowerCase() : null;
}

/**
 * Ability type of a racial trait: the (Ex)/(Su)/(Sp) of its heading; psi-like abilities are
 * spell-like; anything else is not an ability ("na"). Words such as "spell-like" in the text are
 * not enough ("+1 bonus on saves against spell-like effects" is not a spell-like ability).
 * @param {object} trait - Parsed trait ({ name, abilityType })
 * @returns {string}
 */
function inferAbilityType(trait) {
  if (trait.abilityType) return trait.abilityType;
  if (/psi-like/i.test(trait.name)) return "sp";
  return "na";
}

/**
 * Racial trait category (PF1 v12 `pf1.config.racialTraitCategories`: defense, featSkills,
 * magical, movement, senses, offense, other, weakness), or undefined when nothing fits.
 * @param {string} traitName
 * @param {string} description
 * @returns {string | undefined}
 */
function inferTraitCategory(traitName, description) {
  const nameLower = traitName.toLowerCase();
  const descLower = description.toLowerCase();
  const combined = nameLower + " " + descLower;

  if (combined.includes("(su)") || combined.includes("(sp)") || combined.includes("psi-like")) {
    return "magical";
  }

  if (/darkvision|low-light|vision|blindsense|blindsight|scent/.test(nameLower)) return "senses";
  if (/sensitivity|vulnerab/.test(nameLower)) return "weakness";

  if (nameLower.includes("resistance") || nameLower.includes("natural armor") ||
      nameLower.includes("hardy") || nameLower.includes("defensive") ||
      descLower.includes("damage reduction") || descLower.includes("energy resistance")) {
    return "defense";
  }

  if (nameLower.includes("weapon") || nameLower.includes("attack")) return "offense";
  if (/\bspeed\b|climb|swim|fly/.test(nameLower)) return "movement";

  // Psionic traits (power points, manifester level, psionic feats)
  if (nameLower.includes("psionic") || descLower.includes("power point") || descLower.includes("manifester level")) {
    return "magical";
  }

  return undefined;
}

/**
 * Build a racial trait item object suitable for Foundry PF1
 */
function buildTraitItem(race, trait) {
  const item = {
    name: trait.name,
    type: "feat",
    img: race.img || "icons/environment/people/group.webp",
    system: {
      description: { value: trait.description },
      abilityType: inferAbilityType(trait),
      acquired: false,
      subType: "racial",
      changes: {},
    },
    flags: { "pf1-psionics": { fromRace: race.name } }
  };

  // Alternate traits are not a category: they live in the race's Alternate folder and are not
  // linked from the race (see main)
  const category = inferTraitCategory(trait.name, trait.description);
  if (category) item.system.traitCategory = category;

  return item;
}

/**
 * Racial trait sections of a race page, by its headings:
 * - `standard`: the "<Race> Racial Traits" / "Standard Racial Traits" section
 * - `alternate`: the "Alternate Racial Traits" section, including its sub-headings (sources)
 * - `aggregates`: other headings between the alternate traits and "Favored Class Options", such
 *   as "Duergar Tyrant": a variant that swaps several traits at once, kept as ONE alternate trait
 * Fragments are cleaned HTML. Returns null when the page has no "Alternate Racial Traits" heading.
 * @param {string} html - Race page HTML
 * @returns {{ standard: string, alternate: string, aggregates: {name: string, html: string}[] } | null}
 */
function splitTraitSections(html) {
  const headingRegex = /<div class="mw-heading mw-heading(\d)"><h\d[^>]*>([\s\S]*?)<\/h\d>[\s\S]*?<\/div>/g;
  const headings = [...html.matchAll(headingRegex)].map(match => ({
    level: Number(match[1]),
    title: decodeHTMLEntities(match[2].replace(/<[^>]+>/g, "")).trim(),
    start: match.index,
    end: match.index + match[0].length,
  }));
  const alternateIndex = headings.findIndex(heading => /^Alternate Racial Traits$/i.test(heading.title));
  if (alternateIndex === -1) return null;

  const clean = (fragment) => rewriteWikiLinks(decodeHTMLEntities(cleanWikiHtml(fragment)));
  const bodyOf = (index) => html.slice(headings[index].end, headings[index + 1]?.start ?? html.length);

  const standardIndex = headings.findIndex(heading => /Racial Traits$/i.test(heading.title) && !/^Alternate/i.test(heading.title));
  const standard = standardIndex === -1 ? "" : clean(bodyOf(standardIndex));

  const alternateLevel = headings[alternateIndex].level;
  let alternate = "";
  const aggregates = [];
  let current = null;
  for (let index = alternateIndex; index < headings.length; index++) {
    const heading = headings[index];
    if (/Favored Class Options|Archetypes?/i.test(heading.title)) break;
    const isSubheading = heading.level > alternateLevel || !heading.title;
    if (index > alternateIndex && !isSubheading) {
      current = { name: heading.title, html: "" };
      aggregates.push(current);
    }
    if (current) current.html += bodyOf(index);
    else alternate += bodyOf(index);
  }
  // The section may also hold the favored class list (no heading of its own)
  const withoutFavored = (fragment) => fragment.split(/The following favored class options/i)[0];
  const cleanedAggregates = aggregates.map(aggregate => ({ name: aggregate.name, html: clean(withoutFavored(aggregate.html)) }));
  // A variant opens with a plain paragraph ("Duergar tyrants are defined by ..."); a heading
  // without one (another source's alternate traits) just continues the alternate list
  const isVariant = (aggregate) => /^<p>(?!\s*<strong>)\S/.test(aggregate.html);
  const extraAlternates = cleanedAggregates.filter(aggregate => !isVariant(aggregate)).map(aggregate => aggregate.html);
  return {
    standard,
    alternate: [clean(withoutFavored(alternate)), ...extraAlternates].join("\n"),
    aggregates: cleanedAggregates.filter(isVariant),
  };
}

/**
 * Standard, alternate and aggregate traits of a race page.
 * @param {string} html - Race page HTML
 * @param {string} traitsHTML - Description from the standard traits on (fallback without headings)
 * @returns {object[]} - Parsed traits
 */
function parseTraits(html, traitsHTML) {
  const sections = splitTraitSections(html);
  if (!sections) return [...parseStandardTraits(traitsHTML), ...parseAlternateTraits(traitsHTML)];

  // Alternate traits are list items on some pages, paragraphs on others
  const alternates = [...parseStandardTraits(sections.alternate), ...parseAlternateTraits(sections.alternate)]
    .map(trait => ({ ...trait, isAlternate: true }));
  const aggregates = sections.aggregates.map(aggregate => ({
    name: aggregate.name,
    abilityType: null,
    description: aggregate.html,
    isAlternate: true,
  }));
  return [...parseStandardTraits(sections.standard), ...alternates, ...aggregates];
}

/**
 * Parse a race page into a PF1 v12 race document and its trait items. Standard traits are linked
 * from the race; alternate traits go in the race's Alternate folder, unlinked (see main).
 *
 * @param {string} html - Page HTML
 * @param {string} url - Source URL
 * @returns {{race: object, traits: object[], alternateTraits: object[]} | null} - null when the page
 *   is not a psionic race
 */
function parseRaceData(html, url) {
  const race = {
    name: "",
    type: "race",
    system: {
      description: {
        value: ""
      },
      changes: {},
      creatureTypes: [],
      creatureSubtypes: [],
      languages: [],
      links: {
        supplements: []
      }
    },
    img: "icons/environment/people/group.webp",
    flags: {
      "pf1-psionics": {
        sourceUrl: url
      }
    }
  };

  race.name = extractTitle(html) || "";
  race.name = race.name.replace(/\s*\(race\)\s*$/i, "").trim();
  const categories = extractPageCategories(html);
  if (!isPsionicRaceByCategories(categories)) {
    const sourceText = extractInfoboxData(html, "sourcebook");
    if (!isPsionicSource(sourceText)) {
      return null;
    }
  }
  race.system.changes = parseAbilityScores(html, race.name);
  const sizeText = extractInfoboxData(html, "size");
  if (sizeText) race.system.size = parseSize(sizeText);
  const typeText = extractInfoboxData(html, "type");
  const { types, subtypes } = parseCreatureTypes(typeText);
  race.system.creatureTypes = types;
  race.system.creatureSubtypes = subtypes;
  const langText = extractInfoboxData(html, "languages");
  race.system.languages = parseLanguages(langText);

  // Split fluff vs trait sections
  const { fluffHTML, traitsHTML } = extractFluffAndTraits(html);
  race.system.description.value = fluffHTML;

  // Sources from the infobox ("Psionics Unleashed, pgs. 17–18<br />Ultimate Psionics, pg. 23")
  // (the infobox header cell shares the data-source attribute, so only the <td> counts)
  const sourcebookMatch = html.match(/<td[^>]*data-source="sourcebook"[^>]*>([\s\S]*?)<\/td>/i);
  if (sourcebookMatch) race.system.sources = parseSourcebooks(sourcebookMatch[1]);

  const parsedTraits = parseTraits(html, traitsHTML);
  const traits = parsedTraits.filter(t => !t.isAlternate).map(t => buildTraitItem(race, t));
  const alternateTraits = parsedTraits.filter(t => t.isAlternate).map(t => buildTraitItem(race, t));

  race.img = selectRaceIcon(race);
  return { race, traits, alternateTraits };
}

/**
 * Scrape a single race page
 */
async function scrapeRace(url) {
  console.log(`Scraping: ${url}`);
  try {
    const html = await fetchHTML(url);
    console.log(`  Fetched ${html.length} bytes`);
    const parsed = parseRaceData(html, url);
    if (parsed) {
      console.log(`  ✓ Parsed: ${parsed.race.name}`);
      console.log(`  Traits parsed: ${parsed.traits.length} standard, ${parsed.alternateTraits.length} alternate`);
      return parsed;
    } else {
      console.log("  ⊘ Skipped: Not a psionic race");
      return null;
    }
  } catch (error) {
    console.error(`  ✗ Error scraping ${url}:`, error.message);
    return null;
  }
}

/**
 * Links to every trait file directly in the race's folder (standard traits, including ones added by
 * hand; the Alternate subfolder is not read), sorted by name.
 * @param {string} rootDir - Module root
 * @param {string} raceName
 * @returns {{name: string, uuid: string}[]}
 */
function standardTraitLinks(rootDir, raceName) {
  const packDir = join(rootDir, "packs-source", "races");
  const raceSlug = sluggify(raceName);
  const folder = fs.readdirSync(packDir, { withFileTypes: true })
    .find(entry => entry.isDirectory() && entry.name.startsWith(`${raceSlug}.`));
  if (!folder) return [];

  const folderPath = join(packDir, folder.name);
  const links = [];
  for (const file of fs.readdirSync(folderPath)) {
    const isTraitFile = /\.ya?ml$/.test(file) && file !== "_Folder.yaml";
    if (!isTraitFile) continue;
    try {
      const data = yaml.load(fs.readFileSync(join(folderPath, file), "utf8"));
      if (data?._id && data.name) links.push({ name: data.name, uuid: `Compendium.pf1-psionics.races.Item.${data._id}` });
    } catch (error) {
      console.warn(`  ⚠ skipping unreadable ${join(folderPath, file)}: ${error.message}`);
    }
  }
  return links.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Main execution
 */
async function main() {
  const args = process.argv.slice(2);
  const parsedRaces = [];
  try {
    // fetchHTML spaces the requests
    for (const url of await urlsFromArgs(args, CATEGORY_URL)) {
      const parsed = await scrapeRace(url);
      if (parsed) parsedRaces.push(parsed);
    }

    // Trait folder per race; alternate traits in a nested "Alternate" folder (not linked from
    // the race, so PF1 does not grant them). Kept in a map, not on the items, so no helper key
    // ends up in the YAML.
    const traitFolders = new Map();
    for (const { race, traits, alternateTraits } of parsedRaces) {
      for (const trait of traits) traitFolders.set(trait, [race.name]);
      for (const trait of alternateTraits) traitFolders.set(trait, [race.name, "Alternate"]);
    }
    const traitItems = [...traitFolders.keys()];
    const races = parsedRaces.map(parsed => parsed.race);
    console.log(`\n🧬 Races: ${races.length}, Trait items: ${traitItems.length}`);

    // Traits first, so their files (and ids) exist when the races link them
    const rootDir = join(TOOLS_DIR, "..");
    const traitStats = writeItemsWithDeduplication("races", traitItems, rootDir, {
      getSubdirectoryName: (item) => traitFolders.get(item)
    });

    for (const race of races) {
      race.system.links.supplements = standardTraitLinks(rootDir, race.name);
      console.log(`  🔗 Linking ${race.system.links.supplements.length} traits to ${race.name}`);
    }
    const raceStats = writeItemsWithDeduplication("races", races, rootDir);

    const stats = {
      written: traitStats.written + raceStats.written,
      updated: traitStats.updated + raceStats.updated,
      errors: [...traitStats.errors, ...raceStats.errors],
    };
    console.log(`\n✅ Done! Written: ${stats.written}, Updated: ${stats.updated}, Errors: ${stats.errors.length}`);
    console.log("\n💡 Next: Review trait files, adjust mechanical changes, then run npm run packs:compile");
  } catch (error) {
    console.error("❌ Fatal error:", error);
    process.exit(1);
  }
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}

export { parseRaceData };
