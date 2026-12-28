/**
 * Psionic Classes Web Scraper
 *
 * This script scrapes psionic class and class ability data from metzo.miraheze.org
 * and outputs YAML files to packs-source/classes/ (classes at the root, class features in a
 * folder per class, each manifester item in its class's folder).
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
  extractManifestingHtml, extractClassTable, linkTables, buildTablesJournal, TABLES_JOURNAL_NAME, TABLES_JOURNAL_ID, BONUS_TABLE_NAME,
} from "./manifesting-docs.mjs";
import {
  getScraperPaths,
  fetchHTML,
  extractInfoboxData,
  extractInfoboxCell,
  sluggify,
  writeItemsWithDeduplication,
  parseSourcebooks,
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
 * HTML of the "Class Features" section (up to the next h2), or "" when the page has none.
 * @param {string} html - Class page HTML
 * @returns {string}
 */
function classFeaturesSection(html) {
  return html.match(/<h2[^>]*>Class Features<\/h2>([\s\S]*?)(?=<h2|$)/i)?.[1] ?? "";
}

/**
 * Match table entries to actual class features and determine levels
 * @param {string} html - Class page HTML
 * @param {Map<string, object>} classFeatures - Map of lowercase feature names to feature data
 * @returns {Map<string, number[]>} - Map of feature name to array of levels
 */
