#!/usr/bin/env node
/**
 * flashcards.mjs — CR-146: the one sanctioned writer of .cleargate/FLASHCARD.md.
 *
 * Usage:
 *   node flashcards.mjs add "<card>" [--sprint SPRINT-NN] [--for "<card as reported>"]
 *   node flashcards.mjs archive --sprint SPRINT-NN --cards <hash,...> --reason <resolved|stale|superseded|duplicate> [--ref <ID>]
 *   node flashcards.mjs keep --sprint SPRINT-NN --cards <hash,...>
 *
 * Exit: 0 success · 1 refusal (stderr `flashcards: ...`, nothing written) · 2 usage error.
 *
 * Env: CLEARGATE_REPO_ROOT, CLEARGATE_FLASHCARD_PATH, CLEARGATE_SPRINT_DIR (test seams).
 * The archive file is FLASHCARD-archive.md beside the log. Cards are never deleted: the full
 * line moves to the archive and the live line becomes a stub.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardHash } from './lib/flashcard-gate.mjs';
import { extractWorkItemIds } from './lib/work-item-id.mjs';
import { flashcardPaths, lessonLength, parseCards, LESSON_MAX } from './lib/flashcard-review.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = process.env.CLEARGATE_REPO_ROOT
  ? path.resolve(process.env.CLEARGATE_REPO_ROOT)
  : path.resolve(__dirname, '..', '..');
const REASONS = { stale: '[S]', resolved: '[R]', superseded: '[R]', duplicate: '[R]' };
const ARCHIVE_HEADER =
  '# ClearGate Flashcard Archive\n\nCards moved out of FLASHCARD.md by flashcards.mjs archive. Never delete entries.\n\n---\n\n';

class Refusal extends Error {}
class Usage extends Error {}

function atomicWrite(file, content) {
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

function parseArgs(argv, valued) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      if (!valued.includes(a)) throw new Usage(`unknown option ${a}`);
      if (i + 1 >= argv.length) throw new Usage(`${a} needs a value`);
      opt[a.slice(2)] = argv[++i];
    } else pos.push(a);
  }
  return { pos, opt };
}

function sprintDirFor(sprintId) {
  if (extractWorkItemIds(sprintId)[0] !== sprintId || !sprintId.startsWith('SPRINT-')) {
    throw new Usage(`--sprint must be a sprint id, got "${sprintId}"`);
  }
  const dir = process.env.CLEARGATE_SPRINT_DIR
    ? path.resolve(process.env.CLEARGATE_SPRINT_DIR)
    : path.join(REPO_ROOT, '.cleargate', 'sprint-runs', sprintId);
  if (!fs.existsSync(dir)) throw new Refusal(`sprint directory not found: ${dir}`);
  return dir;
}

function readCards(file) {
  if (!fs.existsSync(file)) throw new Refusal(`no FLASHCARD.md at ${file}`);
  return fs.readFileSync(file, 'utf8');
}

function add(argv) {
  const { pos, opt } = parseArgs(argv, ['--sprint', '--for']);
  if (pos.length !== 1) throw new Usage('add takes exactly one "<card>"');
  if (opt.for !== undefined && opt.sprint === undefined) throw new Usage('--for needs --sprint');
  const card = pos[0].trim();
  const parsed = parseCards(card);
  if (parsed.cards.length !== 1 || parsed.cards[0].line !== card) {
    throw new Refusal('card must be "YYYY-MM-DD · #tags · lesson"');
  }
  const c = parsed.cards[0];
  if (c.marker) throw new Refusal('a new card must not carry an [S]/[R] marker');
  const n = lessonLength(c.body);
  if (n > LESSON_MAX) throw new Refusal(`lesson body is ${n} characters; the cap is ${LESSON_MAX}`);
  const sprintDir = opt.sprint !== undefined ? sprintDirFor(opt.sprint) : null;

  const file = flashcardPaths(REPO_ROOT, process.env).cards;
  const text = readCards(file);
  const lines = text.split('\n');
  if (!lines.some((l) => l.trim() === card)) {
    const first = parseCards(text).cards[0];
    let at;
    if (first) at = first.index;
    else {
      const rule = lines.findIndex((l) => l.trim() === '---');
      at = rule >= 0 ? rule + 1 : -1;
    }
    if (at >= 0) lines.splice(at, 0, card);
    else {
      if (lines[lines.length - 1] === '') lines.splice(lines.length - 1, 0, card);
      else lines.push(card);
    }
    atomicWrite(file, lines.join('\n'));
    process.stdout.write(`flashcards: added ${cardHash(card)}\n`);
  } else {
    process.stdout.write(`flashcards: already present ${cardHash(card)}\n`);
  }
  if (sprintDir) fs.writeFileSync(path.join(sprintDir, `.processed-${cardHash(opt.for ?? card)}`), '');
}

const stubHash = (body) => body.match(/^\[[SR]\] -> FLASHCARD-archive\.md#([0-9a-f]+)$/)?.[1] ?? null;

function selectCards(opt, text) {
  if (opt.sprint === undefined) throw new Usage('--sprint is required');
  if (opt.cards === undefined) throw new Usage('--cards is required');
  const sprintId = opt.sprint;
  const sprintDir = sprintDirFor(sprintId);
  const hashes = [...new Set(opt.cards.split(',').map((h) => h.trim()).filter(Boolean))];
  if (hashes.length === 0) throw new Usage('--cards is empty');
  const { cards } = parseCards(text);
  const stubs = new Set(cards.map((c) => stubHash(c.body)).filter(Boolean));
  const picks = [];
  const notes = [];
  for (const h of hashes) {
    const active = cards.filter((c) => !c.marker && c.hash === h);
    if (active.length) {
      picks.push({ hash: h, card: active[0] });
      for (const extra of active.slice(1)) notes.push(`flashcards: hash ${h} is also on line ${extra.index + 1}; left untouched`);
    } else if (stubs.has(h)) picks.push({ hash: h, card: null });
    else throw new Refusal(`no active card or archive stub with hash ${h}`);
  }
  return { sprintId, sprintDir, picks, notes };
}

function loadReview(sprintDir, sprintId) {
  const file = path.join(sprintDir, 'flashcard-review.json');
  if (!fs.existsSync(file)) return { file, data: { sprint: sprintId, entries: [] } };
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Refusal(`${file} is unreadable (${e.message})`);
  }
  if (!data || !Array.isArray(data.entries)) throw new Refusal(`${file} has no entries array`);
  return { file, data };
}

function addEntries(review, picks, action, reason, ref) {
  const at = new Date().toISOString();
  let changed = false;
  for (const p of picks) {
    if (review.data.entries.some((e) => e.hash === p.hash && e.action === action)) continue;
    review.data.entries.push({ hash: p.hash, action, reason, ref, at });
    changed = true;
  }
  return changed;
}

function archive(argv) {
  const { pos, opt } = parseArgs(argv, ['--sprint', '--cards', '--reason', '--ref']);
  if (pos.length) throw new Usage('archive takes no positional arguments');
  if (!(opt.reason in REASONS)) throw new Usage('--reason must be one of resolved|stale|superseded|duplicate');
  if (opt.ref !== undefined && extractWorkItemIds(opt.ref)[0] !== opt.ref) throw new Usage(`--ref must be a work-item id, got "${opt.ref}"`);
  const paths = flashcardPaths(REPO_ROOT, process.env);
  const text = readCards(paths.cards);
  const { sprintId, sprintDir, picks, notes } = selectCards(opt, text);
  const review = loadReview(sprintDir, sprintId);
  const moving = picks.filter((p) => p.card);

  const lines = text.split('\n');
  let archiveText = fs.existsSync(paths.archive) ? fs.readFileSync(paths.archive, 'utf8') : null;
  const now = new Date().toISOString();
  let archiveChanged = false;
  for (const p of moving) {
    const { card } = p;
    if (!archiveText?.includes(`### ${p.hash}\n`)) {
      archiveText = (archiveText ?? ARCHIVE_HEADER) +
        `### ${p.hash}\narchived_at: ${now} · reason: ${opt.reason} · ref: ${opt.ref ?? 'none'} · sprint: ${sprintId}\n${card.line}\n\n`;
      archiveChanged = true;
    }
    lines[card.index] = `${card.date} · ${card.tags} · ${REASONS[opt.reason]} -> FLASHCARD-archive.md#${p.hash}`;
  }
  const reviewChanged = addEntries(review, picks, 'archive', opt.reason, opt.ref ?? null);

  if (archiveChanged) atomicWrite(paths.archive, archiveText);
  if (moving.length) atomicWrite(paths.cards, lines.join('\n'));
  if (reviewChanged) atomicWrite(review.file, JSON.stringify(review.data, null, 2) + '\n');
  for (const n of notes) process.stderr.write(n + '\n');
  process.stdout.write(`flashcards: archived ${moving.length} card(s), ${picks.length - moving.length} already archived\n`);
}

function keep(argv) {
  const { pos, opt } = parseArgs(argv, ['--sprint', '--cards']);
  if (pos.length) throw new Usage('keep takes no positional arguments');
  const paths = flashcardPaths(REPO_ROOT, process.env);
  const text = readCards(paths.cards);
  const { sprintId, sprintDir, picks, notes } = selectCards(opt, text);
  const review = loadReview(sprintDir, sprintId);
  if (addEntries(review, picks, 'keep', null, null)) atomicWrite(review.file, JSON.stringify(review.data, null, 2) + '\n');
  for (const n of notes) process.stderr.write(n + '\n');
  process.stdout.write(`flashcards: kept ${picks.length} card(s)\n`);
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  try {
    if (cmd === 'add') add(rest);
    else if (cmd === 'archive') archive(rest);
    else if (cmd === 'keep') keep(rest);
    else throw new Usage('usage: flashcards.mjs add|archive|keep ...');
  } catch (e) {
    if (e instanceof Usage) {
      process.stderr.write(`flashcards: ${e.message}\n`);
      process.exit(2);
    }
    if (e instanceof Refusal) {
      process.stderr.write(`flashcards: ${e.message}\n`);
      process.exit(1);
    }
    throw e;
  }
}

main();
