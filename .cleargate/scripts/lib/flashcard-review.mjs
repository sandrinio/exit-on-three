/**
 * flashcard-review.mjs — CR-146: keep FLASHCARD.md lean.
 *
 * Pure-ish helpers shared by flashcards.mjs (the writer), close_sprint.mjs (the Gate 4 block)
 * and suggest_improvements.mjs (the cleanup section). Nothing here writes a file.
 *
 *   - parseCards / lessonLength / citedItems: read the one-line card format
 *   - citeResolved: cards whose `fixed-by: <ID>` item is Completed
 *   - reviewedSet: card hashes an owner already archived or kept (sprint-runs/<id>/flashcard-review.json)
 *   - budgetList: the oldest unreviewed active cards once the log exceeds the budget
 *   - reviewBlock: the text Gate 4 prints
 */
import fs from 'node:fs';
import path from 'node:path';
import { cardHash } from './flashcard-gate.mjs';
import { findItemFile } from './proof.mjs';
import { extractWorkItemIds } from './work-item-id.mjs';
import { locateFrontmatterFence } from '../assert_story_files.mjs';

export const FLASHCARD_BUDGET = 400;
export const FLASHCARD_REVIEW_MAX = 25;
export const LESSON_MAX = 120;

const CARD_RE = /^(\d{4}-\d{2}-\d{2})\s+·\s+(.*?)\s+·\s+(.+)$/;
const DATE_START_RE = /^\d{4}-\d{2}-\d{2}/;
const CITE_TYPES = new Set(['BUG', 'CR', 'STORY', 'EPIC']);

function positiveInt(v, fallback) {
  if (typeof v !== 'string' || !/^\d+$/.test(v.trim())) return fallback;
  const n = parseInt(v, 10);
  return n > 0 ? n : fallback;
}

/** `{ budget, max }` from CLEARGATE_FLASHCARD_BUDGET / CLEARGATE_FLASHCARD_REVIEW_MAX. */
export function budgetFromEnv(env) {
  return {
    budget: positiveInt(env.CLEARGATE_FLASHCARD_BUDGET, FLASHCARD_BUDGET),
    max: positiveInt(env.CLEARGATE_FLASHCARD_REVIEW_MAX, FLASHCARD_REVIEW_MAX),
  };
}

/** `{ cards, archive }`: the live log and the cold archive beside it. */
export function flashcardPaths(repoRoot, env) {
  const cards = env.CLEARGATE_FLASHCARD_PATH
    ? path.resolve(env.CLEARGATE_FLASHCARD_PATH)
    : path.join(repoRoot, '.cleargate', 'FLASHCARD.md');
  return { cards, archive: path.join(path.dirname(cards), 'FLASHCARD-archive.md') };
}

/** Code points of a card body. */
export function lessonLength(body) {
  return [...body].length;
}

/**
 * Parse a FLASHCARD.md text. A card line matches CARD_RE; a line that starts with a date but
 * fails it is malformed (reported, never touched); anything else is header or prose.
 */
export function parseCards(text) {
  const cards = [];
  const malformed = [];
  text.split('\n').forEach((raw, index) => {
    const line = raw.trim();
    const m = line.match(CARD_RE);
    if (m) {
      const [, date, tags, body] = m;
      const marker = body.startsWith('[S]') ? '[S]' : body.startsWith('[R]') ? '[R]' : null;
      cards.push({ line, index, date, tags, marker, body, hash: cardHash(line) });
    } else if (DATE_START_RE.test(line)) {
      malformed.push(index);
    }
  });
  return { cards, malformed };
}

/** The ids after each `fixed-by:` token. Only BUG, CR, STORY and EPIC count. */
export function citedItems(body) {
  const out = [];
  for (const m of body.matchAll(/fixed-by:\s*(\S+)/g)) {
    for (const id of extractWorkItemIds(m[1])) {
      if (CITE_TYPES.has(id.split('-')[0]) && !out.includes(id)) out.push(id);
    }
  }
  return out;
}

