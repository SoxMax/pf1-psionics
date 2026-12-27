/**
 * Psionic Classes Web Scraper
 *
 * This script scrapes psionic class and class ability data from metzo.miraheze.org
 * and outputs YAML files to packs-source/classes/ (classes at the root, class features in a
 * folder per class, manifester items in the Manifesters folder).
 *
 * Usage:
 *   node classes-scraper.mjs                    # Scrape all classes
 *   node classes-scraper.mjs <url>              # Single class
 *
 * Features:
 *   - Unified scraper outputs both classes and class ability items
 *   - Filters for Ultimate Psionics and Psionics Augmented sources only
 *   - Parses class stats from infobox (HD, BAB, saves, skills per level)
 *   - Extracts class features from class table "Special" column
 *   - Handles progressive abilities (single item, multiple level associations)
 *   - Creates class ability items as feats with subType: classFeat
 *   - Links abilities (and the manifester item) from the class via links.supplements
 *
 * After scraping, run `npm run packs:compile` to build the LevelDB compendium.
 */

import fs from "fs";
import path from "path";
import yaml from "js-yaml";
import {
  getScraperPaths,
  fetchHTML,
  extractInfoboxData,
  sluggify,
  writeItemsWithDeduplication,
  parseSourceInfo,
  rewriteWikiLinks,
  cleanWikiHtml,
  decodeHTMLEntities,
  createTag,
  stableId,
  CORE_VERSION,
} from "./common.mjs";

const { TOOLS_DIR } = getScraperPaths(import.meta.url);

/**
 * Extract class list from Psionic (system) page
 * @param {string} html - HTML content
 * @returns {Array} - Array of {name, url, hd, bab, sources}
 */
function extractClassList(html) {
  const classes = [];
  const tableRegex = /<table[^>]*class="wikitable[^>]*>[\s\S]*?<\/table>/i;
  const tableMatch = html.match(tableRegex);

  if (!tableMatch) return classes;

  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;

  while ((rowMatch = rowRegex.exec(tableMatch[0])) !== null) {
    const row = rowMatch[1];

    // Skip header rows
    if (row.includes("<th")) continue;

    // Extract cells
    const cells = [];
    const cellRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    let cellMatch;

    while ((cellMatch = cellRegex.exec(row)) !== null) {
      cells.push(cellMatch[1]);
    }

    if (cells.length < 8) continue;

    // Extract class name and URL from first cell
    const nameMatch = cells[0].match(/<a[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/);
    if (!nameMatch) continue;

    const url = nameMatch[1];
    const name = nameMatch[2];

    // Extract HD (column 2)
    const hd = cells[2].trim();

    // Extract BAB (column 4)
    const bab = cells[4].trim();

    // Extract sources (last column - either index 8 for base classes or last available)
    const sourceCell = cells[cells.length - 1];
    const sources = [];
    const sourceRegex = /<a[^>]*>([^<]*)<\/a>/g;
    let sourceMatch;

    while ((sourceMatch = sourceRegex.exec(sourceCell)) !== null) {
      sources.push(sourceMatch[1]);
    }

    // Filter for Ultimate Psionics or Psionics Augmented
    const validSources = sources.filter(s =>
      s.includes("Ultimate Psionics") || s.includes("Psionics Augmented")
    );

    if (validSources.length === 0) continue;

    classes.push({
      name,
      url,
      hd,
      bab,
      sources: validSources
    });
  }

  return classes;
}

/**
 * Convert BAB string to PF1 format
 * @param {string} bab - BAB value ("1", "3/4", "1/2")
 * @returns {string} - "high", "med", or "low"
 */
function convertBAB(bab) {
  const babMap = {
    "1": "high",
    "3/4": "med",
    "1/2": "low"
  };

  return babMap[bab] || "low";
}

/**
 * Convert save string to PF1 format
 * @param {string} save - Save value ("Good", "Poor")
 * @returns {string} - "high" or "low"
 */
function convertSave(save) {
  if (!save) return "low";
  return save.toLowerCase().includes("good") ? "high" : "low";
}

/**
 * Match table entries to actual class features and determine levels
 * @param {string} html - Class page HTML
 * @param {Map<string, object>} classFeatures - Map of lowercase feature names to feature data
 * @returns {Map<string, number[]>} - Map of feature name to array of levels
 */
function matchFeaturesToLevels(html, classFeatures) {
  const featureLevels = new Map();

  // Find Class Features section
  const classFeaturesRegex = /<h2[^>]*>Class Features<\/h2>([\s\S]*?)(?=<h2|$)/i;
  const sectionMatch = html.match(classFeaturesRegex);

  if (!sectionMatch) return featureLevels;

  // Find table with Special column
  const tableRegex = /<table[^>]*>([\s\S]*?)<\/table>/i;
  const tableMatch = sectionMatch[1].match(tableRegex);

  if (!tableMatch) return featureLevels;

  // Parse rows
  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;
  let specialColumnIndex = -1;

  while ((rowMatch = rowRegex.exec(tableMatch[0])) !== null) {
    const row = rowMatch[1];

    // Find Special column index in header
    if (row.includes("<th") && specialColumnIndex === -1) {
      const headers = [];
      const headerRegex = /<th[^>]*>([\s\S]*?)<\/th>/gi;
      let headerMatch;

      while ((headerMatch = headerRegex.exec(row)) !== null) {
        headers.push(headerMatch[1]);
      }

      specialColumnIndex = headers.findIndex(h => h.includes("Special"));
      continue;
    }

    if (specialColumnIndex === -1) continue;

    // Extract cells
    const cells = [];
    const cellRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    let cellMatch;

    while ((cellMatch = cellRegex.exec(row)) !== null) {
      // Remove HTML tags but keep text
      const cellText = cellMatch[1].replace(/<[^>]*>/g, "");
      cells.push(cellText.trim());
    }

    if (cells.length <= specialColumnIndex) continue;

    // Extract level (remove "st", "nd", "rd", "th")
    const levelText = cells[0].replace(/[a-z]+$/i, "");
    const level = parseInt(levelText);

    if (isNaN(level)) continue;

    // Extract features from Special column
    const specialText = cells[specialColumnIndex];

    if (!specialText || specialText === "—" || specialText === "-") continue;

    // Split on comma/semicolon and normalize
    const tableEntries = specialText
      .split(/[,;]/)
      .map(f => f.trim())
      .map(f => f.replace(/\s*\([^)]*\)/, "")) // Remove parenthetical like "(Ex)"
      .map(f => f.replace(/\s*(?:[+-]?\d+d\d+|[+-]\d+)$/g, "")) // Remove trailing modifiers
      .filter(f => f.length > 0);

    // Match each table entry to actual feature names
    for (const entry of tableEntries) {
      const entryLower = entry.toLowerCase();

      // Try exact match first
      if (classFeatures.has(entryLower)) {
        const featureName = classFeatures.get(entryLower).name;
        if (!featureLevels.has(featureName)) {
          featureLevels.set(featureName, []);
        }
        featureLevels.get(featureName).push(level);
      } else {
        // Try partial match (table might abbreviate). Unmatched entries are skipped: they are
        // parenthetical clarifications or table artifacts, not features ("secondary path
        // (trance, maneuver)" splits into "trance" and "maneuver)")
        for (const [key, feature] of classFeatures) {
          if (key.includes(entryLower) || entryLower.includes(key)) {
            if (!featureLevels.has(feature.name)) {
              featureLevels.set(feature.name, []);
            }
            featureLevels.get(feature.name).push(level);
            break;
          }
        }
      }
    }
  }

  return featureLevels;
}

