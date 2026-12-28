#!/usr/bin/env node
/**
 * tick_epic_scope.mjs — CR-142: tick the IN-SCOPE lines of an epic that the owner confirmed as built.
 *
 * CLI: node .cleargate/scripts/tick_epic_scope.mjs <EPIC-ID> (--lines N[,N...] | --named-done | --all) [--sprint SPRINT-NN]
 *
 * Changes only "- [ ]" to "- [x]" on the chosen lines of the epic in pending-sync/. Safe to re-run.
 * Close never runs this; it only lists the open lines at Gate 4. When a ticking sprint is known,
 * the epic's repo-relative path is appended to <sprintDir>/.scope-ticks so the ack pass commits it.
 *
 * Exit: 0 ok · 1 refusal (stderr, file untouched) · 2 usage.
 * Env: CLEARGATE_REPO_ROOT, CLEARGATE_SPRINT_DIR, CLEARGATE_STATE_FILE (test overrides, as close_sprint.mjs).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extractWorkItemIds, matchesId } from './lib/work-item-id.mjs';
import { localCliDist, resolveCliBin } from './lib/repo-root.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const scriptRoot = path.resolve(__dirname, '..', '..');
const REPO_ROOT = process.env.CLEARGATE_REPO_ROOT ?? scriptRoot;

const USAGE =
  'usage: tick_epic_scope.mjs <EPIC-ID> (--lines N[,N...] | --named-done | --all) [--sprint SPRINT-NN]\n' +
  '  Ticks the IN-SCOPE lines the owner confirmed as built; changes only "- [ ]" to "- [x]".\n';

function usage() {
  process.stderr.write(USAGE);
  process.exit(2);
}
function refuse(msg) {
  process.stderr.write(`tick_epic_scope: ${msg}\n`);
  process.exit(1);
}

// ── args ──
const argv = process.argv.slice(2);
let id = null;
let lines = null;
let namedDone = false;
let all = false;
let sprintArg = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--lines') {
    const v = argv[++i];
    if (lines !== null || v === undefined || !/^\d+(,\d+)*$/.test(v)) usage();
    lines = v.split(',').map(Number);
    if (lines.includes(0)) usage();
  } else if (a === '--named-done') {
    namedDone = true;
  } else if (a === '--all') {
    all = true;
  } else if (a === '--sprint') {
    const v = argv[++i];
    if (v === undefined || !/^SPRINT-\d+$/.test(v)) usage();
    sprintArg = v;
  } else if (a.startsWith('-')) {
    usage();
  } else if (id === null) {
    id = a;
  } else {
    usage();
  }
}
const parsedId = id === null ? [] : extractWorkItemIds(id);
if (parsedId.length !== 1 || parsedId[0] !== id || id.split('-')[0] !== 'EPIC') usage();
if ((lines !== null ? 1 : 0) + (namedDone ? 1 : 0) + (all ? 1 : 0) !== 1) usage();

// ── epic file ──
const pendingDir = path.join(REPO_ROOT, '.cleargate', 'delivery', 'pending-sync');
let epicFile = null;
try {
  const hit = fs.readdirSync(pendingDir).filter((f) => f.endsWith('.md') && matchesId(f, id)).sort()[0];
  if (hit) epicFile = path.join(pendingDir, hit);
} catch { /* missing dir */ }
if (epicFile === null) refuse(`${id} not found in .cleargate/delivery/pending-sync/`);

const rel = path.join('lib', 'lifecycle-reconcile.js');
const distPath = localCliDist(scriptRoot, rel) ?? resolveCliBin(REPO_ROOT, rel);
const mod = distPath ? await import(pathToFileURL(distPath).href).catch(() => null) : null;
if (!mod || typeof mod.listInScopeItems !== 'function') {
  refuse('listInScopeItems not in the built CLI — rebuild cleargate-cli/ or upgrade cleargate');
}

// ── sprint + state ──
let sprint = sprintArg;
if (sprint === null) {
  try {
    const a = fs.readFileSync(path.join(REPO_ROOT, '.cleargate', 'sprint-runs', '.active'), 'utf8').trim();
    if (a !== '') sprint = a;
  } catch { /* none */ }
}
const sprintDir = process.env.CLEARGATE_SPRINT_DIR
  ?? (sprint !== null ? path.join(REPO_ROOT, '.cleargate', 'sprint-runs', sprint) : null);
