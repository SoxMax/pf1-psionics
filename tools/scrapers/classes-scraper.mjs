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
 *   node classes-scraper.mjs --test             # Run tests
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

import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import {
  getScraperPaths,
  fetchHTML,
  extractInfoboxData,
  sluggify,
  generateFoundryId,
  writeYAMLPack,
  writeItemsWithDeduplication,
  parseSourceInfo,
  rewriteWikiLinks,
  cleanWikiHtml,
  decodeHTMLEntities,
  toV12,
  toV12Class,
  CORE_VERSION,
} from './common.mjs';
import { createTag } from '../convert/transforms.mjs';

const { TOOLS_DIR } = getScraperPaths(import.meta.url);

/**
 * Generate a deterministic 16-character ID from a string
 * @param {string} input - Input string to hash
 * @returns {string} - 16-character ID
 */
function generateDeterministicId(input) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

  // Simple hash function
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) - hash) + input.charCodeAt(i);
    hash = hash & hash; // Convert to 32-bit integer
  }

  // Generate 16-character ID from hash
  let id = '';
  let seed = Math.abs(hash);
  for (let i = 0; i < 16; i++) {
    // Use a simple LCG (Linear Congruential Generator) for additional characters
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    id += chars.charAt(seed % chars.length);
  }

  return id;
}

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
    if (row.includes('<th')) continue;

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
      s.includes('Ultimate Psionics') || s.includes('Psionics Augmented')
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
    '1': 'high',
    '3/4': 'med',
    '1/2': 'low'
  };

  return babMap[bab] || 'low';
}

/**
 * Convert save string to PF1 format
 * @param {string} save - Save value ("Good", "Poor")
 * @returns {string} - "high" or "low"
 */
function convertSave(save) {
  if (!save) return 'low';
  return save.toLowerCase().includes('good') ? 'high' : 'low';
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
    if (row.includes('<th') && specialColumnIndex === -1) {
      const headers = [];
      const headerRegex = /<th[^>]*>([\s\S]*?)<\/th>/gi;
      let headerMatch;

      while ((headerMatch = headerRegex.exec(row)) !== null) {
        headers.push(headerMatch[1]);
      }

      specialColumnIndex = headers.findIndex(h => h.includes('Special'));
      continue;
    }

    if (specialColumnIndex === -1) continue;

    // Extract cells
    const cells = [];
    const cellRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    let cellMatch;

    while ((cellMatch = cellRegex.exec(row)) !== null) {
      // Remove HTML tags but keep text
      const cellText = cellMatch[1].replace(/<[^>]*>/g, '');
      cells.push(cellText.trim());
    }

    if (cells.length <= specialColumnIndex) continue;

    // Extract level (remove "st", "nd", "rd", "th")
    const levelText = cells[0].replace(/[a-z]+$/i, '');
    const level = parseInt(levelText);

    if (isNaN(level)) continue;

    // Extract features from Special column
    const specialText = cells[specialColumnIndex];

    if (!specialText || specialText === '—' || specialText === '-') continue;

    // Split on comma/semicolon and normalize
    const tableEntries = specialText
      .split(/[,;]/)
      .map(f => f.trim())
      .map(f => f.replace(/\s*\([^)]*\)/, '')) // Remove parenthetical like "(Ex)"
      .map(f => f.replace(/\s*(?:[+\-]?\d+d\d+|[+\-]\d+)$/g, '')) // Remove trailing modifiers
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
        // Try partial match (table might abbreviate)
        let matched = false;
        for (const [key, feature] of classFeatures) {
          if (key.includes(entryLower) || entryLower.includes(key)) {
            if (!featureLevels.has(feature.name)) {
              featureLevels.set(feature.name, []);
            }
            featureLevels.get(feature.name).push(level);
            matched = true;
            break;
          }
        }

        // Skip unmatched entries - they're likely parenthetical clarifications
        // or table formatting artifacts, not actual features
        // e.g., "secondary path (trance, maneuver)" splits into "trance" and "maneuver)"
        // which don't correspond to actual class features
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
  const start = html.indexOf('</aside>');
  const end = html.search(/<div[^>]*class="mw-heading[^>]*><h2[^>]*>Class Features<\/h2>/i);
  if (start === -1 || end === -1 || end < start) return '';

  let description = html.substring(start + '</aside>'.length, end);
  const toc = description.search(/<div id="toc"/);
  if (toc !== -1) description = description.substring(0, toc);

  description = decodeHTMLEntities(cleanWikiHtml(description))
    .replace(/<p class="mw-empty-elt"><\/p>/g, '')
    .replace(/×/g, 'x')
    // A fragment that starts inside a paragraph leaves a closing tag first
    .replace(/^(?:\s*<\/p>)+/, '')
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

  return '2d6 * 10'; // Default
}