/**
 * Extract class description from page
 * @param {string} html - Class page HTML
 * @returns {string} - Class description HTML
 */
function extractClassDescription(html) {
  // Content between the infobox and the "Class Features" heading, without the table of contents
  const start = html.indexOf("</aside>");
  const end = html.search(/<div[^>]*class="mw-heading[^>]*><h2[^>]*>Class Features<\/h2>/i);
  if (start === -1 || end === -1 || end < start) return "";

  let description = html.substring(start + "</aside>".length, end);
  const toc = description.search(/<div id="toc"/);
  if (toc !== -1) description = description.substring(0, toc);

  description = decodeHTMLEntities(cleanWikiHtml(description))
    .replace(/<p class="mw-empty-elt"><\/p>/g, "")
    .replace(/×/g, "x")
    // A fragment that starts inside a paragraph leaves a closing tag first
    .replace(/^(?:\s*<\/p>)+/, "")
    .trim();

  return rewriteWikiLinks(description);
}

/**
 * Extract starting wealth from page text
 * @param {string} html - Class page HTML
 * @returns {string} - Starting wealth formula (e.g., "4d4 * 10")
 */
function extractStartingWealth(html) {
  const wealthRegex = /<b>Starting Wealth:<\/b>\s*(\d+d\d+)\s*×\s*10/i;
  const match = html.match(wealthRegex);

  if (match) {
    return `${match[1]} * 10`;
  }

  return "2d6 * 10"; // Default
}

/** Wiki page text with tags removed and block ends turned into newlines */
function pageText(html) {
  return html
    .replace(/<\/(p|dt|dl|li|div|tr)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

/**
 * Text of an infobox table cell (`<td data-source="bab">`). The header cell shares the
 * data-source attribute, so only `<td>` counts.
 * @param {string} html - Class page HTML
 * @param {string} key - data-source value
 * @returns {string | null}
 */
function infoboxCell(html, key) {
  const match = html.match(new RegExp(`<td[^>]*data-source="${key}"[^>]*>([\\s\\S]*?)</td>`, "i"));
  return match ? match[1].replace(/<[^>]+>/g, "").trim() : null;
}

/**
 * Hit die, BAB, saves and skill ranks of a class page.
 * Hit die and skill ranks come from the body text ("Hit Die: d8."), falling back to the infobox
 * (the Marksman infobox says d8 and 6 ranks, its text d10 and 4). BAB and saves come from the
 * infobox table.
 * @param {string} html - Class page HTML
 * @returns {{hd: string, bab: string, saves: {fort: string, ref: string, will: string}, skillsPerLevel: string}}
 */
function parseClassStats(html) {
  const text = pageText(html);
  const hdText = text.match(/Hit Die:\s*d(\d+)/i);
  const hdInfobox = (infoboxDivValue(html, "hitdie") || "").match(/d(\d+)/i);
  const ranksText = text.match(/Skill Ranks (?:at each|per) Level:\s*(\d+)/i);
  const ranksInfobox = (infoboxDivValue(html, "skilleachlevel") || "").match(/(\d+)/);
  const hd = hdText?.[1] ?? hdInfobox?.[1];
  const ranks = ranksText?.[1] ?? ranksInfobox?.[1];
  return {
    hd: hd ? `d${hd}` : "d6",
    bab: infoboxCell(html, "bab") || "1/2",
    saves: {
      fort: infoboxCell(html, "savefort"),
      ref: infoboxCell(html, "saveref"),
      will: infoboxCell(html, "savewill"),
    },
    skillsPerLevel: ranks || "2",
  };
}

/** Value of an infobox row (`<div class="pi-data-value">`) */
function infoboxDivValue(html, key) {
  const match = html.match(new RegExp(`data-source="${key}"[^>]*>[\\s\\S]*?<div class="pi-data-value[^"]*">([\\s\\S]*?)</div>`, "i"));
  return match ? match[1].replace(/<[^>]+>/g, "").trim() : null;
}

/**
 * Extract the class skill names from the page text ("The X's class skills are A (Dex), B (Int), and C.").
 * @param {string} html - Class page HTML
 * @returns {string[]} - Skill names without the key ability, e.g. "Knowledge (psionics)"
 */
function extractClassSkills(html) {
  const match = pageText(html).match(/class skills\b[^\n]*?\bare\b[ \t]*([^\n]*)/i);
  if (!match) return [];

  // Text up to the first sentence end ("... (Int). In addition, ...")
  const list = match[1].split(/\.(?:\s|$)/)[0];

  // Split on commas outside parentheses: "Knowledge (all skills, taken individually)"
  const items = list.split(/,(?![^(]*\))/);
  return items
    .map(s => s.trim().replace(/^and\s+/i, ""))
    .map(s => s.replace(/\s*\((?:Str|Dex|Con|Int|Wis|Cha)\)/g, "").replace(/\*/g, "").trim())
    .filter(s => s.length > 0);
}

/**
 * Lowercase wiki skill name to PF1 v12 skill id. Autohypnosis is the module's skill (skills pack).
 */
const SKILL_IDS = {
  "acrobatics": "acrobatics",
  "appraise": "appraise",
  "artistry": "artistry",
  "autohypnosis": "autohypnosis",
  "bluff": "bluff",
  "climb": "climb",
  "craft": "craft",
  "diplomacy": "diplomacy",
  "disable device": "disableDevice",
  "disguise": "disguise",
  "escape artist": "escapeArtist",
  "fly": "fly",
  "handle animal": "handleAnimal",
  "heal": "heal",
  "intimidate": "intimidate",
  "linguistics": "linguistics",
  "lore": "lore",
  "perception": "perception",
  "perform": "perform",
  "profession": "profession",
  "ride": "ride",
  "sense motive": "senseMotive",
  "sleight of hand": "sleightOfHand",
  "spellcraft": "spellcraft",
  "stealth": "stealth",
  "survival": "survival",
  "swim": "swim",
  "use magic device": "useMagicDevice",
};

/** Knowledge skills: PF1 v12 ids are `knowledge.<name>` (psionics is the module's) */
const KNOWLEDGE_NAMES = [
  "arcana", "dungeoneering", "engineering", "geography", "history", "local", "nature", "nobility",
  "planes", "psionics", "religion",
];

/**
 * Map skill names to PF1 v12 skill ids (`acrobatics`, `knowledge.psionics`).
 * "Knowledge (all)" and "Knowledge (all skills, taken individually)" expand to every knowledge skill.
 * @param {string[]} skillNames - Names from extractClassSkills
 * @returns {string[]} - Skill ids, in page order, without duplicates
 */
function mapSkillsToIds(skillNames) {
  const ids = new Set();
  for (const skillName of skillNames) {
    const name = skillName.toLowerCase();
    const knowledge = name.match(/^knowledge \(([^)]+)\)/);
    if (knowledge && knowledge[1].startsWith("all")) {
      for (const knowledgeName of KNOWLEDGE_NAMES) ids.add(`knowledge.${knowledgeName}`);
    } else if (knowledge && KNOWLEDGE_NAMES.includes(knowledge[1])) {
      ids.add(`knowledge.${knowledge[1]}`);
    } else if (SKILL_IDS[name]) {
      ids.add(SKILL_IDS[name]);
    } else {
      console.warn(`  ⚠ unknown class skill "${skillName}"`);
    }
  }
  return [...ids];
}


/**
 * Extract source information from infobox
 * @param {string} html - Class page HTML
 * @returns {Array} - Array of source objects
 */
function extractSources(html) {
  const sources = [];

  // Find sourcebook data-source element
  const sourceRegex = /data-source="sourcebook"[^>]*>([\s\S]*?)<\/td>/;
  const match = html.match(sourceRegex);

  if (!match) return sources;

  const sourceHTML = match[1];

  // Extract individual source entries (separated by <br />)
  const entries = sourceHTML.split(/<br\s*\/?>/i);

  for (const entry of entries) {
    // Remove HTML tags but keep the text
    const text = entry.replace(/<\/?i>/g, "").replace(/<a[^>]*>([^<]+)<\/a>/g, "$1").trim();

    if (!text) continue;

    const sourceInfo = parseSourceInfo(text);
    if (sourceInfo) {
      sources.push(sourceInfo);
    }
  }

  return sources;
}

/** "club, dagger, and heavy crossbow" -> ["Club", "Dagger", "Heavy Crossbow"] */
function weaponNames(list) {
  return list
    .split(/,\s*(?:and\s+)?|\s+and\s+/)
    .map(name => name.replace(/^(?:the|a|an)\s+/, "").trim())
    .filter(Boolean)
    .map(name => name.replace(/\b\w/g, letter => letter.toUpperCase()));
}

/**
 * Weapon and armor proficiencies from the class text ("Weapon and Armor Proficiency: ...").
 * PF1 keys (config.mjs weaponProficiencies / armorProficiencies) where one fits; anything else,
 * such as named weapons or bucklers, as custom text, which PF1 keeps alongside the keys.
 * @param {string} html - Class page HTML (or the proficiency paragraph)
 * @returns {{weapons: string[], armor: string[]}}
 */
function extractProficiencies(html) {
  const match = pageText(html).match(/Weapon and Armor Proficienc(?:y|ies):\s*([^\n]*)/i);
  if (!match) return { weapons: [], armor: [] };
  const text = match[1].toLowerCase();

  const weapons = [];
  if (/\ball simple\b/.test(text)) weapons.push("simple");
  if (/\ball (?:simple and )?martial weapons\b/.test(text)) weapons.push("martial");
  if (/light, projectile,? and thrown martial weapons/.test(text)) weapons.push("Light, Projectile and Thrown Martial Weapons");
  if (/\bone martial weapon\b/.test(text)) weapons.push("1 martial weapon");
  if (/\bmind blade\b/.test(text)) weapons.push("Mind Blade");
  // Named weapons: "proficient with the club, dagger, ..." / "all simple, plus the rapier and shortbow"
  const named = text.match(/(?:proficient with the|plus the) ([^.]+?)\./);
  if (named) weapons.push(...weaponNames(named[1]));

  const armor = [];
  const noArmor = /not proficient with any (?:type of )?armor/.test(text);
  if (!noArmor) {
    const allArmor = /all types of armor|heavy armor|light, medium,? and heavy/.test(text);
    if (allArmor) armor.push("lgt", "med", "hvy");
    else if (/light and medium armor/.test(text)) armor.push("lgt", "med");
    else if (/light armor/.test(text)) armor.push("lgt");
  }
  const noShields = /not (?:proficient )?with (?:any )?shields?|armor or shield/.test(text);
  if (/\bshields\b/.test(text) && !noShields) armor.push("shl");
  if (/tower shields/.test(text) && !/(?:except|but not|not with) tower shields/.test(text)) armor.push("twr");
  if (/\bbucklers?\b/.test(text)) armor.push("Buckler");

  return { weapons, armor };
}

/**
 * Manifesting data of a class page, or null when the class has no power points (Soulknife).
 * - progression from the power points per day at 20th level in the class table: 343 (9th level
 *   powers) high, 128 medium, 70 low
 * - ability from "an Intelligence score of at least 10 + the power's level", else from "bonus
 *   power points ... high Wisdom score"
 * - talents when the class has a Talents feature or "gains N talents from the ... list"
 * @param {string} html - Class page HTML
 * @param {string[]} featureNames - Class feature names
 * @returns {{ability: string, progression: string, cantrips: boolean} | null}
 */
function parseManifesting(html, featureNames) {
  const pointsAt20 = classTablePowerPoints(html);
  if (!pointsAt20) return null;
  const progression = pointsAt20 >= 300 ? "high" : pointsAt20 >= 100 ? "med" : "low";

  const text = pageText(html);
  const abilityName = text.match(/(Intelligence|Wisdom|Charisma) score of at least 10 \+ the power/)?.[1]
    ?? text.match(/high (Intelligence|Wisdom|Charisma) score/)?.[1];
  const ability = { Intelligence: "int", Wisdom: "wis", Charisma: "cha" }[abilityName] ?? "int";
  if (!abilityName) console.warn("  ⚠ manifesting ability not found in the class text; using int");

  const hasTalentsFeature = featureNames.some(name => /^talents?$/i.test(name));
  const gainsTalents = /gains? (?:\d+|one|two|three|four) talents? from the/i.test(text);
  return { ability, progression, cantrips: hasTalentsFeature || gainsTalents };
}

/**
 * Power points per day at the last row of the class table, or 0 when the table has no
 * "Power Points" column.
 * @param {string} html - Class page HTML
 * @returns {number}
 */
function classTablePowerPoints(html) {
  const section = html.match(/<h2[^>]*>Class Features<\/h2>([\s\S]*?)(?=<h2|$)/i)?.[1] ?? "";
  const table = section.match(/<table[^>]*>[\s\S]*?<\/table>/i)?.[0];
  if (!table) return 0;
  const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map(row => [...row[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(cell => cell[1].replace(/<[^>]+>/g, "").trim()));
  const header = rows.find(cells => cells.some(cell => /Power\s*Points/i.test(cell)));
  if (!header) return 0;
  const column = header.findIndex(cell => /Power\s*Points/i.test(cell));
  return parseInt(rows.at(-1)?.[column]) || 0;
}

/**
 * Extract all class feature names and descriptions from Class Features section
 * This is the primary source of truth - we discover features from their descriptions,
 * not from the table (which has abbreviated/modified names)
 * @param {string} html - Class page HTML
 * @returns {Map<string, string>} - Map of feature name to description HTML
 */
function extractClassFeatures(html) {
  const features = new Map();

  // Find Class Features section
  const classFeaturesRegex = /<h2[^>]*>Class Features<\/h2>([\s\S]*?)(?=<h2|$)/i;
  const sectionMatch = html.match(classFeaturesRegex);

  if (!sectionMatch) return features;

  const section = sectionMatch[1];

  // Find all feature headings: <b>Feature Name (Ex):</b> or <b>Feature Name:</b>
  const featureRegex = /<b>([^<]+?)(?:\s*\(([^)]*)\))?:<\/b>/g;
  let match;

  while ((match = featureRegex.exec(section)) !== null) {
    const featureName = match[1].trim();
    const typeTag = (match[2] ?? "").toLowerCase();
    const startPos = match.index + match[0].length;

    // Find the end - next feature heading or end of section
    const endRegex = /<b>[^<]+?(?:\s*\([^)]*\))?:<\/b>/g;
    endRegex.lastIndex = startPos;
    const endMatch = endRegex.exec(section);

    const endPos = endMatch ? endMatch.index : section.length;
    const content = section.substring(startPos, endPos).trim();

    // Store the feature with its full description
    features.set(featureName.toLowerCase(), {
      name: featureName,
      abilityType: ["ex", "su", "sp"].includes(typeTag) ? typeTag : null,
      description: cleanFeatureHtml(content)
    });
  }

  return features;
}

/**
 * Description HTML of a class feature: the text between its bold heading and the next one.
 * The cut leaves a dangling `<p>` / `</p>` and section headings behind; wiki links are made
 * absolute or @UUID links.
 * @param {string} content - HTML between two feature headings
 * @returns {string}
 */
function cleanFeatureHtml(content) {
  const html = `<p>${content}</p>`
    .replace(/<div[^>]*class="[^"]*mw-heading[^"]*"[^>]*>[\s\S]*?<\/div>/gi, "")
    .replace(/<\/?div[^>]*>/gi, "")
    .replace(/<p[^>]*>/gi, "<p>")
    .replace(/<p>\s*<\/p>/gi, "")
    .replace(/<p>\s*<p>/gi, "<p>")
    .replace(/<\/p>\s*<\/p>/gi, "</p>")
    .trim();
  return rewriteWikiLinks(html);
}

/**
 * Detect ability type from description
 * @param {string} description - Feature description
 * @returns {string} - "ex", "su", or "sp"
 */
function detectAbilityType(description) {
  if (description.includes("(Ex)")) return "ex";
  if (description.includes("(Su)")) return "su";
  if (description.includes("(Sp)")) return "sp";
  if (description.toLowerCase().includes("supernatural")) return "su";
  if (description.toLowerCase().includes("spell-like")) return "sp";
  return "ex"; // Default
}

/**
 * Build class ability item
 * @param {string} name - Feature name
 * @param {number} level - Level gained
 * @param {string} className - Class name
 * @param {string} description - Feature description HTML
 * @param {Array} sources - Source information array
 * @param {string | null} abilityType - "ex", "su" or "sp" from the feature heading, if it had one
 * @returns {object} - Class ability item
 */
function buildClassAbility(name, level, className, description, sources = [], abilityType = null) {
  // Stable id from class and feature name (an existing item's id replaces it, see buildClassFromHtml)
  const id = stableId(`${className}-${name}`);

  return {
    _id: id,
    _key: `!items!${id}`,
    _stats: {
      coreVersion: CORE_VERSION
    },
    img: "icons/magic/symbols/runes-star-magenta.webp",
    name: name,
    type: "feat",
    system: {
      abilityType: abilityType ?? detectAbilityType(description),
      associations: {
        classes: [className]
      },
      description: {
        value: description
      },
      sources: sources,
      subType: "classFeat",
      tag: createTag(name)
    }
  };
}

/**
 * Build the PF1 v12 class item. Its features are linked from `links.supplements` at the level
 * they are gained, so PF1 adds them with the class.
 * @param {string} id - Class item id
 * @param {object} classData - Class data extracted from page
 * @param {Array} abilities - Array of class ability items
 * @param {Map} featureLevels - Map of feature name to array of levels
 * @returns {object} - Class item
 */
function buildClassItem(id, classData, abilities, featureLevels) {
  const supplements = [];

  for (const [featureName, levels] of featureLevels) {
    // Find matching ability
    const ability = abilities.find(a => a.name === featureName);
    if (ability) {
      // Only link at the first level (when ability is gained)
      // Following PF1e pattern: descriptions explain scaling, not multiple links
      const firstLevel = Math.min(...levels);
      supplements.push({
        level: firstLevel,
        uuid: `Compendium.pf1-psionics.classes.Item.${ability._id}`
      });
    }
  }

  const system = {
    armorProf: classData.armorProf || [],
    bab: convertBAB(classData.bab),
    classSkills: classData.classSkills,
    description: {
      summary: "",
      value: classData.description || ""
    },
    hd: parseInt(classData.hd.replace("d", "")),
    hp: parseInt(classData.hd.replace("d", "")),
    level: 1,
    links: {
      supplements
    },
    savingThrows: {
      fort: {
        value: convertSave(classData.saves?.fort)
      },
      ref: {
        value: convertSave(classData.saves?.ref)
      },
      will: {
        value: convertSave(classData.saves?.will)
      }
    },
    skillsPerLevel: parseInt(classData.skillsPerLevel) || 2,
    sources: classData.sources || [],
    subType: "base",
    tag: createTag(classData.name),
    wealth: classData.wealth || "2d6 * 10",
    weaponProf: classData.weaponProf || []
  };
  if (system.armorProf.length === 0) delete system.armorProf;
  if (system.weaponProf.length === 0) delete system.weaponProf;
  if (system.classSkills.length === 0) delete system.classSkills;

  return {
    _id: id,
    _key: `!items!${id}`,
    _stats: {
      coreVersion: CORE_VERSION
    },
    img: "icons/magic/perception/third-eye-blue-red.webp",
    name: classData.name,
    type: "class",
    system: system
  };
}

/**
 * The manifester item of a manifesting class (scripts/models/manifester-model.mjs), linked from
 * the class with a level 1 supplement so PF1 creates it (with `system.class` set to the class
 * tag) when the class is added to an actor. The id derives from the class id, so a rescrape
 * gives the same item. Mutates `classItem` (adds the supplement).
 * @param {object} classItem - v12 class item
 * @param {{ability: string, progression: string, cantrips: boolean}} manifesting - From parseManifesting
 * @returns {object} - Manifester item
 */
function buildManifester(classItem, manifesting) {
  const tag = classItem.system.tag;
  const id = stableId(`${classItem._id}.manifester`);
  classItem.system.links.supplements.push({ level: 1, uuid: `Compendium.pf1-psionics.classes.Item.${id}` });
  return {
    _id: id,
    _key: `!items!${id}`,
    _stats: { coreVersion: CORE_VERSION },
    name: `${classItem.name} Manifesting`,
    type: "pf1-psionics.manifester",
    img: classItem.img,
    system: {
      identifier: tag,
      class: tag,
      ability: manifesting.ability,
      progression: manifesting.progression,
      talents: manifesting.cantrips,
    },
  };
}

/**
 * Load existing class ability IDs from disk
 * @param {string} rootDir - Root directory path
 * @param {string} className - Class name
 * @returns {Map<string, string>} - Map of ability name to existing ID
 */
function loadExistingAbilityIds(rootDir, className) {
  const abilityIdMap = new Map();
  const classSlug = sluggify(className);
  const baseDir = path.join(rootDir, "packs-source", "classes");

  if (!fs.existsSync(baseDir)) {
    return abilityIdMap;
  }

  // Look for a directory matching this class
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.startsWith(`${classSlug}.`)) {
      const classAbilityDir = path.join(baseDir, entry.name);
      const abilityFiles = fs.readdirSync(classAbilityDir);

      for (const file of abilityFiles) {
        if (file.endsWith(".yaml") && !file.startsWith("_")) {
          try {
            const content = fs.readFileSync(path.join(classAbilityDir, file), "utf8");
            const ability = yaml.load(content);

            // Store mapping of ability name to ID
            if (ability.name && ability._id) {
              abilityIdMap.set(ability.name, ability._id);
            }
          } catch (error) {
            console.warn(`  ⚠ skipping unreadable ${path.join(classAbilityDir, file)}: ${error.message}`);
          }
        }
      }
    }
  }

  return abilityIdMap;
}

