/**
 * The text and tables behind a manifester item, from a class page's Class Features section.
 *
 * PF1's "Sorcerer Spells" class feature is the model: the manifesting rules text, linking to the
 * class table and to the bonus power points table, both pages of the "Psionic Class Tables"
 * journal in the rules pack. All functions are pure (HTML in, HTML or documents out).
 */
import { stableId, CORE_VERSION } from "./common.mjs";

export const TABLES_JOURNAL_NAME = "Psionic Class Tables";
export const BONUS_TABLE_NAME = "Table: Ability Modifiers and Bonus Power Points";
export const TABLES_JOURNAL_ID = stableId(TABLES_JOURNAL_NAME);

const MANIFESTING_HEADINGS = ["Powers? Points/Day", "Powers Known", "Maximum Power Level Known"];
// A bold heading ending in a colon; some pages wrap the words in spans and anchors
const ANY_HEADING = /<b>((?:(?!<\/b>)[\s\S])*?)\s*:\s*<\/b>/g;

/** @param {string} className @returns {string} id of the journal page holding a class's table */
export const classTablePageId = (className) => stableId(`${TABLES_JOURNAL_NAME}.${className}`);
export const bonusTablePageId = () => stableId(`${TABLES_JOURNAL_NAME}.bonus`);

/**
 * The manifesting rules of a class: its Power Points/Day, Powers Known and Maximum Power Level
 * Known blocks, each up to the next class feature heading (a class may put other features
 * between them, as the Psion's Discipline). Empty when the page has none.
 * @param {string} section - Class Features section HTML
 * @returns {string} raw HTML, still to be cleaned
 */
export function extractManifestingHtml(section) {
  const isManifesting = (name) => {
    const text = name.replace(/<[^>]+>/g, "").trim();
    return MANIFESTING_HEADINGS.some((heading) => new RegExp(`^${heading}$`, "i").test(text));
  };
  const headings = [...section.matchAll(ANY_HEADING)];
  const blocks = headings.flatMap((heading, i) => {
    if (!isManifesting(heading[1])) return [];
    const end = headings[i + 1]?.index ?? section.length;
    // A cut before an editor's note leaves its opening tags dangling
    return [`<p>${section.slice(heading.index, end).replace(/(?:<(?:dl|dd|i|b)\b[^>]*>\s*)+$/, "")}`];
  });
  return blocks
    .join("")
    .replace(/<b>((?:(?!<\/b>)[\s\S])*?)<\/b>/g, (_all, inner) => `<b>${inner.replace(/<[^>]+>/g, "")}</b>`)
    .replace(/Powers Points\/Day/g, "Power Points/Day");
}

/**
 * The class table (level, saves, special, power points, powers known) as plain table HTML:
 * no attributes, no links.
 * @param {string} section - Class Features section HTML
 * @returns {string} table HTML, or "" when the page has none
 */
export function extractClassTable(section) {
  const table = section.match(/<table[^>]*>[\s\S]*?<\/table>/i)?.[0];
  if (!table) return "";
  return table
    // The wiki's title row ("Psionics") and caption: the journal page carries the title
    .replace(/<caption>[\s\S]*?<\/caption>/gi, "")
    .replace(/<tr[^>]*>\s*<th[^>]*>\s*<\/th>\s*<th[^>]*>\s*Psionics\s*<\/th>\s*<\/tr>/i, "")
    .replace(/<\/tbody>\s*<tbody>/gi, "")
    .replace(/<(table|thead|tbody|tr|th|td)\b[^>]*>/gi, (_tag, name) => `<${name.toLowerCase()}>`)
    .replace(/<\/?a\b[^>]*>/gi, "")
    .replace(/<\/?(?:span|small|sup)\b[^>]*>/gi, "")
    .replace(/\s*\n\s*/g, "")
    .trim();
}

/**
 * Bonus power points by class level and manifesting ability modifier:
 * floor(level x modifier / 2), as scripts/models/power-points.mjs.
 * @returns {string} table HTML
 */
export function bonusPowerPointsTable() {
  const modifiers = Array.from({ length: 10 }, (_, i) => i + 1);
  const header = `<tr><th>Class level</th>${modifiers.map((mod) => `<th>+${mod}</th>`).join("")}</tr>`;
  const rows = Array.from({ length: 20 }, (_, i) => i + 1).map((level) => {
    const cells = modifiers.map((mod) => `<td>${Math.floor(level * mod * 0.5)}</td>`).join("");
    return `<tr><td>${level}</td>${cells}</tr>`;
  });
  return `<table><tbody>${header}${rows.join("")}</tbody></table>`;
}

/**
 * Turn mentions of the class table ("Table: Vitalist", "Table 2-3: The Psion") and of the bonus
 * table into links to the journal pages. Links the wiki already put on them are replaced.
 * @param {string} html
 * @param {string} className
 * @returns {string}
 */
export function linkTables(html, className) {
  const link = (pageId, label) =>
    `@UUID[Compendium.pf1-psionics.rules.JournalEntry.${TABLES_JOURNAL_ID}.JournalEntryPage.${pageId}]{${label}}`;
  const unlinked = html.replace(/<a\b[^>]*>(Table[^<]*)<\/a>/g, "$1");
  const bonusTable = new RegExp("Table(?: \\d+-\\d+)?: Ability Modifiers and Bonus Power Points", "g");
  const classTable = new RegExp(`Table(?: \\d+-\\d+)?: (?:The )?${className}\\b`, "g");
  return unlinked
    .replace(bonusTable, (label) => link(bonusTablePageId(), label))
    .replace(classTable, (label) => link(classTablePageId(className), label));
}

/**
 * The rules journal holding the class tables.
 * @param {{className: string, tableHtml: string}[]} classTables
 * @returns {object} v12 journal entry with a page per class table and one for the bonus table
 */
export function buildTablesJournal(classTables) {
  const pageSources = [
    ...classTables.map(({ className, tableHtml }) => ({ id: classTablePageId(className), name: `Table: ${className}`, content: tableHtml })),
    { id: bonusTablePageId(), name: BONUS_TABLE_NAME, content: bonusPowerPointsTable() },
  ].sort((a, b) => a.name.localeCompare(b.name));

  const pages = pageSources.map((page, index) => ({
    _id: page.id,
    _key: `!journal.pages!${TABLES_JOURNAL_ID}.${page.id}`,
    _stats: { coreVersion: CORE_VERSION },
    name: page.name,
    type: "text",
    title: { show: true, level: 1 },
    text: { format: 1, content: page.content },
    sort: (index + 1) * 100000,
    ownership: { default: -1 },
    flags: {},
    system: {},
    image: {},
    video: { controls: true, volume: 0.5 },
    src: null,
    category: null,
  }));

  return {
    _id: TABLES_JOURNAL_ID,
    _key: `!journal!${TABLES_JOURNAL_ID}`,
    _stats: { coreVersion: CORE_VERSION },
    name: TABLES_JOURNAL_NAME,
    pages,
  };
}