/** Wiki page text with tags removed and block ends turned into newlines */
function pageText(html) {
  return html
    .replace(/<\/(p|dt|dl|li|div|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/**
 * Text of an infobox table cell (`<td data-source="bab">`). The header cell shares the
 * data-source attribute, so only `<td>` counts.
 * @param {string} html - Class page HTML
 * @param {string} key - data-source value
 * @returns {string | null}
 */
function infoboxCell(html, key) {
  const match = html.match(new RegExp(`<td[^>]*data-source="${key}"[^>]*>([\\s\\S]*?)</td>`, 'i'));
  return match ? match[1].replace(/<[^>]+>/g, '').trim() : null;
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
  const hdInfobox = (infoboxDivValue(html, 'hitdie') || '').match(/d(\d+)/i);
  const ranksText = text.match(/Skill Ranks (?:at each|per) Level:\s*(\d+)/i);
  const ranksInfobox = (infoboxDivValue(html, 'skilleachlevel') || '').match(/(\d+)/);
  const hd = hdText?.[1] ?? hdInfobox?.[1];
  const ranks = ranksText?.[1] ?? ranksInfobox?.[1];
  return {
    hd: hd ? `d${hd}` : 'd6',
    bab: infoboxCell(html, 'bab') || '1/2',
    saves: {
      fort: infoboxCell(html, 'savefort'),
      ref: infoboxCell(html, 'saveref'),
      will: infoboxCell(html, 'savewill'),
    },
    skillsPerLevel: ranks || '2',
  };
}

/** Value of an infobox row (`<div class="pi-data-value">`) */
function infoboxDivValue(html, key) {
  const match = html.match(new RegExp(`data-source="${key}"[^>]*>[\\s\\S]*?<div class="pi-data-value[^"]*">([\\s\\S]*?)</div>`, 'i'));
  return match ? match[1].replace(/<[^>]+>/g, '').trim() : null;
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
    .map(s => s.trim().replace(/^and\s+/i, ''))
    .map(s => s.replace(/\s*\((?:Str|Dex|Con|Int|Wis|Cha)\)/g, '').replace(/\*/g, '').trim())
    .filter(s => s.length > 0);
}

/** Lowercase wiki skill name to legacy skill code */
const SKILL_CODES = {
  'acrobatics': 'acr',
  'appraise': 'apr',
  'artistry': 'art',
  'autohypnosis': 'ahp',
  'bluff': 'blf',
  'climb': 'clm',
  'craft': 'crf',
  'diplomacy': 'dip',
  'disable device': 'dev',
  'disguise': 'dis',
  'escape artist': 'esc',
  'fly': 'fly',
  'handle animal': 'han',
  'heal': 'hea',
  'intimidate': 'int',
  'linguistics': 'lin',
  'lore': 'lor',
  'perception': 'per',
  'perform': 'prf',
  'profession': 'pro',
  'ride': 'rid',
  'sense motive': 'sen',
  'sleight of hand': 'slt',
  'spellcraft': 'spl',
  'stealth': 'ste',
  'survival': 'sur',
  'swim': 'swm',
  'use magic device': 'umd',
};

const KNOWLEDGE_CODES = {
  arcana: 'kar',
  dungeoneering: 'kdu',
  engineering: 'ken',
  geography: 'kge',
  history: 'khi',
  local: 'klo',
  nature: 'kna',
  nobility: 'kno',
  planes: 'kpl',
  psionics: 'kps',
  religion: 'kre',
};

/**
 * Map skill names to legacy skill codes (converted to v12 ids by toV12Class).
 * "Knowledge (all)" and "Knowledge (all skills, taken individually)" expand to every knowledge skill.
 * @param {string[]} skillNames - Names from extractClassSkills
 * @returns {Record<string, boolean>} - Legacy skill code to true
 */
function mapSkillsToCodes(skillNames) {
  const result = {};
  for (const skillName of skillNames) {
    const name = skillName.toLowerCase();
    const knowledge = name.match(/^knowledge \(([^)]+)\)/);
    if (knowledge && knowledge[1].startsWith('all')) {
      for (const code of Object.values(KNOWLEDGE_CODES)) result[code] = true;
    } else if (knowledge && KNOWLEDGE_CODES[knowledge[1]]) {
      result[KNOWLEDGE_CODES[knowledge[1]]] = true;
    } else if (SKILL_CODES[name]) {
      result[SKILL_CODES[name]] = true;
    } else {
      console.warn(`  ⚠ unknown class skill "${skillName}"`);
    }
  }
  return result;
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
    const text = entry.replace(/<\/?i>/g, '').replace(/<a[^>]*>([^<]+)<\/a>/g, '$1').trim();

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
    .map(name => name.replace(/^(?:the|a|an)\s+/, '').trim())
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
  if (/\ball simple\b/.test(text)) weapons.push('simple');
  if (/\ball (?:simple and )?martial weapons\b/.test(text)) weapons.push('martial');
  if (/light, projectile,? and thrown martial weapons/.test(text)) weapons.push('Light, Projectile and Thrown Martial Weapons');
  if (/\bone martial weapon\b/.test(text)) weapons.push('1 martial weapon');
  if (/\bmind blade\b/.test(text)) weapons.push('Mind Blade');
  // Named weapons: "proficient with the club, dagger, ..." / "all simple, plus the rapier and shortbow"
  const named = text.match(/(?:proficient with the|plus the) ([^.]+?)\./);
  if (named) weapons.push(...weaponNames(named[1]));

  const armor = [];
  const noArmor = /not proficient with any (?:type of )?armor/.test(text);
  if (!noArmor) {
    const allArmor = /all types of armor|heavy armor|light, medium,? and heavy/.test(text);
    if (allArmor) armor.push('lgt', 'med', 'hvy');
    else if (/light and medium armor/.test(text)) armor.push('lgt', 'med');
    else if (/light armor/.test(text)) armor.push('lgt');
  }
  const noShields = /not (?:proficient )?with (?:any )?shields?|armor or shield/.test(text);
  if (/\bshields\b/.test(text) && !noShields) armor.push('shl');
  if (/tower shields/.test(text) && !/(?:except|but not|not with) tower shields/.test(text)) armor.push('twr');
  if (/\bbucklers?\b/.test(text)) armor.push('Buckler');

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
  const progression = pointsAt20 >= 300 ? 'high' : pointsAt20 >= 100 ? 'med' : 'low';

  const text = pageText(html);
  const abilityName = text.match(/(Intelligence|Wisdom|Charisma) score of at least 10 \+ the power/)?.[1]
    ?? text.match(/high (Intelligence|Wisdom|Charisma) score/)?.[1];
  const ability = { Intelligence: 'int', Wisdom: 'wis', Charisma: 'cha' }[abilityName] ?? 'int';
  if (!abilityName) console.warn('  ⚠ manifesting ability not found in the class text; using int');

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
  const section = html.match(/<h2[^>]*>Class Features<\/h2>([\s\S]*?)(?=<h2|$)/i)?.[1] ?? '';
  const table = section.match(/<table[^>]*>[\s\S]*?<\/table>/i)?.[0];
  if (!table) return 0;
  const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map(row => [...row[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(cell => cell[1].replace(/<[^>]+>/g, '').trim()));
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
    const typeTag = (match[2] ?? '').toLowerCase();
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
      abilityType: ['ex', 'su', 'sp'].includes(typeTag) ? typeTag : null,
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
    .replace(/<div[^>]*class="[^"]*mw-heading[^"]*"[^>]*>[\s\S]*?<\/div>/gi, '')
    .replace(/<\/?div[^>]*>/gi, '')
    .replace(/<p[^>]*>/gi, '<p>')
    .replace(/<p>\s*<\/p>/gi, '')
    .replace(/<p>\s*<p>/gi, '<p>')
    .replace(/<\/p>\s*<\/p>/gi, '</p>')
    .trim();
  return rewriteWikiLinks(html);
}

/**
 * Detect ability type from description
 * @param {string} description - Feature description
 * @returns {string} - "ex", "su", or "sp"
 */
function detectAbilityType(description) {
  if (description.includes('(Ex)')) return 'ex';
  if (description.includes('(Su)')) return 'su';
  if (description.includes('(Sp)')) return 'sp';
  if (description.toLowerCase().includes('supernatural')) return 'su';
  if (description.toLowerCase().includes('spell-like')) return 'sp';
  return 'ex'; // Default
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
  // Generate stable UUID based on class and feature name
  const id = generateDeterministicId(`${className}-${name}`);

  return {
    _id: id,
    _key: `!items!${id}`,
    _stats: {
      coreVersion: CORE_VERSION
    },
    img: 'icons/magic/symbols/runes-star-magenta.webp',
    name: name,
    type: 'feat',
    system: {
      abilityType: abilityType ?? detectAbilityType(description),
      associations: {
        classes: [className]
      },
      description: {
        value: description
      },
      sources: sources,
      subType: 'classFeat',
      tag: createTag(name)
    }
  };
}

/**
 * Build class item with associations
 * @param {object} classData - Class data extracted from page
 * @param {Array} abilities - Array of class ability items
 * @param {Map} featureLevels - Map of feature name to array of levels
 * @returns {object} - Class item
 */
function buildClassItem(classData, abilities, featureLevels) {
  const id = generateDeterministicId(classData.name);

  // Build classAssociations array
  const classAssociations = [];

  for (const [featureName, levels] of featureLevels) {
    // Find matching ability
    const ability = abilities.find(a => a.name === featureName);
    if (ability) {
      // Only link at the first level (when ability is gained)
      // Following PF1e pattern: descriptions explain scaling, not multiple links
      const firstLevel = Math.min(...levels);
      classAssociations.push({
        level: firstLevel,
        uuid: `Compendium.pf1-psionics.classes.Item.${ability._id}`
      });
    }
  }

  const system = {
    armorProf: classData.armorProf || [],
    bab: convertBAB(classData.bab),
    classSkills: classData.classSkills || {},
    description: {
      summary: '',
      value: classData.description || ''
    },
    hd: parseInt(classData.hd.replace('d', '')),
    hp: parseInt(classData.hd.replace('d', '')),
    level: 1,
    links: {
      classAssociations: classAssociations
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
    subType: 'base',
    tag: createTag(classData.name),
    wealth: classData.wealth || '2d6 * 10',
    weaponProf: classData.weaponProf || []
  };
  if (system.armorProf.length === 0) delete system.armorProf;
  if (system.weaponProf.length === 0) delete system.weaponProf;

  // Manifesting data becomes the class's manifester item (toV12Class)
  if (classData.manifesting) system.manifesting = classData.manifesting;

  return {
    _id: id,
    _key: `!items!${id}`,
    _stats: {
      coreVersion: CORE_VERSION
    },
    img: 'icons/magic/perception/third-eye-blue-red.webp',
    name: classData.name,
    type: 'class',
    system: system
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
  const baseDir = path.join(rootDir, 'packs-source', 'classes');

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
        if (file.endsWith('.yaml') && !file.startsWith('_')) {
          try {
            const content = fs.readFileSync(path.join(classAbilityDir, file), 'utf8');
            const ability = yaml.load(content);

            // Store mapping of ability name to ID
            if (ability.name && ability._id) {
              abilityIdMap.set(ability.name, ability._id);
            }
          } catch (error) {
            // Skip files that can't be read
            continue;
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
  const dir = path.join(rootDir, 'packs-source', 'classes');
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
    className = urlMatch ? urlMatch[1].replace(/_/g, ' ') : 'Unknown';
  }

  return buildClassFromHtml(html, className, rootDir);
}

/**
 * Build the PF1 v12 documents for a class page: the class, its class ability feats and its
 * manifester item. The page parsers produce 0.x shaped items; they are converted with the same
 * transforms as the pack conversion (tools/convert/transforms.mjs).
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
  const classSkills = mapSkillsToCodes(skillNames);
  const proficiencies = extractProficiencies(html);
  const sources = extractSources(html);

  // Build class data object
  const classData = {
    name: className,
    hd: stats.hd,
    bab: stats.bab,
    saves: stats.saves,
    skillsPerLevel: stats.skillsPerLevel,
    alignment: extractInfoboxData(html, 'alignment') || 'Any',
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
    }

    abilities.push(ability);
  }

  // Build class item (keeping the id of an existing class: the manifester id derives from it)
  const legacyClass = buildClassItem(classData, abilities, featureLevels);
  const existingClassId = rootDir ? loadExistingClassId(rootDir, className) : null;
  if (existingClassId) {
    legacyClass._id = existingClassId;
    legacyClass._key = `!items!${existingClassId}`;
  }

  const { classItem, manifester } = toV12Class(legacyClass);
  return { classItem, abilities: abilities.map(toV12), manifester };
}

/**
 * Write manifester items into the classes pack's Manifesters folder.
 * @param {object[]} manifesters - v12 manifester items
 * @param {string} rootDir - Module root
 */
function writeManifesters(manifesters, rootDir) {
  if (manifesters.length === 0) return;
  const stats = writeItemsWithDeduplication('classes', manifesters, rootDir, {
    getSubdirectoryName: () => 'Manifesters'
  });
  console.log(`Manifesters: written=${stats.written}, updated=${stats.updated}, errors=${stats.errors.length}`);
}

/**
 * Scrape all classes from Psionic system page
 * @param {string} systemURL - Psionic system page URL
 * @returns {Promise<void>}
 */
async function scrapeAllClasses(systemURL = 'https://metzo.miraheze.org/wiki/Psionic_(system)') {
  console.log('Fetching class list...');
  const html = await fetchHTML(systemURL);
  const classes = extractClassList(html);

  console.log(`Found ${classes.length} classes to scrape`);

  const rootDir = path.join(TOOLS_DIR, '..');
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

      // Rate limiting
      await new Promise(resolve => setTimeout(resolve, 1000));
    } catch (error) {
      console.error(`  Error scraping ${classInfo.name}:`, error.message);
    }
  }

  // Write outputs with deduplication
  const classStats = writeItemsWithDeduplication('classes', allClassItems, rootDir);
  const abilityStats = writeItemsWithDeduplication('classes', allAbilities, rootDir, {
    getSubdirectoryName: (item) => item.system.associations?.classes?.[0] || 'unknown'
  });
  writeManifesters(allManifesters, rootDir);

  console.log(`\nClasses: written=${classStats.written}, updated=${classStats.updated}, skipped=${classStats.skipped}, errors=${classStats.errors.length}`);
  console.log(`Abilities: written=${abilityStats.written}, updated=${abilityStats.updated}, skipped=${abilityStats.skipped}, errors=${abilityStats.errors.length}`);

  if (classStats.errors.length > 0) {
    console.error('Class errors:', classStats.errors);
  }
  if (abilityStats.errors.length > 0) {
    console.error('Ability errors:', abilityStats.errors);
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
    console.log('Scraping all classes from Psionic (system) page...');
    await scrapeAllClasses();
  } else {
    // Scrape single class
    const url = args[0];
    console.log(`Scraping single class: ${url}`);

    // Write outputs with deduplication
    const rootDir = path.join(TOOLS_DIR, '..');
    const { classItem, abilities, manifester } = await scrapeClass(url, null, rootDir);

    const classStats = writeItemsWithDeduplication('classes', [classItem], rootDir);
    const abilityStats = writeItemsWithDeduplication('classes', abilities, rootDir, {
      getSubdirectoryName: (item) => item.system.associations?.classes?.[0] || 'unknown'
    });
    writeManifesters(manifester ? [manifester] : [], rootDir);

    console.log(`\nClasses: written=${classStats.written}, updated=${classStats.updated}, skipped=${classStats.skipped}`);
    console.log(`Abilities: written=${abilityStats.written}, updated=${abilityStats.updated}, skipped=${abilityStats.skipped}`);

    if (classStats.errors.length > 0) {
      console.error('Class errors:', classStats.errors);
    }
    if (abilityStats.errors.length > 0) {
      console.error('Ability errors:', abilityStats.errors);
    }

    console.log(`\n✓ Scraped ${classItem.name} with ${abilities.length} abilities`);
  }
}

// Tests
function testBABConversion() {
  console.log('Testing BAB conversion...');

  const tests = [
    { input: '1', expected: 'high' },
    { input: '3/4', expected: 'med' },
    { input: '1/2', expected: 'low' },
  ];

  for (const { input, expected } of tests) {
    const result = convertBAB(input);
    console.assert(result === expected, `BAB ${input} should be ${expected}, got ${result}`);
  }

  console.log('✓ BAB conversion tests passed');
}

function testSaveConversion() {
  console.log('Testing save conversion...');

  const tests = [
    { input: 'Good', expected: 'high' },
    { input: 'Poor', expected: 'low' },
    { input: '', expected: 'low' },
  ];

  for (const { input, expected } of tests) {
    const result = convertSave(input);
    console.assert(result === expected, `Save ${input} should be ${expected}, got ${result}`);
  }

  console.log('✓ Save conversion tests passed');
}

function testExtractClassList() {
  console.log('Testing class list extraction...');

  const fixtureHTML = fs.readFileSync(
    path.join(TOOLS_DIR, 'scrapers/test-fixtures/classes/psionic-system-table.html'),
    'utf-8'
  );

  const classes = extractClassList(fixtureHTML);

  console.assert(classes.length === 2, `Expected 2 classes, got ${classes.length}`);
  console.assert(classes[0].name === 'Psion', `Expected Psion, got ${classes[0].name}`);
  console.assert(classes[0].url === '/wiki/Psion', `Expected /wiki/Psion, got ${classes[0].url}`);
  console.assert(classes[0].hd === 'd6', `Expected d6, got ${classes[0].hd}`);
  console.assert(classes[0].bab === '1/2', `Expected 1/2, got ${classes[0].bab}`);
  console.assert(classes[1].name === 'Wilder', `Expected Wilder for second class`);

  console.log('✓ Class list extraction tests passed');
}

function testParseClassTable() {
  console.log('Testing class table parsing...');

  const psionHTML = fs.readFileSync(
    path.join(TOOLS_DIR, 'scrapers/test-fixtures/classes/psion-page.html'),
    'utf-8'
  );

  const features = parseClassTable(psionHTML);

  console.assert(features.size === 2, `Expected 2 levels, got ${features.size}`);
  console.assert(features.has(1), 'Should have level 1');
  console.assert(features.has(2), 'Should have level 2');

  const level1 = features.get(1);
  console.assert(level1.length === 2, `Level 1 should have 2 features, got ${level1.length}`);
  console.assert(level1.includes('Discipline'), 'Level 1 should include Discipline');
  console.assert(level1.includes('bonus feat'), 'Level 1 should include bonus feat');

  const level2 = features.get(2);
  console.assert(level2.length === 1, `Level 2 should have 1 feature, got ${level2.length}`);
  console.assert(level2.includes('Discipline ability'), 'Level 2 should include Discipline ability');

  console.log('✓ Class table parsing tests passed');
}

function testParseClassTableProgressive() {
  console.log('Testing progressive abilities...');

  const wilderHTML = fs.readFileSync(
    path.join(TOOLS_DIR, 'scrapers/test-fixtures/classes/wilder-page.html'),
    'utf-8'
  );

  const features = parseClassTable(wilderHTML);

  const level1 = features.get(1);
  console.assert(level1.includes('Wild surge'), 'Level 1 should include Wild surge');
  console.assert(level1.includes('psychic enervation'), 'Level 1 should include psychic enervation');

  const level3 = features.get(3);
  console.assert(level3.includes('Wild surge'), 'Level 3 should include Wild surge (progressive)');

  console.log('✓ Progressive abilities tests passed');
}

function testParseClassFeatures() {
  console.log('Testing class feature descriptions...');

  const psionHTML = fs.readFileSync(
    path.join(TOOLS_DIR, 'scrapers/test-fixtures/classes/psion-page.html'),
    'utf-8'
  );

  const featureNames = ['Discipline', 'Bonus feat', 'Discipline ability'];
  const descriptions = parseClassFeatures(psionHTML, featureNames);

  console.assert(descriptions.size === 3, `Expected 3 descriptions, got ${descriptions.size}`);
  console.assert(descriptions.has('Discipline'), 'Should have Discipline description');
  console.assert(descriptions.has('Bonus feat'), 'Should have Bonus feat description');

  const disciplineDesc = descriptions.get('Discipline');
  console.assert(disciplineDesc.includes('Every psion must decide'), 'Discipline description should contain expected text');

  console.log('✓ Class feature description parsing tests passed');
}

function testBuildClassAbility() {
  console.log('Testing class ability building...');

  const ability = buildClassAbility(
    'Discipline',
    1,
    'Psion',
    '<p><b>Discipline:</b> Every psion must decide at 1st level which psionic discipline he will specialize in.</p>'
  );

  console.assert(ability.name === 'Discipline', 'Name should be Discipline');
  console.assert(ability.type === 'feat', 'Type should be feat');
  console.assert(ability.system.subType === 'classFeat', 'SubType should be classFeat');
  console.assert(ability.system.associations.classes.includes('Psion'), 'Should associate with Psion');
  console.assert(ability.system.description.value.includes('Every psion'), 'Should have description');
  console.assert(ability._id.length === 16, 'Should have valid ID');
  console.assert(ability.system.abilityType === 'ex', 'Should default to ex');

  console.log('✓ Class ability building tests passed');
}

function testDetectAbilityType() {
  console.log('Testing ability type detection...');

  const exAbility = buildClassAbility('Test', 1, 'Psion', '<p>Test (Ex): Description</p>');
  console.assert(exAbility.system.abilityType === 'ex', 'Should detect Ex');

  const suAbility = buildClassAbility('Test', 1, 'Psion', '<p>Test (Su): Description</p>');
  console.assert(suAbility.system.abilityType === 'su', 'Should detect Su');

  const spAbility = buildClassAbility('Test', 1, 'Psion', '<p>Test (Sp): Description</p>');
  console.assert(spAbility.system.abilityType === 'sp', 'Should detect Sp');

  console.log('✓ Ability type detection tests passed');
}

function testBuildClassItem() {
  console.log('Testing class item building...');

  const classData = {
    name: 'Psion',
    hd: 'd6',
    bab: '1/2',
    saves: {
      fort: 'Poor',
      ref: 'Poor',
      will: 'Good'
    },
    skillsPerLevel: '2',
    alignment: 'Any',
    description: '<p>The psion learns and masters psionic powers.</p>',
    sources: [{ title: 'Ultimate Psionics', pages: '49-53' }]
  };

  const abilities = [
    { _id: 'abc123', name: 'Discipline', level: 1 },
    { _id: 'def456', name: 'Bonus feat', level: 1 },
    { _id: 'ghi789', name: 'Discipline ability', level: 2 }
  ];

  const featuresByLevel = new Map([
    [1, ['Discipline', 'Bonus feat']],
    [2, ['Discipline ability']]
  ]);

  const classItem = buildClassItem(classData, abilities, featuresByLevel);

  console.assert(classItem.name === 'Psion', 'Name should be Psion');
  console.assert(classItem.type === 'class', 'Type should be class');
  console.assert(classItem.system.hd === 6, 'HD should be 6');
  console.assert(classItem.system.bab === 'low', 'BAB should be low');
  console.assert(classItem.system.savingThrows.will.value === 'high', 'Will save should be high');
  console.assert(classItem.system.skillsPerLevel === 2, 'Skills should be 2');
  console.assert(classItem.system.links.classAssociations.length === 3, 'Should have 3 associations');
  console.assert(classItem.system.links.classAssociations[0].level === 1, 'First association level should be 1');
  console.assert(classItem.system.links.classAssociations[0].uuid.includes('abc123'), 'Should link to correct ability');

  console.log('✓ Class item building tests passed');
}

// Main execution
if (import.meta.url === `file://${process.argv[1]}`) {
  // Check if running tests or scraper
  const args = process.argv.slice(2);

  if (args.includes('--test')) {
    // Run tests
    testBABConversion();
    testSaveConversion();
    testExtractClassList();
    testParseClassTable();
    testParseClassTableProgressive();
    testParseClassFeatures();
    testBuildClassAbility();
    testDetectAbilityType();
    testBuildClassItem();
  } else {
    // Run scraper
    main().catch(error => {
      console.error('Fatal error:', error);
      process.exit(1);
    });
  }
}

export { buildClassFromHtml, parseClassStats, extractClassSkills, mapSkillsToCodes, extractProficiencies, parseManifesting };