/**
 * Existing class id from packs-source/classes/<class>.<id>.yaml, so a rescrape keeps the id.
 * @param {string} rootDir - Root directory path
 * @param {string} className - Class name
 * @returns {string | null}
 */
function loadExistingClassId(rootDir, className) {
  const dir = path.join(rootDir, "packs-source", "classes");
  if (!fs.existsSync(dir)) return null;
  const pattern = new RegExp(`^${sluggify(className)}\\.([A-Za-z0-9]{16})\\.yaml$`);
  for (const file of fs.readdirSync(dir)) {
    const match = file.match(pattern);
    if (match) return match[1];
  }
  return null;
}

/**
 * Scrape a single class
 * @param {string} url - Class page URL or class name
 * @param {string} className - Class name (optional if URL)
 * @param {string} rootDir - Root directory path (optional, for loading existing IDs)
 * @returns {Promise<{classItem: object, abilities: object[], manifester: object | null}>}
 */
async function scrapeClass(url, className, rootDir = null) {
  console.log(`  Scraping ${className || url}...`);

  // Fetch class page
  const html = await fetchHTML(url);

  // Extract class name from URL if not provided
  if (!className) {
    const urlMatch = url.match(/\/wiki\/([^/]+)$/);
    className = urlMatch ? urlMatch[1].replace(/_/g, " ") : "Unknown";
  }

  return buildClassFromHtml(html, className, rootDir);
}

