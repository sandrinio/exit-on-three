#!/usr/bin/env node
/**
 * suggest_improvements.mjs — Generate stable improvement suggestions from REPORT.md
 *
 * Usage: node suggest_improvements.mjs [<sprint-id>]
 *        node suggest_improvements.mjs [<sprint-id>] --skill-candidates
 *        node suggest_improvements.mjs [<sprint-id>] --flashcard-cleanup
 *
 * Without a sprint id: the highest-numbered run whose state.json says Completed.
 *
 * Reads:
 *   - .cleargate/sprint-runs/<id>/REPORT.md Framework Self-Assessment tables
 *   - .cleargate/sprint-runs/<prev-id>/improvement-suggestions.md (if present, for context)
 *
 * Emits:
 *   - .cleargate/sprint-runs/<id>/improvement-suggestions.md
 *     with stable SUG-<sprint>-<n> IDs (default mode)
 *     or appends ## Skill Creation Candidates (--skill-candidates mode)
 *     or appends ## FLASHCARD Cleanup Candidates (--flashcard-cleanup mode)
 *
 * Every mode also rewrites two sections at the top of the file (CR-157):
 *   ## Decisions  — at most three observations recurring in this run and the completed run before it
 *   ## Full list  — every source of those two runs, linked once
 * Each mode writes the file once, and not at all when nothing changed. Only this run's file is written
 * (plus the lessons register in default mode).
 *
 * Append-only idempotency (R5):
 *   - IDs are derived from a stable hash of (category, title) tuple
 *   - Re-running produces zero new entries if all suggestions already captured
 *   - Script exits 0 in both cases
 *
 * Note: "section" as used in Framework Self-Assessment table extraction refers to the Framework Self-Assessment
 * subsections: Templates, Handoffs, Skills, Process, Tooling.
 *
 * Test seams (CR-022 M6):
 *   CLEARGATE_FLASHCARD_PATH=<path>   — override .cleargate/FLASHCARD.md path
 *   CLEARGATE_REPO_ROOT=<path>        — repo root for cited-item lookups in the flashcard-cleanup mode
 *   CLEARGATE_FLASHCARD_BUDGET / CLEARGATE_FLASHCARD_REVIEW_MAX — budget list bounds (400 / 25)
 *   CLEARGATE_SPRINT_RUNS_DIR=<path>  — override .cleargate/sprint-runs/ root for sibling lookups
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { reportFilename } from './lib/report-filename.mjs';
import { parseCards, citeResolved, budgetList, budgetFromEnv, reviewedSet, flashcardPaths } from './lib/flashcard-review.mjs';
import { recordSelfAssessmentLessons, recordDeferredLessons, routeRepeats, resolveRegisterPath, parseRegister, hasPendingProposal, STATUSES } from './lib/lessons.mjs';
import { extractWorkItemIds } from './lib/work-item-id.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

// Framework Self-Assessment subsection names used in sprint_report.md template
const SELF_ASSESSMENT_SECTIONS = ['Templates', 'Handoffs', 'Skills', 'Process', 'Tooling'];

/**
 * Generate a stable short hash from a string.
 * Used for SUG ID stability — same (category, title) always produces same ID.
 * @param {string} input
 * @returns {string} 6-char hex
 */
function stableHash(input) {
  return createHash('sha256').update(input).digest('hex').slice(0, 6);
}

/**
 * Parse the Framework Self-Assessment section (found by title) from REPORT.md content.
 * Extracts Yellow/Red-rated rows as improvement candidates.
 * @param {string} content
 * @returns {{ category: string, item: string, rating: string, notes: string }[]}
 */
function parseSelfAssessment(content) {
  const suggestions = [];

  // Find the Framework Self-Assessment section by title, whatever number follows '##',
  // ending at the next '## ' heading (not '###')
  const selfAssessmentMatch = content.match(
    /^##[ \t]+(?:§\d+[ \t]+)?Framework Self-Assessment[^\n]*\n([\s\S]*?)(?=^##[ \t]|(?![\s\S]))/m
  );
  if (!selfAssessmentMatch) return suggestions;

  const sectionContent = selfAssessmentMatch[1];

  // Extract each subsection table
  for (const category of SELF_ASSESSMENT_SECTIONS) {
    // Find table rows under the category header
    // Pattern: ### <category>\n | <item> | <rating> | <notes> |
    const categoryMatch = sectionContent.match(
      new RegExp(`###\\s+${category}\\s*\\n([\\s\\S]*?)(?=###|$)`, 'i')
    );
    if (!categoryMatch) continue;

    const tableContent = categoryMatch[1];
    // Parse table rows (skip header rows with ---)
    const rows = tableContent.split('\n').filter(l => l.startsWith('|') && !l.includes('---'));

    for (const row of rows) {
      const cells = row.split('|').map(c => c.trim()).filter(Boolean);
      if (cells.length < 2) continue;

      const item = cells[0];
      const rating = cells[1] || '';
      const notes = cells[2] || '';

      // Only flag Yellow or Red items as needing improvement
      if (/^\s*\**(yellow|red)\b/i.test(rating)) {
        // Skip header rows
        if (item === 'Item' || item === '---') continue;
        suggestions.push({ category, item, rating, notes });
      }
    }
  }

  return suggestions;
}

/**
 * Parse existing improvement-suggestions.md to extract already-captured SUG and CAND IDs.
 * @param {string} content
 * @returns {Set<string>} Set of SUG/CAND IDs
 */
function parseExistingIds(content) {
  const ids = new Set();
  // Match SUG-<sprint>-<n> patterns (default mode)
  const sugMatches = content.matchAll(/SUG-[A-Z0-9-]+-\d+/g);
  for (const m of sugMatches) {
    ids.add(m[0]);
  }
  // Match CAND-<sprint>-[SF]<n> patterns (--skill-candidates / --flashcard-cleanup modes)
  const candMatches = content.matchAll(/CAND-[A-Z0-9-]+-[SF]\d+/g);
  for (const m of candMatches) {
    ids.add(m[0]);
  }
  return ids;
}

/**
 * Atomic write using tmp+rename pattern.
 * @param {string} filePath
 * @param {string} content
 */