const stateFile = process.env.CLEARGATE_STATE_FILE
  ?? (sprintDir !== null ? path.join(sprintDir, 'state.json') : null);

if (namedDone && sprint === null && !process.env.CLEARGATE_SPRINT_DIR) {
  refuse('--named-done needs the closing sprint: pass --sprint SPRINT-NN (no .cleargate/sprint-runs/.active)');
}
let stories;
if (stateFile !== null && fs.existsSync(stateFile)) {
  try {
    const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    stories = st && typeof st.stories === 'object' && st.stories !== null ? st.stories : {};
  } catch {
    if (namedDone) refuse(`state.json not found at ${stateFile}`);
  }
} else if (namedDone) {
  refuse(`state.json not found at ${stateFile}`);
}

// ── select ──
const items = mod.listInScopeItems(epicFile, stories);
if (items.length === 0) refuse(`${id} has no IN-SCOPE checkbox lines`);
if (lines !== null) {
  const known = new Set(items.map((l) => l.n));
  const bad = [...new Set(lines.filter((n) => !known.has(n)))];
  if (bad.length > 0) {
    refuse(`${id} has no IN-SCOPE line ${bad.join(', ')} (lines are 1-${items.length}); nothing ticked`);
  }
}
const selected = new Set(
  items
    .filter((l) => !l.checked)
    .filter((l) => (lines !== null ? lines.includes(l.n) : namedDone ? l.all_done : true))
    .map((l) => l.n),
);

// ── write (checkbox-only, atomic) ──
const raw = fs.readFileSync(epicFile, 'utf8');
const parts = raw.split('\n');
for (const l of items) {
  if (!selected.has(l.n)) continue;
  const cur = parts[l.line - 1];
  if (cur === undefined || !/^(\s*[-*+]\s+\[) \]/.test(cur)) {
    refuse(`${id} line ${l.line} changed while ticking; nothing written`);
  }
  parts[l.line - 1] = cur.replace(/^(\s*[-*+]\s+\[) \]/, '$1x]');
}
if (selected.size > 0) {
  const tmp = `${epicFile}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, parts.join('\n'));
  fs.renameSync(tmp, epicFile);
}

// ── report ──
const short = (t) => (t.length > 100 ? t.slice(0, 99) + '…' : t);
let a = 0;
let b = 0;
let c = 0;
for (const l of items) {
  if (l.checked) {
    b++;
    process.stdout.write(`  ${l.n}. already ticked — ${short(l.text)}\n`);
  } else if (selected.has(l.n)) {
    a++;
    process.stdout.write(`  ${l.n}. ticked — ${short(l.text)}\n`);
  } else {
    c++;
    let reason = 'not selected';
    if (l.ids.length === 0) reason = 'names no item';
    else if (stories !== undefined) {
      const open = l.ids.filter((i) => i.state !== 'Done');
      if (open.length > 0) {
        reason = open.map((i) => (i.state === null ? `${i.id} is not in ${sprint ?? 'the sprint'}` : `${i.id} is ${i.state}`)).join(', ');
      }
    }
    process.stdout.write(`  ${l.n}. left: ${reason} — ${short(l.text)}\n`);
  }
}
process.stdout.write(`tick_epic_scope: ${id} — ${a} ticked, ${b} already ticked, ${c} left; ${a + b} of ${items.length} IN-SCOPE lines ticked.\n`);

// ── ledger ──
if (a > 0) {
  if (sprintDir !== null && fs.existsSync(sprintDir)) {
    const relPath = path.relative(REPO_ROOT, epicFile).split(path.sep).join('/');
    const ledger = path.join(sprintDir, '.scope-ticks');
    const have = fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').split('\n').map((x) => x.trim()) : [];
    if (!have.includes(relPath)) {
      fs.appendFileSync(ledger, relPath + '\n');
    }
    process.stdout.write(`tick_epic_scope: recorded ${relPath} in .scope-ticks for the close ack pass.\n`);
  } else {
    process.stdout.write('tick_epic_scope: no closing sprint known (--sprint or .active); the close ack pass will not commit this file.\n');
  }
}