/**
 * Build the PF1 v12 documents for a class page: the class, its class ability feats and its
 * manifester item.
 * @param {string} html - Class page HTML
 * @param {string} className - Class name
 * @param {string | null} rootDir - Module root, to keep the ids of items that already exist
 * @returns {{classItem: object, abilities: object[], manifester: object | null}}
 */
function buildClassFromHtml(html, className, rootDir = null) {
  const stats = parseClassStats(html);

  // Extract additional data
  const description = extractClassDescription(html);
  const wealth = extractStartingWealth(html);
  const skillNames = extractClassSkills(html);
  const classSkills = mapSkillsToIds(skillNames);
  const proficiencies = extractProficiencies(html);
  const sources = extractSources(html);

  // Build class data object
  const classData = {
    name: className,
    hd: stats.hd,
    bab: stats.bab,
    saves: stats.saves,
    skillsPerLevel: stats.skillsPerLevel,
    alignment: extractInfoboxData(html, "alignment") || "Any",
    description: description,
    wealth: wealth,
    classSkills: classSkills,
    armorProf: proficiencies.armor,
    weaponProf: proficiencies.weapons,
    sources: sources
  };

  // Extract all class features from descriptions (primary source of truth)
  const classFeatures = extractClassFeatures(html);
  classData.manifesting = parseManifesting(html, [...classFeatures.values()].map(feature => feature.name));

  // Match table entries to features and determine levels
  const featureLevels = matchFeaturesToLevels(html, classFeatures);

  // Load existing ability IDs if rootDir provided
  const existingAbilityIds = rootDir ? loadExistingAbilityIds(rootDir, className) : new Map();

  // Build ability items - one per unique feature
  const abilities = [];
  for (const [featureName, levels] of featureLevels) {
    // Try to get feature data from extracted features
    const featureData = classFeatures.get(featureName.toLowerCase());

    const description = featureData
      ? featureData.description
      : `<p>${featureName}</p>`; // Fallback if feature only in table

    const ability = buildClassAbility(featureName, levels[0], className, description, sources, featureData?.abilityType ?? null);

    // If this ability already exists, use its existing ID
    if (existingAbilityIds.has(featureName)) {
      ability._id = existingAbilityIds.get(featureName);
      ability._key = `!items!${ability._id}`;
    }

    abilities.push(ability);
  }

  // Build class item (keeping the id of an existing class: the manifester id derives from it)
  const existingClassId = rootDir ? loadExistingClassId(rootDir, className) : null;
  const classItem = buildClassItem(existingClassId ?? stableId(className), classData, abilities, featureLevels);
  const manifester = classData.manifesting ? buildManifester(classItem, classData.manifesting) : null;
  return { classItem, abilities, manifester };
}