function itemStatus(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const fence = locateFrontmatterFence(raw);
    if (!fence) return null;
    const m = raw.slice(fence.yamlStart, fence.yamlEnd).match(/^status:\s*"?([^"\n#]+?)"?\s*$/m);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

/** Active cards whose cited item is Completed; ids with no item file go to `missing`. */
export function citeResolved(cards, repoRoot) {
  const resolved = [];
  const missing = [];
  for (const card of cards) {
    if (card.marker) continue;
    let hit = null;
    for (const id of citedItems(card.body)) {
      const file = findItemFile(repoRoot, id);
      if (!file) {
        if (!missing.includes(id)) missing.push(id);
        continue;
      }
      if (!hit && itemStatus(file) === 'Completed') hit = id;
    }
    if (hit) resolved.push({ card, id: hit });
  }
  return { resolved, missing };
}

/** `{ hashes: Set, warnings }` from every sprint-runs/<id>/flashcard-review.json. */
export function reviewedSet(runsDir) {
  const hashes = new Set();
  const warnings = [];
  let names = [];
  try {
    names = fs.readdirSync(runsDir).sort();
  } catch {
    return { hashes, warnings };
  }
  for (const n of names) {
    const file = path.join(runsDir, n, 'flashcard-review.json');
    if (!fs.existsSync(file)) continue;
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const e of j.entries ?? []) if (e && typeof e.hash === 'string') hashes.add(e.hash);
    } catch (e) {
      warnings.push(`flashcard-review.json in ${n} is unreadable (${e.message})`);
    }
  }
  return { hashes, warnings };
}

/** The M oldest unreviewed active cards, only when active cards exceed the budget. */
export function budgetList(cards, hashes, { budget, max }) {
  const active = cards.filter((c) => !c.marker);
  if (active.length <= budget) return [];
  return active
    .filter((c) => !hashes.has(c.hash))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.index - a.index))
    .slice(0, max);
}

/** Active cards dated on or after `startDate` whose body exceeds the cap. */
export function overLengthSince(cards, startDate) {
  if (!startDate) return 0;
  return cards.filter((c) => !c.marker && c.date >= startDate && lessonLength(c.body) > LESSON_MAX).length;
}

function sprintStartDate(repoRoot, sprintId) {
  try {
    const file = findItemFile(repoRoot, sprintId);
    if (!file) return null;
    const raw = fs.readFileSync(file, 'utf8');
    const fence = locateFrontmatterFence(raw);
    if (!fence) return null;
    const m = raw.slice(fence.yamlStart, fence.yamlEnd).match(/^start_date:\s*"?(\d{4}-\d{2}-\d{2})/m);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

const brief = (c) => `${c.hash} ${c.date} ${c.tags} ${[...c.body].slice(0, 100).join('')}`;

/** The Gate 4 block. `text` is '' when there is nothing to ask the owner. */
export function reviewBlock({ repoRoot, sprintId, sprintDir, env }) {
  const { cards: cardsFile } = flashcardPaths(repoRoot, env);
  if (!fs.existsSync(cardsFile)) return { text: 'Flashcards: no FLASHCARD.md\n', warnings: [] };
  const { cards, malformed } = parseCards(fs.readFileSync(cardsFile, 'utf8'));
  const warnings = [];
  if (malformed.length) warnings.push(`FLASHCARD.md has ${malformed.length} malformed card line(s) (lines ${malformed.map((i) => i + 1).join(', ')}); left untouched`);
  const runsDir = env.CLEARGATE_SPRINT_RUNS_DIR ? path.resolve(env.CLEARGATE_SPRINT_RUNS_DIR) : path.dirname(sprintDir);
  const rev = reviewedSet(runsDir);
  warnings.push(...rev.warnings);

  const active = cards.filter((c) => !c.marker);
  const { budget, max } = budgetFromEnv(env);
  const { resolved, missing } = citeResolved(
    active.filter((c) => !rev.hashes.has(c.hash)),
    repoRoot,
  );
  const budgeted = budgetList(cards, rev.hashes, { budget, max });
  const k = overLengthSince(cards, sprintStartDate(repoRoot, sprintId));

  const lines = [];
  for (const r of resolved) lines.push(`  ${brief(r.card)} — fixed-by: ${r.id} (Completed)`);
  for (const id of missing) lines.push(`  fixed-by: ${id}: item not found`);
  for (const c of budgeted) lines.push(`  ${brief(c)} — oldest unreviewed`);
  if (lines.length === 0 && k === 0) return { text: '', warnings };

  const out = [`Flashcards: ${active.length} active card(s), budget ${budget}; ask the owner, per card, archive or keep:`, ...lines];
  if (k > 0) out.push(`  Over-length: ${k} card(s) dated since ${sprintStartDate(repoRoot, sprintId)} exceed ${LESSON_MAX} characters`);
  out.push(
    `    node .cleargate/scripts/flashcards.mjs archive --sprint ${sprintId} --cards <hash,...> --reason <resolved|stale|superseded|duplicate> [--ref <ID>]`,
    `    node .cleargate/scripts/flashcards.mjs keep --sprint ${sprintId} --cards <hash,...>`,
  );
  return { text: out.join('\n') + '\n', warnings };
}