function atomicWrite(filePath, content) {
  const tmpFile = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpFile, content, 'utf8');
  fs.renameSync(tmpFile, filePath);
}

// ── CR-157: completed runs ────────────────────────────────────────────────────

/** The number of a `SPRINT-<digits>` id, else null. Compared as a number, so SPRINT-9 is before SPRINT-10. */
function runNumber(name) {
  const m = /^SPRINT-(\d+)$/.exec(name);
  return m ? Number(m[1]) : null;
}

/** sprint_status of a run folder; null without a state.json; a phrase when it cannot vouch for this run. */
function runState(dir, name) {
  try {
    const st = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    if (st.sprint_id !== undefined && st.sprint_id !== name) return `a copy of ${st.sprint_id}`;
    return typeof st.sprint_status === 'string' ? st.sprint_status : 'unreadable';
  } catch (e) {
    return e.code === 'ENOENT' ? null : 'unreadable';
  }
}

function describeRun(dir, name) {
  return { name, n: runNumber(name), dir, state: runState(dir, name) };
}

const isCompleted = (run) => run.n !== null && run.state === 'Completed';

/** "the state.json of SPRINT-50": the runs whose completion is not known, or '' when there are none. */
const unreadableStates = (runs) => {
  const names = runs.filter((r) => r.state === 'unreadable').map((r) => r.name);
  return names.length > 0 ? `the state.json of ${names.join(', ')}` : '';
};

/**
 * The sprint run folders, in number order whatever order the system lists them in. `_off-sprint`,
 * hidden folders and suffixed copies of a numbered run (SPRINT-50-copy) are not runs.
 */