/**
 * Write manifester items into the classes pack's Manifesters folder.
 * @param {object[]} manifesters - v12 manifester items
 * @param {string} rootDir - Module root
 */
function writeManifesters(manifesters, rootDir) {
  if (manifesters.length === 0) return;
  const stats = writeItemsWithDeduplication("classes", manifesters, rootDir, {
    getSubdirectoryName: () => "Manifesters"
  });
  console.log(`Manifesters: written=${stats.written}, updated=${stats.updated}, errors=${stats.errors.length}`);
}

/**
 * Scrape all classes from Psionic system page
 * @param {string} systemURL - Psionic system page URL
 * @returns {Promise<void>}
 */
async function scrapeAllClasses(systemURL = "https://metzo.miraheze.org/wiki/Psionic_(system)") {
  console.log("Fetching class list...");
  const html = await fetchHTML(systemURL);
  const classes = extractClassList(html);

  console.log(`Found ${classes.length} classes to scrape`);

  const rootDir = path.join(TOOLS_DIR, "..");
  const allClassItems = [];
  const allAbilities = [];
  const allManifesters = [];

  for (const classInfo of classes) {
    try {
      const fullURL = `https://metzo.miraheze.org${classInfo.url}`;
      const { classItem, abilities, manifester } = await scrapeClass(fullURL, classInfo.name, rootDir);

      allClassItems.push(classItem);
      if (manifester) allManifesters.push(manifester);
      allAbilities.push(...abilities);
    } catch (error) {
      console.error(`  Error scraping ${classInfo.name}:`, error.message);
    }
  }

  // Write outputs with deduplication
  const classStats = writeItemsWithDeduplication("classes", allClassItems, rootDir);
  const abilityStats = writeItemsWithDeduplication("classes", allAbilities, rootDir, {
    getSubdirectoryName: (item) => item.system.associations?.classes?.[0] || "unknown"
  });
  writeManifesters(allManifesters, rootDir);

  console.log(`\nClasses: written=${classStats.written}, updated=${classStats.updated}, skipped=${classStats.skipped}, errors=${classStats.errors.length}`);
  console.log(`Abilities: written=${abilityStats.written}, updated=${abilityStats.updated}, skipped=${abilityStats.skipped}, errors=${abilityStats.errors.length}`);

  if (classStats.errors.length > 0) {
    console.error("Class errors:", classStats.errors);
  }
  if (abilityStats.errors.length > 0) {
    console.error("Ability errors:", abilityStats.errors);
  }

  console.log(`\n✓ Scraped ${allClassItems.length} classes with ${allAbilities.length} total abilities`);
}