export function matchFeaturesToLevels(html, classFeatures) {
  const featureLevels = new Map();

  // Find table with Special column
  const tableRegex = /<table[^>]*>([\s\S]*?)<\/table>/i;
  const tableMatch = classFeaturesSection(html).match(tableRegex);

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
        // Partial match: the table may abbreviate a feature name. Only a single candidate counts;
        // several candidates or none are reported and skipped (parenthetical clarifications and
        // table artifacts land here: "secondary path (trance, maneuver)" splits into "trance" and
        // "maneuver)").
        const candidates = [...classFeatures.entries()]
          .filter(([key]) => key.includes(entryLower) || entryLower.includes(key))
          .map(([, feature]) => feature.name);
        if (candidates.length === 1) {
          const featureName = candidates[0];
          if (!featureLevels.has(featureName)) featureLevels.set(featureName, []);
          featureLevels.get(featureName).push(level);
        } else if (candidates.length > 1) {
          console.warn(`⚠️  Level ${level} table entry "${entry}" matches several features (${candidates.join(", ")}); skipped`);
        } else {
          console.warn(`⚠️  Level ${level} table entry "${entry}" matches no feature; skipped`);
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
  const text = html
    .replace(/<\/(p|dt|dl|li|div|tr)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeHTMLEntities(text);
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
  const hdInfobox = (extractInfoboxData(html, "hitdie") || "").match(/d(\d+)/i);
  const ranksText = text.match(/Skill Ranks (?:at each|per) Level:\s*(\d+)/i);
  const ranksInfobox = (extractInfoboxData(html, "skilleachlevel") || "").match(/(\d+)/);
  const hd = hdText?.[1] ?? hdInfobox?.[1];
  const ranks = ranksText?.[1] ?? ranksInfobox?.[1];
  return {
    hd: hd ? `d${hd}` : "d6",
    bab: extractInfoboxCell(html, "bab") || "1/2",
    saves: {
      fort: extractInfoboxCell(html, "savefort"),
      ref: extractInfoboxCell(html, "saveref"),
      will: extractInfoboxCell(html, "savewill"),
    },
    skillsPerLevel: ranks || "2",
  };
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
 * Sources from the infobox "sourcebook" cell.
 * @param {string} html - Class page HTML
 * @returns {Array} - Array of source objects
 */
function extractSources(html) {
  const cell = html.match(/<td[^>]*data-source="sourcebook"[^>]*>([\s\S]*?)<\/td>/i);
  return cell ? parseSourcebooks(cell[1]) : [];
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
  const table = classFeaturesSection(html).match(/<table[^>]*>[\s\S]*?<\/table>/i)?.[0];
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

  const section = classFeaturesSection(html);
  if (!section) return features;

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
 * @param {string} className - Class name
 * @param {string} description - Feature description HTML
 * @param {Array} sources - Source information array
 * @param {string | null} abilityType - "ex", "su" or "sp" from the feature heading, if it had one
 * @returns {object} - Class ability item
 */
function buildClassAbility(name, className, description, sources = [], abilityType = null) {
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
  // First: PF1 lists the casting feature first, and manifesting is the first thing a class does
  classItem.system.links.supplements.unshift({ level: 1, uuid: `Compendium.pf1-psionics.classes.Item.${id}` });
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
      description: { value: manifesting.descriptionHtml ?? "" },
      sources: classItem.system.sources,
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
 * @returns {Promise<{classItem: object, abilities: object[], manifester: object | null, classTable: {className: string, tableHtml: string} | null}>}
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
  if (classData.manifesting) {
    const section = classFeaturesSection(html);
    classData.manifesting.descriptionHtml = linkTables(cleanFeatureHtml(extractManifestingHtml(section)), className);
    classData.manifesting.tableHtml = extractClassTable(section);
    if (/Table: /.test(classData.manifesting.descriptionHtml.replace(/@UUID\[[^\]]*\]\{[^}]*\}/g, ""))) {
      console.warn(`  ⚠ ${className}: manifesting text mentions a table that is not linked`);
    }
  }

  // Match table entries to features and determine levels
  const featureLevels = matchFeaturesToLevels(html, classFeatures);

  // Load existing ability IDs if rootDir provided
  const existingAbilityIds = rootDir ? loadExistingAbilityIds(rootDir, className) : new Map();

  // Build ability items - one per unique feature
  const abilities = [];
  for (const featureName of featureLevels.keys()) {
    // Try to get feature data from extracted features
    const featureData = classFeatures.get(featureName.toLowerCase());

    const description = featureData
      ? featureData.description
      : `<p>${featureName}</p>`; // Fallback if feature only in table

    const ability = buildClassAbility(featureName, className, description, sources, featureData?.abilityType ?? null);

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
  const classTable = manifester ? { className, tableHtml: classData.manifesting.tableHtml } : null;
  return { classItem, abilities, manifester, classTable };
}

/**
 * Write manifester items into their class's folder (the one the class features use).
 * @param {object[]} manifesters - v12 manifester items
 * @param {object[]} classItems - the scraped classes, to find a manifester's class name
 * @param {string} rootDir - Module root
 */
function writeManifesters(manifesters, classItems, rootDir) {
  if (manifesters.length === 0) return;
  const stats = writeItemsWithDeduplication("classes", manifesters, rootDir, {
    getSubdirectoryName: (item) => classItems.find((c) => c.system.tag === item.system.class)?.name
  });
  console.log(`Manifesters: written=${stats.written}, updated=${stats.updated}, errors=${stats.errors.length}`);
}

/**
 * Write the class tables journal into the rules pack. Tables of classes not scraped in this run
 * are kept from the existing file.
 * @param {{className: string, tableHtml: string}[]} classTables
 * @param {string} rootDir - Module root
 */
function writeTablesJournal(classTables, rootDir) {
  if (classTables.length === 0) return;
  const dir = path.join(rootDir, "packs-source", "rules");
  fs.mkdirSync(dir, { recursive: true });
  const filename = `${sluggify(TABLES_JOURNAL_NAME)}.${TABLES_JOURNAL_ID}.yaml`;
  const file = path.join(dir, filename);

  const scraped = new Set(classTables.map(table => table.className));
  const existing = fs.existsSync(file) ? yaml.load(fs.readFileSync(file, "utf8")).pages : [];
  const kept = existing
    .filter(page => page.name.startsWith("Table: ") && page.name !== BONUS_TABLE_NAME)
    .map(page => ({ className: page.name.slice("Table: ".length), tableHtml: page.text.content }))
    .filter(table => !scraped.has(table.className));

  const journal = buildTablesJournal([...kept, ...classTables]);
  fs.writeFileSync(file, yaml.dump(journal, { sortKeys: true, lineWidth: -1 }), "utf8");
  console.log(`Class tables: ${journal.pages.length} pages -> rules/${filename}`);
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
  const allClassTables = [];

  for (const classInfo of classes) {
    try {
      const fullURL = `https://metzo.miraheze.org${classInfo.url}`;
      const { classItem, abilities, manifester, classTable } = await scrapeClass(fullURL, classInfo.name, rootDir);

      allClassItems.push(classItem);
      if (manifester) allManifesters.push(manifester);
      if (classTable) allClassTables.push(classTable);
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
  writeManifesters(allManifesters, allClassItems, rootDir);
  writeTablesJournal(allClassTables, rootDir);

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
    // Scrape the classes given as URLs
    const rootDir = path.join(TOOLS_DIR, "..");
    const classItems = [];
    const allAbilities = [];
    const manifesters = [];
    const classTables = [];
    for (const url of args) {
      console.log(`Scraping class: ${url}`);
      const { classItem, abilities, manifester, classTable } = await scrapeClass(url, null, rootDir);
      classItems.push(classItem);
      allAbilities.push(...abilities);
      if (manifester) manifesters.push(manifester);
      if (classTable) classTables.push(classTable);
    }

    const classStats = writeItemsWithDeduplication("classes", classItems, rootDir);
    const abilityStats = writeItemsWithDeduplication("classes", allAbilities, rootDir, {
      getSubdirectoryName: (item) => item.system.associations?.classes?.[0] || "unknown"
    });
    writeManifesters(manifesters, classItems, rootDir);
    writeTablesJournal(classTables, rootDir);

    console.log(`\nClasses: written=${classStats.written}, updated=${classStats.updated}, skipped=${classStats.skipped}`);
    console.log(`Abilities: written=${abilityStats.written}, updated=${abilityStats.updated}, skipped=${abilityStats.skipped}`);

    if (classStats.errors.length > 0) {
      console.error("Class errors:", classStats.errors);
    }
    if (abilityStats.errors.length > 0) {
      console.error("Ability errors:", abilityStats.errors);
    }

    console.log(`\n✓ Scraped ${classItems.length} classes with ${allAbilities.length} abilities`);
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
