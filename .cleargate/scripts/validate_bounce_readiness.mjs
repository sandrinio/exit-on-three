#!/usr/bin/env node
/**
 * validate_bounce_readiness.mjs — Pre-bounce gate check for a story
 *
 * Usage: node validate_bounce_readiness.mjs <STORY-ID>
 *
 * Checks:
 *   (a) state.json exists and is valid
 *   (b) story is present in state.json
 *   (c) story state is "Ready to Bounce"
 *   (d) git working tree is clean, apart from ClearGate runtime state under .cleargate/{sprint-runs,wiki,hook-log}/ (STORY-066-21; BUG-074, BUG-103)
 *
 *
 * Recovery record (CR-155): with an open sprint-runs/<sprint>/recovery/<ID>.json the summary of the stop is
 * a second stdout line. Its recorded commits no longer matching git, or a record that cannot be read,
 * fails the check. No record or a resolved one changes nothing.
 *
 * Exits non-zero on any failure, with detail on stderr.
 * Exits 0 if all checks pass.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { validateState } from './validate_state.mjs';
import { activeStateFile, STATE_FILE_UNRESOLVED } from './lib/state-file.mjs';
import { extractWorkItemIds } from './lib/work-item-id.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const RUNTIME_PREFIXES = ['.cleargate/sprint-runs/', '.cleargate/wiki/', '.cleargate/hook-log/'];

function usage() {
  process.stderr.write('Usage: node validate_bounce_readiness.mjs <STORY-ID>\n');
  process.exit(2);
}

/** The open stop of this item, or null. Exits 1 when it cannot be read or its inputs are lost. */
async function openStop(stateFile, state, storyId) {
  const sprintDir = path.dirname(stateFile);
  const ids = extractWorkItemIds(storyId);
  if (ids.length !== 1 || ids[0] !== storyId) return null;
  const file = path.join(sprintDir, 'recovery', `${storyId}.json`);
  try {
    fs.lstatSync(file);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
  }
  const { recoveryContext, loadRecord, recoveryView } = await import('./wave_runner_args.mjs');
  const root = path.resolve(sprintDir, '..', '..', '..');
  let view;
  try {
    const ctx = recoveryContext({ root, sprintId: path.basename(sprintDir), state });
    const found = loadRecord(ctx, storyId);
    if (found.status !== 'ok') throw new Error(`the recovery record cannot be read: ${file}`);
    if (found.record.status !== 'open') return null;
    view = recoveryView(ctx, found.record);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }
  if (view.inputs.state === 'invalid') {
    process.stderr.write(
      `Error: ${view.summary}\n` +
        view.inputs.changes.map((c) => `  ${c.input}: ${c.effect}; recorded ${c.recorded}, now ${c.now}\n`).join('') +
        view.way_out.map((line) => `${line}\n`).join(''),
    );
    process.exit(1);
  }
  return view;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 1 || args[0].startsWith('--')) usage();

  const storyId = args[0];

  const stateFile = activeStateFile(REPO_ROOT);

  if (!stateFile) {
    process.stderr.write(`Error: ${STATE_FILE_UNRESOLVED}\n`);
    process.exit(1);
  }

  // (a) state.json exists
  if (!fs.existsSync(stateFile)) {
    process.stderr.write(`Error: state.json not found at ${stateFile}\n`);
    process.exit(1);
  }

  let state;
  try {
    state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch (err) {
    process.stderr.write(`Error: failed to parse state.json: ${err.message}\n`);
    process.exit(1);
  }

  // (a) schema valid
  const { valid, errors } = validateState(state);
  if (!valid) {
    process.stderr.write('Error: state.json is invalid:\n');
    for (const e of errors) process.stderr.write(`  - ${e}\n`);
    process.exit(1);
  }

  // (b) story present
  if (!state.stories[storyId]) {
    process.stderr.write(`Error: story ${storyId} not found in state.json\n`);
    process.exit(1);
  }

  const story = state.stories[storyId];

  // (c) state is "Ready to Bounce"
  if (story.state !== 'Ready to Bounce') {
    process.stderr.write(
      `Error: story ${storyId} state is "${story.state}", expected "Ready to Bounce"\n`
    );
    process.exit(1);
  }

  // (d) git working tree is clean, apart from ClearGate runtime state
  let raw;
  try {
    raw = execFileSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'], { cwd: REPO_ROOT, encoding: 'utf8' });
  } catch (err) {
    process.stderr.write(`Error: failed to run git status: ${err.message}\n`);
    process.exit(1);
  }
  const parts = raw.split('\0');
  const dirty = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    const status = p.slice(0, 2);
    const rel = p.slice(3);
    if (status[0] === 'R' || status[0] === 'C' || status[1] === 'R' || status[1] === 'C') i++;
    if (RUNTIME_PREFIXES.some((x) => rel.startsWith(x))) continue;
    dirty.push(`${status} ${rel}`);
  }
  if (dirty.length > 0) {
    process.stderr.write(`Error: git working tree is dirty. Uncommitted changes:\n${dirty.join('\n')}\n`);
    process.exit(1);
  }

  const stop = await openStop(stateFile, state, storyId);
  process.stdout.write(
    `Bounce readiness check passed for ${storyId} (state="Ready to Bounce", clean tree)\n` +
      (stop ? `${stop.summary}\n` : '')
  );
  process.exit(0);
}

await main();