/**
 * Main entry point
 */
async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    // Scrape all classes
    console.log("Scraping all classes from Psionic (system) page...");
    await scrapeAllClasses();
  } else {
    // Scrape single class
    const url = args[0];
    console.log(`Scraping single class: ${url}`);

    // Write outputs with deduplication
    const rootDir = path.join(TOOLS_DIR, "..");
    const { classItem, abilities, manifester } = await scrapeClass(url, null, rootDir);

    const classStats = writeItemsWithDeduplication("classes", [classItem], rootDir);
    const abilityStats = writeItemsWithDeduplication("classes", abilities, rootDir, {
      getSubdirectoryName: (item) => item.system.associations?.classes?.[0] || "unknown"
    });
    writeManifesters(manifester ? [manifester] : [], rootDir);

    console.log(`\nClasses: written=${classStats.written}, updated=${classStats.updated}, skipped=${classStats.skipped}`);
    console.log(`Abilities: written=${abilityStats.written}, updated=${abilityStats.updated}, skipped=${abilityStats.skipped}`);

    if (classStats.errors.length > 0) {
      console.error("Class errors:", classStats.errors);
    }
    if (abilityStats.errors.length > 0) {
      console.error("Ability errors:", abilityStats.errors);
    }

    console.log(`\n✓ Scraped ${classItem.name} with ${abilities.length} abilities`);
  }
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => {
    console.error("Fatal error:", error);
    process.exit(1);
  });
}

export { buildClassFromHtml, parseClassStats, extractClassSkills, mapSkillsToIds, extractProficiencies, parseManifesting };