function listRuns(runsDir) {
  let names = [];
  try { names = fs.readdirSync(runsDir); } catch { return []; }
  return names
    .filter((name) => /^SPRINT-/.test(name) && !/^SPRINT-\d+\D/.test(name))
    .filter((name) => {
      try { return fs.statSync(path.join(runsDir, name)).isDirectory(); } catch { return false; }
    })
    .map((name) => describeRun(path.join(runsDir, name), name))
    .sort((a, b) => (a.n ?? 0) - (b.n ?? 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// ── CR-157: the suggestions file ──────────────────────────────────────────────

const fileHeader = (sprintId) =>
  `# Improvement Suggestions — ${sprintId}\n\nGenerated by \`suggest_improvements.mjs\`. Append-only; IDs are stable.\nVocabulary: Templates | Handoffs | Skills | Process | Tooling\n\n---\n\n`;

/**
 * A section this script wrote: the heading followed by its generated-by comment, up to the next `## `.
 * A person's own section of the same name has no comment and is never touched.
 */
function ownedSection(text, heading) {
  const m = new RegExp(`^## ${heading}[ \\t]*\\r?\\n(?:[ \\t]*\\r?\\n)*<!-- generated-by: suggest_improvements\\.mjs`, 'm').exec(text);
  if (!m) return null;
  const next = /^## /m.exec(text.slice(m.index + 3));
  return { start: m.index, end: next ? m.index + 3 + next.index : text.length };
}

const unix = (text) => text.replace(/\r\n/g, '\n');

/** `block` after `text` and a blank line. Nothing of `text` is trimmed: it may be hand-written. */
function appendBlock(text, block) {
  return text + (/\n\r?\n$/.test(text) ? '' : text.endsWith('\n') ? '\n' : '\n\n') + block;
}

/** Put `section` where our section of that name stands, or at the end. Same content: text unchanged. */
function replaceSection(text, heading, section) {
  const s = ownedSection(text, heading);
  if (!s) return appendBlock(text, section);
  if (unix(text.slice(s.start, s.end)).trimEnd() === section.trimEnd()) return text;
  const tail = text.slice(s.end);
  return text.slice(0, s.start) + section + (tail ? '\n' + tail : '');
}

function withoutSummary(text) {
  let out = text;
  for (const heading of ['Decisions', 'Full list']) {
    for (let s = ownedSection(out, heading); s; s = ownedSection(out, heading)) {
      out = out.slice(0, s.start) + out.slice(s.end);
    }
  }
  return out;
}

/** The file without the two summary sections, or null when there is no file. */
function readBody(file) {
  return fs.existsSync(file) ? withoutSummary(fs.readFileSync(file, 'utf8')) : null;
}

/** Add the summary before the first `## ` heading and write, once, only when the file would change. */
function saveSuggestions(run, runsDir, file, body) {
  const summary = summaryLines(run, runsDir, body);
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const at = /^## /m.exec(body)?.index ?? body.length;
  const pre = body.slice(0, at);
  const gap = pre === '' || pre.endsWith('\n') ? '' : eol + eol;
  const next = pre + gap + summary.join(eol) + eol + body.slice(at);
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== next) atomicWrite(file, next);
}

// ── CR-157: sources, groups and the two summary sections ──────────────────────

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The anchor a Markdown host gives a heading. */
const anchorOf = (heading) => heading.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, '').replace(/ /g, '-');

/** The same key lib/lessons.mjs gives a self-assessment row (its rowKey of `<category>`, `<item>`). */
const lessonKey = (title) => title.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * The observations of one run's file: its SUG entries and cleanup and skill candidates. Only ids that
 * carry the run's own name count; of a doubled id the first wins.
 */
function readSources(text, run) {
  const heading = new RegExp(`^(?:## (SUG-${escapeRegExp(run)}-(\\d+)) — |### (CAND-${escapeRegExp(run)}-([FS])(\\d+)): )(.*)$`);
  const lines = text.split(/\r?\n/);
  const seen = new Set();
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = heading.exec(lines[i]);
    if (!m) continue;
    const id = m[1] ?? m[3];
    if (seen.has(id)) continue;
    seen.add(id);
    let hash = '';
    let card = '';
    for (let j = i + 1; j < lines.length && !/^#{2,3} /.test(lines[j]); j++) {
      hash ||= /^<!-- hash:([0-9a-f]+) -->/.exec(lines[j])?.[1] ?? '';
      card ||= /^\*\*Card hash:\*\* (\S+)/.exec(lines[j])?.[1] ?? '';
    }
    const kind = m[1] ? 'sug' : m[4] === 'F' ? 'card' : 'skill';
    const title = m[6].trim();
    out.push({
      id, run, kind, title, card,
      no: Number(m[2] ?? m[5]),
      key: kind === 'sug' ? lessonKey(title) : `${kind}|${hash || id}`,
      anchor: anchorOf(lines[i].replace(/^#+ /, '')),
    });
  }
  return out;
}

/** Oldest first: run number, then CAND before SUG, then the entry number. */
function olderSource(a, b) {
  return (runNumber(a.run) ?? 0) - (runNumber(b.run) ?? 0)
    || (a.id.startsWith('SUG') ? 1 : 0) - (b.id.startsWith('SUG') ? 1 : 0)
    || a.no - b.no
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** The lessons register, read only. `unreadable` is not the same as absent. */
function readLessons() {
  const file = resolveRegisterPath(REPO_ROOT, process.env.CLEARGATE_LESSONS_PATH);
  try {
    return { file, entries: parseRegister(unix(fs.readFileSync(file, 'utf8'))).entries, unreadable: false };
  } catch (e) {
    return { file, entries: [], unreadable: e.code !== 'ENOENT' };
  }
}

/** What the register says about a group. Only SUG observations can have a lesson. */
function judge(group, register) {
  const none = { action: 'not decided', owner: 'not recorded', check: 'not recorded', disposition: 'undecided', lesson: null };
  if (group.kind !== 'sug') return none;
  if (register.unreadable) {
    return { ...none, action: 'not known', owner: 'not known', check: 'not known', disposition: 'not known: register unreadable' };
  }
  const number = (e) => Number(e.id.slice(4));
  const lesson = register.entries.filter((e) => e.key === group.key).sort((a, b) => number(b) - number(a))[0];
  if (!lesson) return none;
  const field = (name) => (lesson.fields[name] ?? []).map((v) => v.trim()).filter((v) => v !== '' && v !== '—').join('; ');
  const [first, second] = lesson.status === 'rejected' ? ['reason', 'change'] : ['change', 'reason'];
  return {
    action: field(first) || field(second) || none.action,
    owner: field('owner') || none.owner,
    check: field('check') || none.check,
    disposition: STATUSES.includes(lesson.status) ? lesson.status : `not known: status "${lesson.status}"`,
    lesson,
    fixes: extractWorkItemIds(field('fix belongs in')),
  };
}

const cell = (value) => String(value).replace(/\s*[\r\n]+\s*/g, ' ').replace(/</g, '&lt;').replace(/\|/g, '&#124;');

const linkTarget = (from, to) =>
  encodeURI(path.relative(from, to).split(path.sep).join('/')).replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/#/g, '%23');

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Why a run that is not Completed gets no decision, in the words that follow its id. */
function unfinishedPhrase(state) {
  if (state === null) return 'is without a completion record';
  if (state === 'unreadable') return 'has an unreadable state.json';
  return `is ${state}`;
}

const cleanupHash = (line) => stableHash(`flashcard|${line.slice(0, 80)}`);

/** The cards the cleanup scan proposes: cited item Completed, or oldest unreviewed over the budget. */
function cleanupCandidates(cards, runsDir, max) {
  // CR-146: the root is a test seam within this function only (staged scripts resolve REPO_ROOT
  // to their own directory, not the repo under test).
  const root = process.env.CLEARGATE_REPO_ROOT ? path.resolve(process.env.CLEARGATE_REPO_ROOT) : REPO_ROOT;
  const reviewed = reviewedSet(runsDir).hashes;
  const limits = budgetFromEnv(process.env);
  return {
    resolved: citeResolved(cards.filter((c) => !c.marker && !reviewed.has(c.hash)), root).resolved,
    budget: budgetList(cards, reviewed, { ...limits, max: max ?? limits.max }),
  };
}

const flashcardFile = () =>
  flashcardPaths(process.env.CLEARGATE_REPO_ROOT ? path.resolve(process.env.CLEARGATE_REPO_ROOT) : REPO_ROOT, process.env).cards;

/** What a cleanup entry says about each card that is due. */
function cleanupEntries({ resolved, budget }) {
  return [
    ...resolved.map((r) => ({
      entry: r.card.line, cardHash: r.card.hash, lesson: r.card.body,
      category: `resolved (fixed-by: ${r.id})`,
      reason: `cited item ${r.id} is Completed`, archiveReason: 'resolved',
    })),
    ...budget.map((c) => ({
      entry: c.line, cardHash: c.hash, lesson: c.body, category: 'budget',
      reason: 'oldest unreviewed card while the log is over its budget', archiveReason: 'stale',
    })),
  ];
}

const entryMarker = (block) => /^<!-- hash:([0-9a-f]+) -->/m.exec(block)?.[1] ?? '';
const entryCard = (block) => /^\*\*Card hash:\*\* (\S+)/m.exec(block)?.[1] ?? '';

/** Every card hash the log still knows: active cards and the stubs archived ones leave behind. */
const liveCards = (cards) => new Set(cards.map((c) =>
  c.marker ? /^\[[SR]\] -> FLASHCARD-archive\.md#([0-9a-f]+)$/.exec(c.body)?.[1] : c.hash).filter(Boolean));

/** The log as the cleanup scan sees it, or null when it cannot be read. */
function cardLog(runsDir) {
  try {
    const { cards } = parseCards(fs.readFileSync(flashcardFile(), 'utf8'));
    const due = cleanupEntries(cleanupCandidates(cards, runsDir, Infinity));
    return {
      active: cards.filter((c) => !c.marker).map((c) => ({ hash: c.hash, key: `card|${cleanupHash(c.line)}` })),
      live: liveCards(cards),
      due: new Set(due.map((c) => c.cardHash)),
    };
  } catch {
    return null;
  }
}

/** The cards that open the way this group's do and have no listing of their own in it. */
const unlisted = (group, log) => log.active.filter((c) => c.key === group.key && !group.rows.includes(c.hash));

/**
 * Null while a listed card is still due, else what became of it. The card is judged by its newest
 * listing whose hash the log still has. With none, its text changed or it is gone, and the cards
 * that open the same way say which.
 */
function closedCard(group, log, reviewed) {
  const listed = group.sources.map((s) => s.card).filter(Boolean).reverse();
  const newest = listed.find((h) => log.live.has(h));
  const judged = newest ? [newest] : unlisted(group, log).map((c) => c.hash);
  if (judged.some((h) => log.due.has(h))) return null;
  // Several cards opening this way: a review of one of them is not known to be this card's.
  const known = newest ? judged : [...listed.slice(0, 1), ...(judged.length === 1 ? judged : [])];
  return known.some((h) => reviewed.has(h)) ? 'card archived or kept' : 'no longer proposed';
}

/** Two cards that open the same way share an entry hash; the listings of two known cards stay apart. */
function splitByCard(group, log) {
  if (group.kind !== 'card' || !log) return [group];
  const rows = [...new Set(group.sources.map((s) => s.card).filter((h) => log.live.has(h)))];
  const whole = { ...group, rows };
  if (rows.length + unlisted(whole, log).length < 2) return [whole];
  return [...rows.map((h) => group.sources.filter((s) => s.card === h)), group.sources.filter((s) => !rows.includes(s.card))]
    .filter((sources) => sources.length > 0).map((sources) => ({ ...whole, sources }));
}

/**
 * The `## Decisions` and `## Full list` lines for one run, from its own body and the completed run
 * before it. A decision needs two distinct completed runs; rows are never padded.
 */
function summaryLines(run, runsDir, body) {
  const before = run.n === null ? [] : listRuns(runsDir).filter((r) => r.n !== null && r.n < run.n);
  const previous = before.filter(isCompleted).pop() ?? null;
  // A run after `previous` with an unreadable state.json may be the real predecessor.
  const unknown = unreadableStates(before.filter((r) => previous === null || r.n > previous.n));
  const previousFile = previous && path.join(previous.dir, 'improvement-suggestions.md');
  let previousText = null;
  let missing = '';
  if (previous) {
    try {
      previousText = fs.readFileSync(previousFile, 'utf8');
    } catch (e) {
      missing = e.code === 'ENOENT'
        ? `${previous.name} has no improvement-suggestions.md`
        : `the improvement-suggestions.md of ${previous.name} is unreadable`;
    }
  }

  const sources = [
    ...readSources(body, run.name),
    ...(previousText === null ? [] : readSources(previousText, previous.name)),
  ].sort(olderSource);
  const counted = new Set([previous, run].filter((r) => r && isCompleted(r)).map((r) => r.name));
  const sprints = (g) => new Set(g.sources.map((s) => s.run).filter((name) => counted.has(name))).size;
  const rank = (a, b) => sprints(b) - sprints(a) || b.sources.length - a.sources.length || olderSource(a.sources[0], b.sources[0]);

  const reviewed = reviewedSet(runsDir);
  const log = cardLog(runsDir);
  const groups = new Map();
  for (const s of sources) {
    if (!groups.has(s.key)) groups.set(s.key, { key: s.key, kind: s.kind, title: s.title, sources: [] });
    groups.get(s.key).sources.push(s);
  }
  const all = [...groups.values()].flatMap((g) => splitByCard(g, log));
  // An entry stays in the file when its card is archived, kept or no longer due: only the scan says it is open.
  for (const g of all) g.closed = g.kind === 'card' && log !== null ? closedCard(g, log, reviewed.hashes) : null;
  const register = readLessons();
  const disposition = (g, j) => {
    if (g.closed) return g.closed;
    if (g.kind === 'card' && log === null) return 'not known: FLASHCARD.md unreadable';
    if (g.kind === 'card' && reviewed.warnings.length > 0) return 'not known: a flashcard review file is unreadable';
    return j.disposition;
  };

  // Cleanup cards recurring together are one decision, not one each.
  const recurring = all.filter((g) => g.kind === 'sug' && sprints(g) > 1);
  const again = all.filter((g) => g.kind === 'card' && !g.closed && sprints(g) > 1);
  if (again.length > 0) {
    recurring.push({
      kind: 'card',
      title: `Flashcard cleanup: ${plural(again.length, 'card')} listed again`,
      sources: again.flatMap((g) => g.sources).sort(olderSource),
    });
  }
  recurring.sort(rank);

  const both = previousText === null ? run.name : `${run.name} and ${previous.name}`;
  const lines = [
    '## Decisions',
    '',
    '<!-- generated-by: suggest_improvements.mjs; rewritten on every run. Decide in .cleargate/lessons.md, cleanup with flashcards.mjs. -->',
    '',
  ];
  if (recurring.length === 0) {
    if (!isCompleted(run)) lines.push(`No decisions. ${run.name} ${unfinishedPhrase(run.state)}, so its observations are listed below but not counted.`);
    else if (unknown) lines.push(`No decisions. What recurs is not known: ${unknown} is unreadable.`);
    else if (!previous) lines.push(`No decisions. There is no completed run before ${run.name} to compare with.`);
    else if (missing) lines.push(`No decisions. What recurs is not known: ${missing}.`);
    else lines.push(`No decisions. Nothing recurs in ${both}.`);
  } else {
    lines.push(`Recurring in ${both}, most frequent first.`, '',
      '| # | Observation | Seen in | Action | Owner | Check | Disposition | Prior fix |',
      '|---|---|---|---|---|---|---|---|');
    recurring.slice(0, 3).forEach((g, i) => {
      const j = judge(g, register);
      const seen = `${plural(sprints(g), 'sprint')}, ${plural(g.sources.length, 'source')}, oldest ${g.sources[0].id}`
        + (j.lesson && hasPendingProposal(j.lesson) ? '; reopen proposed' : '');
      const prior = j.lesson
        ? [`[${j.lesson.id}](${linkTarget(run.dir, register.file)})`, ...j.fixes].join(', ')
        : g.kind === 'sug' && register.unreadable ? 'not known' : 'none';
      const row = [i + 1, g.title, seen, j.action, j.owner, j.check, disposition(g, j)].map(cell);
      lines.push(`| ${[...row, prior].join(' | ')} |`);
    });
    if (recurring.length > 3) lines.push('', `${recurring.length - 3} more recurring in the full list.`);
  }

  lines.push('', '## Full list', '',
    '<!-- generated-by: suggest_improvements.mjs; rewritten on every run. Each source is linked once. -->', '',
    `${plural(sources.length, 'source')} from ${both}.`, '');
  if (missing) lines.push(`Not read: ${missing}.`, '');
  if (unknown) lines.push(`Not read: ${unknown} is unreadable, so the run before ${run.name} is not known for certain.`, '');
  if (all.length > 0) {
    lines.push('| Observation | Completed sprints | Disposition | Sources |', '|---|---|---|---|');
    const prefix = { sug: '', card: 'Cleanup: ', skill: 'Skill: ' };
    for (const g of all.sort(rank)) {
      const j = judge(g, register);
      const links = g.sources.map((s) =>
        `[${s.id}](${s.run === run.name ? '' : linkTarget(run.dir, previousFile)}#${s.anchor})`);
      const state = disposition(g, j) + (j.lesson ? ` (${j.lesson.id})` : '');
      lines.push(`| ${cell(prefix[g.kind] + g.title)} | ${sprints(g)} | ${cell(state)} | ${links.join(', ')} |`);
    }
    lines.push('');
  }
  return lines;
}

/**
 * Read all ledger entries from a token-ledger.jsonl file.
 * @param {string} ledgerPath
 * @returns {{ work_item_id: string, agent_type: string, session_id?: string, sprint_id?: string }[]}
 */
function readLedgerEntries(ledgerPath) {
  if (!fs.existsSync(ledgerPath)) return [];
  const lines = fs.readFileSync(ledgerPath, 'utf8').split('\n').filter(l => l.trim());
  const entries = [];
  for (const line of lines) {
    try {
      const entry = JSON.parse(line);
      if (entry.work_item_id && entry.agent_type) {
        entries.push({
          work_item_id: entry.work_item_id,
          agent_type: entry.agent_type,
          session_id: entry.session_id ?? '',
          sprint_id: entry.sprint_id ?? '',
        });
      }
    } catch { /* skip malformed lines */ }
  }
  return entries;
}

/**
 * Check if a (work_item_id|agent_type) bucket is a session-attribution artifact.
 *
 * Session-shared filter (CR-056): When multiple Architect (or other agent) dispatches run
 * within the same session, the token ledger attributes them all to the same bucket keyed
 * by the first-merged work_item_id. The canonical example is "CR-045 × architect" in
 * SPRINT-23/SPRINT-24 — all 17 entries share the SAME session_id 48aa90c9-..., making
 * them one session mis-attributed as 17 distinct repeats.
 *
 * Rule: session-attribution artifact if ALL entries with a known session_id share the
 * SAME session_id (i.e., exactly 1 distinct session across all entries). When multiple
 * distinct sessions are present, there is genuine independent repetition.
 *
 * Known false-positive class: "CR-045 × architect" — 17 entries, 1 session UUID.
 *
 * @param {{ session_id?: string }[]} entries all entries for this bucket (across sprints)
 * @returns {boolean} true if bucket should be filtered as session-shared artifact
 */
function isSessionShared(entries) {
  if (entries.length < 3) return false;
  const distinctSessions = new Set(
    entries.map(e => e.session_id ?? '').filter(s => s !== '')
  );
  // If exactly 1 distinct session accounts for all entries, this is a session-attribution artifact
  return distinctSessions.size === 1;
}

/**
 * Scan token-ledger.jsonl and FLASHCARD.md for skill creation candidates.
 *
 * Heuristic (CR-056 tightened):
 *   1. Session-shared filter: if ≥2 of ≥3 entries for a bucket share the same
 *      session_id → skip (token-attribution artifact, not a real recurring pattern).
 *      Known false-positive class: "CR-045 × architect" from SPRINT-23/SPRINT-24 —
 *      all 17 entries share session_id 48aa90c9-... (session-shared).
 *   2. Cross-sprint aggregation by run folder (CR-157): only Completed runs up to this one count.
 *      ≥3 rows across ≥2 distinct runs. Off-sprint, unfinished, copied and later runs count for nothing.
 *   3. Cross-sprint dedup: a candidate whose hash stands in an earlier run's
 *      improvement-suggestions.md is not flagged again.
 *   4. A pattern that needs runs without a state.json, and a FLASHCARD "also do" phrase, are named
 *      as "Not recommended": no id, no proposed skill.
 *
 * Appends or replaces the "## Skill Creation Candidates" section in improvement-suggestions.md.
 * @param {{ name: string, n: number|null, dir: string, state: string|null }} run
 * @param {string} runsDir
 * @param {string} suggestionsFile
 */
function scanSkillCandidates(run, runsDir, suggestionsFile) {
  const sprintId = run.name;
  const flashcardPath = process.env.CLEARGATE_FLASHCARD_PATH
    ? path.resolve(process.env.CLEARGATE_FLASHCARD_PATH)
    : path.join(REPO_ROOT, '.cleargate', 'FLASHCARD.md');

  // ── Step 1: this run and the runs before it, in number order ─────────────────
  const earlier = listRuns(runsDir).filter((r) =>
    r.name !== sprintId && path.resolve(r.dir) !== run.dir && (run.n === null || (r.n !== null && r.n < run.n)));
  const priorSuggestionsContents = [];
  for (const r of earlier) {
    try {
      priorSuggestionsContents.push(fs.readFileSync(path.join(r.dir, 'improvement-suggestions.md'), 'utf8'));
    } catch { /* none, or unreadable */ }
  }

  // ── Step 2: ledger rows by (work_item_id|agent_type), counted by run folder ──
  /** @type {Map<string, { done: object[], doneRuns: Set<string>, other: object[], otherRuns: Set<string> }>} */
  const buckets = new Map();
  for (const r of [...earlier, run]) {
    const counts = isCompleted(r);
    if (!counts && r.state !== null) continue;
    for (const e of readLedgerEntries(path.join(r.dir, 'token-ledger.jsonl'))) {
      const key = `${e.work_item_id}|${e.agent_type}`;
      if (!buckets.has(key)) buckets.set(key, { done: [], doneRuns: new Set(), other: [], otherRuns: new Set() });
      const b = buckets.get(key);
      (counts ? b.done : b.other).push(e);
      (counts ? b.doneRuns : b.otherRuns).add(r.name);
    }
  }

  // ── Step 3: apply heuristic filters ──────────────────────────────────────────
  // Threshold: ≥3 rows AND ≥2 distinct runs AND NOT session-shared
  const enough = (rows, runCount) => rows.length >= 3 && runCount >= 2 && !isSessionShared(rows);
  const repeated = [];
  const unrecorded = [];
  for (const [key, b] of buckets) {
    if (enough(b.done, b.doneRuns.size)) repeated.push([key, b]);
    else if (b.other.length > 0 && enough([...b.done, ...b.other], b.doneRuns.size + b.otherRuns.size)) unrecorded.push([key, b]);
  }

  // Grep FLASHCARD.md for "also do" patterns
  const alsoDoMatches = [];
  if (fs.existsSync(flashcardPath)) {
    const fcContent = fs.readFileSync(flashcardPath, 'utf8');
    const lines = fcContent.split('\n');
    for (const line of lines) {
      if (/remember to also|also do X|also need to/i.test(line)) {
        alsoDoMatches.push(line.trim());
      }
    }
  }

  const body = readBody(suggestionsFile) ?? fileHeader(sprintId);
  const own = ownedSection(body, 'Skill Creation Candidates');
  // Our own section is about to be replaced, so it must not count as "already captured".
  const elsewhere = own ? body.slice(0, own.start) + body.slice(own.end) : body;

  /**
   * Check if a hash already appears in current sprint's suggestions OR an earlier sprint's.
   * @param {string} hash
   * @returns {boolean}
   */
  function hashAlreadySeen(hash) {
    const marker = `<!-- hash:${hash} -->`;
    return elsewhere.includes(marker) || priorSuggestionsContents.some((c) => c.includes(marker));
  }

  // A candidate keeps the id it had in our section; a new one takes the next free number.
  const kept = new Map();
  let lastN = 0;
  for (const block of own ? unix(body.slice(own.start, own.end)).split(/^(?=### CAND-)/m).slice(1) : []) {
    const n = Number(/^### CAND-\S+?-S(\d+):/.exec(block)?.[1] ?? 0);
    const hash = /^<!-- hash:([0-9a-f]+) -->/m.exec(block)?.[1];
    lastN = Math.max(lastN, n);
    // The section's last block is followed by the "Not recommended" and "Not known" lines, which are not part of it.
    if (hash && n > 0) kept.set(hash, { n, block: block.split(/^(?=Not recommended, |Not known: )/m)[0].trimEnd() });
  }

  // Build the candidates
  const candidates = [];
  for (const [key, bucket] of repeated) {
    const [workItemId, agentType] = key.split('|');
    const hash = stableHash(`skill|${key}`);
    if (hashAlreadySeen(hash)) continue;
    const before = kept.get(hash);
    const n = before?.n ?? ++lastN;
    const pattern = `**Pattern detected:** ${workItemId} × ${agentType} repeated ≥3× across ≥2 distinct sprints (${[...bucket.doneRuns].join(', ')})`;
    const block = before?.block.includes(pattern) ? before.block : [
      `### CAND-${sprintId}-S${String(n).padStart(2, '0')}: ${workItemId} × ${agentType}`,
      `<!-- hash:${hash} -->`,
      '',
      pattern,
      '**Proposed skill:** `.claude/skills/<slug>/SKILL.md`',
      '',
      '---',
    ].join('\n');
    candidates.push({ n, block });
  }

  const notRecommended = [];
  for (const [key, bucket] of unrecorded) {
    if (hashAlreadySeen(stableHash(`skill|${key}`))) continue;
    notRecommended.push(`- ${key.replace('|', ' × ')}: ${[...bucket.otherRuns].join(', ')}`);
  }
  for (const line of alsoDoMatches) {
    if (hashAlreadySeen(stableHash(`skill|flashcard|${line.slice(0, 60)}`))) continue;
    notRecommended.push(`- card phrase, no sprint record: \`${line}\``);
  }

  // Build the section content
  const sectionLines = [
    '## Skill Creation Candidates',
    '',
    '<!-- generated-by: suggest_improvements.mjs --skill-candidates -->',
    '',
  ];

  if (candidates.length === 0) {
    sectionLines.push('_No candidates detected this sprint._');
    sectionLines.push('');
  } else {
    for (const c of candidates.sort((a, b) => a.n - b.n)) sectionLines.push(c.block, '');
  }
  if (notRecommended.length > 0) {
    sectionLines.push('Not recommended, completion not recorded:', '', ...notRecommended, '');
  }

  const unknown = unreadableStates([...earlier, run]);
  if (unknown) sectionLines.push(`Not known: ${unknown} is unreadable, its ledger is not counted.`, '');

  const finalContent = replaceSection(body, 'Skill Creation Candidates', sectionLines.join('\n'));
  saveSuggestions(run, runsDir, suggestionsFile, finalContent);
  process.stdout.write(`suggest_improvements: skill-candidates section written to ${suggestionsFile}\n`);
}

/**
 * Scan FLASHCARD.md for cleanup candidates (stale / superseded / resolved).
 * Adds to the "## FLASHCARD Cleanup Candidates" section of improvement-suggestions.md. An entry already
 * there stays as it is, so its id never moves to another card; only new candidates are appended. A card
 * whose text changed since it was listed is one: its old entry stays, with whatever was written on it.
 * @param {{ name: string, n: number|null, dir: string, state: string|null }} run
 * @param {string} runsDir
 * @param {string} suggestionsFile
 */
function scanFlashcardCleanup(run, runsDir, suggestionsFile) {
  const sprintId = run.name;
  const flashcardPath = flashcardFile();

  if (!fs.existsSync(flashcardPath)) {
    process.stderr.write(`suggest_improvements --flashcard-cleanup: FLASHCARD.md not found at ${flashcardPath}, skipping\n`);
    return;
  }

  const { cards } = parseCards(fs.readFileSync(flashcardPath, 'utf8'));
  const candidates = cleanupEntries(cleanupCandidates(cards, runsDir));

  const body = readBody(suggestionsFile) ?? fileHeader(sprintId);
  const heading = 'FLASHCARD Cleanup Candidates';
  const found = ownedSection(body, heading);
  const blocks = found ? body.slice(found.start, found.end).split(/^(?=### CAND-)/m) : [];
  const elsewhere = found ? body.slice(0, found.start) + body.slice(found.end) : body;

  // Filter out already-captured candidates, and the second listing of a card (resolved and over budget)
  const listed = new Set();
  const newCandidates = candidates.filter(c => {
    const hash = cleanupHash(c.entry);
    if (listed.has(c.cardHash) || elsewhere.includes(`<!-- hash:${hash} -->`)) return false;
    // An entry from before card hashes were written stands for any card with its entry hash.
    if (blocks.some((b) => entryCard(b) === c.cardHash || (entryMarker(b) === hash && !entryCard(b)))) return false;
    listed.add(c.cardHash);
    return true;
  });

  const taken = [...body.matchAll(new RegExp(`^### CAND-${escapeRegExp(sprintId)}-F(\\d+):`, 'gm'))].map((m) => Number(m[1]));
  let lastN = Math.max(0, ...taken);
  const entryLines = [];
  for (const c of newCandidates) {
    const candId = `CAND-${sprintId}-F${String(++lastN).padStart(2, '0')}`;
    const hash = cleanupHash(c.entry);
    entryLines.push(`### ${candId}: ${c.lesson.slice(0, 60)}`);
    entryLines.push(`<!-- hash:${hash} -->`);
    entryLines.push('');
    entryLines.push(`**Category:** ${c.category}`);
    entryLines.push(`**Reason:** ${c.reason}`);
    entryLines.push(`**Original entry:** \`${c.entry}\``);
    entryLines.push(`**Card hash:** ${c.cardHash}`);
    entryLines.push(`**Suggested action:** ask the owner, then \`node .cleargate/scripts/flashcards.mjs archive --sprint ${sprintId} --cards ${c.cardHash} --reason ${c.archiveReason}\` (or keep)`);
    entryLines.push('');
    entryLines.push('---');
    entryLines.push('');
  }

  let finalContent = body;
  if (!found) {
    const section = [
      `## ${heading}`,
      '',
      '<!-- generated-by: suggest_improvements.mjs --flashcard-cleanup -->',
      '',
      ...(entryLines.length > 0 ? entryLines : ['_No candidates detected this sprint._', '']),
    ].join('\n');
    finalContent = replaceSection(body, heading, section);
  } else if (entryLines.length > 0) {
    const before = body.slice(found.start, found.end).replace(/^_No candidates detected this sprint\._\r?\n(?:\r?\n)?/m, '');
    const tail = body.slice(found.end);
    finalContent = body.slice(0, found.start) + appendBlock(before, entryLines.join('\n')) + (tail ? '\n' + tail : '');
  }

  saveSuggestions(run, runsDir, suggestionsFile, finalContent);
  process.stdout.write(`suggest_improvements: flashcard-cleanup section written to ${suggestionsFile}\n`);
}

function main() {
  const args = process.argv.slice(2);
  const usage = 'Usage: node suggest_improvements.mjs [<sprint-id>] [--skill-candidates | --flashcard-cleanup]\n';

  // Flag-aware parse: detect flags first, then extract sprintId from positional args.
  // Sprint IDs match ^SPRINT-\d+$ so they never start with '--'; no collision possible.
  const skillCandidatesMode = args.includes('--skill-candidates');
  const flashcardCleanupMode = args.includes('--flashcard-cleanup');

  if (skillCandidatesMode && flashcardCleanupMode) {
    process.stderr.write('Error: --skill-candidates and --flashcard-cleanup are mutually exclusive\n');
    process.exit(2);
  }

  const namedRunsDir = process.env.CLEARGATE_SPRINT_RUNS_DIR ? path.resolve(process.env.CLEARGATE_SPRINT_RUNS_DIR) : null;
  const defaultRunsDir = namedRunsDir ?? path.join(REPO_ROOT, '.cleargate', 'sprint-runs');
  let sprintId = args.find(a => !a.startsWith('--'));
  // No id at all: the latest completed run. Not for an empty argument, an unknown flag or a lone sprint dir.
  if (sprintId === undefined && !process.env.CLEARGATE_SPRINT_DIR
      && args.every(a => a === '--skill-candidates' || a === '--flashcard-cleanup')) {
    const runs = listRuns(defaultRunsDir);
    const latest = runs.filter(isCompleted).pop();
    const unknown = unreadableStates(runs.filter((r) => r.n !== null && r.n > (latest?.n ?? -1)));
    if (unknown) process.stderr.write(`suggest_improvements: ${unknown} is unreadable; ${latest ? `using ${latest.name}` : 'not counted as completed'}\n`);
    sprintId = latest?.name;
    if (!sprintId) {
      process.stderr.write(`Error: no completed sprint run in ${defaultRunsDir}; name a sprint id\n`);
      process.exit(1);
    }
  }
  if (!sprintId) {
    process.stderr.write(usage);
    process.exit(2);
  }

  const sprintDir = process.env.CLEARGATE_SPRINT_DIR
    ? path.resolve(process.env.CLEARGATE_SPRINT_DIR)
    : path.join(defaultRunsDir, sprintId);

  if (!fs.existsSync(sprintDir)) {
    process.stderr.write(`Error: sprint directory not found: ${sprintDir}\n`);
    process.exit(1);
  }

  const reportFile = reportFilename(sprintDir, sprintId, { forRead: true });
  const suggestionsFile = path.join(sprintDir, 'improvement-suggestions.md');

  const runsDir = namedRunsDir ?? path.dirname(sprintDir);
  const run = describeRun(sprintDir, sprintId);

  // Default mode requires REPORT.md; flag-driven modes do not.
  if (!skillCandidatesMode && !flashcardCleanupMode) {
    if (!fs.existsSync(reportFile)) {
      process.stderr.write(`Error: report file not found at ${reportFile}\n`);
      process.stderr.write('Run the Reporter agent first to generate the report.\n');
      process.exit(1);
    }
  }

  // Route flag-driven modes before default processing
  if (skillCandidatesMode) {
    scanSkillCandidates(run, runsDir, suggestionsFile);
    return;
  }
  if (flashcardCleanupMode) {
    scanFlashcardCleanup(run, runsDir, suggestionsFile);
    return;
  }

  const reportContent = fs.readFileSync(reportFile, 'utf8');

  // Parse the Framework Self-Assessment for improvement candidates
  const candidates = parseSelfAssessment(reportContent);

  // STORY-067-05: lessons register. Runs before the idempotent early exit; independent of SUG logic.
  const registerPath = resolveRegisterPath(REPO_ROOT, process.env.CLEARGATE_LESSONS_PATH);
  const writeLessons = (write, homedLine) => {
    try {
      const out = write();
      // CR-157: a decided lesson reports its own source as a "repeat"; only another source is one.
      let results = out.results;
      if (results.some((r) => r.outcome === 'repeat')) {
        const own = new Map(parseRegister(fs.readFileSync(registerPath, 'utf8')).entries.map((e) => [e.id, e.sources]));
        results = results.filter((r) => !(r.outcome === 'repeat' && own.get(r.id)?.includes(r.source)));
      }
      for (const r of results) {
        if (homedLine && r.outcome === 'homed') {
          process.stdout.write(`lessons: deferred row homed in ${r.id}\n`);
        } else if (r.outcome === 'repeat') {
          process.stdout.write(`lessons: ${r.id} (${r.status}) repeats: ${r.source}\n`);
        }
      }
      routeRepeats(results, registerPath);
      for (const e of out.errors) {
        process.stderr.write(`lessons: ${registerPath}:${e.line}: ${e.message}\n`);
      }
    } catch (err) {
      process.stderr.write(`lessons: register not updated: ${err.message}\n`);
    }
  };
  writeLessons(() => recordSelfAssessmentLessons({ registerPath, sprintId, rows: candidates }), false);
  // STORY-067-08: deferred 4.3 rows with no work item become lessons.
  writeLessons(() => recordDeferredLessons({ registerPath, sprintId, reportText: reportContent }), true);

  // Read existing suggestions if present (idempotency)
  const body = readBody(suggestionsFile);
  const existingContent = body ?? '';
  const existingIds = new Set();
  let nextN = 1;

  if (body !== null) {
    // Parse existing IDs
    const parsed = parseExistingIds(existingContent);
    for (const id of parsed) {
      existingIds.add(id);
    }
    // Determine the highest existing N for this sprint to continue from
    const sprintPrefix = `SUG-${sprintId}-`;
    let maxN = 0;
    for (const id of parsed) {
      if (id.startsWith(sprintPrefix)) {
        const n = parseInt(id.slice(sprintPrefix.length), 10);
        if (!isNaN(n) && n > maxN) maxN = n;
      }
    }
    nextN = maxN + 1;
  }

  // Determine which candidates are new (stable hash-based dedup)
  const newEntries = [];
  for (const candidate of candidates) {
    const hashKey = `${candidate.category}|${candidate.item}`;
    const hash = stableHash(hashKey);
    // Check if we already have an entry with this hash in existing content
    // We encode the hash in a comment to enable stable lookup
    const hashMarker = `<!-- hash:${hash} -->`;
    if (existingContent.includes(hashMarker)) {
      continue; // Already captured
    }
    const sugId = `SUG-${sprintId}-${String(nextN).padStart(2, '0')}`;
    nextN++;
    newEntries.push({ sugId, hash, hashMarker, ...candidate });
  }

  if (newEntries.length === 0) {
    process.stdout.write(
      `Idempotent: no new suggestions to add for sprint ${sprintId}.\n` +
      `Existing file has ${existingIds.size} suggestion(s).\n`
    );
    saveSuggestions(run, runsDir, suggestionsFile, body ?? fileHeader(sprintId));
    return;
  }

  // Build new entries markdown
  const timestamp = new Date().toISOString();
  const newEntriesLines = [];

  // If file doesn't exist yet, write a header
  if (!existingContent) {
    newEntriesLines.push(`# Improvement Suggestions — ${sprintId}`);
    newEntriesLines.push('');
    newEntriesLines.push('Generated by `suggest_improvements.mjs`. Append-only; IDs are stable.');
    newEntriesLines.push(`Vocabulary: Templates | Handoffs | Skills | Process | Tooling`);
    newEntriesLines.push('');
    newEntriesLines.push('---');
    newEntriesLines.push('');
  }

  for (const entry of newEntries) {
    newEntriesLines.push(`## ${entry.sugId} — ${entry.category}: ${entry.item}`);
    newEntriesLines.push(`${entry.hashMarker}`);
    newEntriesLines.push('');
    newEntriesLines.push(`**Category:** ${entry.category}`);
    newEntriesLines.push(`**Rating:** ${entry.rating}`);
    newEntriesLines.push(`**Added:** ${timestamp}`);
    newEntriesLines.push('');
    if (entry.notes && entry.notes !== '' && entry.notes !== '<notes>') {
      newEntriesLines.push(`**Context from report:** ${entry.notes}`);
      newEntriesLines.push('');
    }
    newEntriesLines.push('**Suggested action:**');
    newEntriesLines.push(`> _(to be filled by orchestrator or next sprint planning)_`);
    newEntriesLines.push('');
    newEntriesLines.push('---');
    newEntriesLines.push('');
  }

  const appendContent = newEntriesLines.join('\n');
  const finalContent = existingContent ? appendBlock(existingContent, appendContent) : appendContent;

  saveSuggestions(run, runsDir, suggestionsFile, finalContent);

  process.stdout.write(
    `suggest_improvements: added ${newEntries.length} new suggestion(s) to ${suggestionsFile}\n`
  );
  for (const e of newEntries) {
    process.stdout.write(`  ${e.sugId}: [${e.category}] ${e.item} (${e.rating})\n`);
  }
}

main();
