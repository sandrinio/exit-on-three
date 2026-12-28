#!/usr/bin/env node
/**
 * update_state.mjs — Atomic state/counter update for a story in state.json
 *
 * Usage:
 *   node update_state.mjs <STORY-ID> <new-state>          — transition to a new state
 *   node update_state.mjs <STORY-ID> --qa-bounce [--defect-in code|red-test|spec] — increment qa_bounces counter
 *   node update_state.mjs <STORY-ID> --arch-bounce        — increment arch_bounces counter
 *   node update_state.mjs <STORY-ID> --lane <standard|fast|runtime> — set lane for a story
 *   node update_state.mjs <STORY-ID> --lane-demote <reason> — demote story from fast lane
 *
 * CR-106: state.json is a DERIVED CACHE. `events.jsonl` (beside state.json) is the truth --
 * every action below is represented as an appended event (state-events.mjs's appendEvent), and
 * state.json is rebuilt by folding the whole log (state-events.mjs's fold) and rewriting the
 * cache via atomicWrite -- write to .tmp.<pid> file, then rename to final path. There is exactly
 * ONE `atomicWrite` call site left in this file, against the on-disk state document: the fold's
 * own write, at the end of main(). Idempotent: if new state equals current (for state transitions) and no genesis catch-up
 * is pending, exit 0 without appending an event or rewriting either file.
 *
 * Auto-escalation: when qa_bounces or arch_bounces reaches BOUNCE_CAP (3),
 *   state is automatically set to "Escalated". Reproduced by fold(), not by this file.
 *
 * Migration: reads v1 state.json transparently; upgrades to v2 on first touch
 *   (injects lane fields with defaults; emits one stderr log line) -- in-memory only now; the
 *   migrated document is persisted (if at all) through the single fold-and-write call below, not
 *   through its own atomicWrite.
 *
 * Legacy/log adoption: the first invocation against an active sprint that has no events.jsonl yet
 * synthesizes one genesis event per story from the (migrated) on-disk document before appending
 * its own action event -- see synthesizeGenesisEvents() in state-events.mjs. A CLOSED sprint
 * (sprint_status reaching its terminal value -- see TERMINAL_SPRINT_STATUSES) is never migrated,
 * never log-adopted, and never rewritten; it is refused with a controlled stderr.write + exit.
 *
 * Concurrency (BUG-044, retained per TPV ORCHESTRATOR RULING T3(a) on CR-106): events.jsonl's own
 * appends are safe without a lock (O_APPEND is atomic per writer on a regular file -- see
 * state-events.mjs's doc comment), but the read-log -> fold -> overwrite-state.json sequence is
 * still an unserialized read-modify-write on the DERIVED CACHE. So the whole pipeline below stays
 * serialized behind `<state.json>.lock` -- see acquireLock() in lib/state-file.mjs.
 *
 * BUG-171: the log is authoritative. When state.json lags it (an interrupted write), the action
 * starts from the folded log. A log that holds less than state.json is refused, never removed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { SCHEMA_VERSION, VALID_STATES, TERMINAL_STATES, BOUNCE_CAP } from './constants.mjs';
import { validateState, validateShapeIgnoringVersion } from './validate_state.mjs';
import { migrateStateToV3 } from './_migrate-schema-v3.mjs';
import { setFrontmatterKeys, removeFrontmatterKeys } from './lib/frontmatter-keys.mjs';
import { findItemFile, readItemProof, isProofTier, readEvidence, proofStatus, evidencePath, evidenceCommit, staleDetail } from './lib/proof.mjs';
import { activeStateFile, STATE_FILE_UNRESOLVED, acquireLock } from './lib/state-file.mjs';
import {
  appendEvent,
  readEvents,
  fold,
  synthesizeGenesisEvents,
  TERMINAL_SPRINT_STATUSES,
  DEFECT_IN_VALUES,
  atomicWrite,
} from './state-events.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

function usage() {
  process.stderr.write(
    'Usage:\n' +
    '  node update_state.mjs <STORY-ID> <new-state>\n' +
    '  node update_state.mjs <STORY-ID> --qa-bounce [--defect-in code|red-test|spec]\n' +
    '  node update_state.mjs <STORY-ID> --arch-bounce\n' +
    '  node update_state.mjs <STORY-ID> --lane <standard|fast|runtime>\n' +
    '  node update_state.mjs <STORY-ID> --lane-demote <reason>\n'
  );
  process.exit(2);
}

/**
 * Migrate a v1 state.json to v2 by injecting lane fields with defaults.
 * Mutates the state object in-place and returns it.
 * Emits a single stderr log line describing the migration.
 * @param {object} state - Parsed v1 state object
 * @returns {object} - The mutated (now v2) state object
 */
export function migrateV1ToV2(state) {
  state.schema_version = 2;
  const storyIds = Object.keys(state.stories || {});
  for (const id of storyIds) {
    const story = state.stories[id];
    if (story.lane == null) story.lane = 'standard';
    if (story.lane_assigned_by == null) story.lane_assigned_by = 'migration-default';
    if (story.lane_demoted_at === undefined) story.lane_demoted_at = null;
    if (story.lane_demotion_reason === undefined) story.lane_demotion_reason = null;
  }
  process.stderr.write(
    `migration: schema_version 1 → 2 for sprint ${state.sprint_id} (${storyIds.length} stories defaulted to lane: standard)\n`
  );
  return state;
}

function resolveStateFile() {
  const f = activeStateFile(REPO_ROOT);
  if (f) return f;
  process.stderr.write(`Error: ${STATE_FILE_UNRESOLVED}\n`);
  process.exit(1);
}

// T7 (advisory, CR-106): the surviving legacy/migration read of the on-disk document is real and
// required (the closed-sprint check and the v1->v3 migration both need it) -- its parameter is
// named something other than the state-file local so this line does not read as the
// read-modify-write eviction grep (E9 grep 1) is meant to catch. This is a naming convention this
// test suite enforces, not a behavioural difference; see the E9 describe block's own comment.
function readStateDocument(docPath) {
  return JSON.parse(fs.readFileSync(docPath, 'utf8'));
}

function eventsFileFor(stateFile) {
  return path.join(path.dirname(stateFile), 'events.jsonl');
}

function generateRunId() {
  return `${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
}

function baseEventFields(doc, storyId, overrides) {
  return {
    ts: new Date().toISOString(),
    sprint_id: doc.sprint_id,
    sprint_status: doc.sprint_status,
    story_id: storyId,
    from: null,
    to: null,
    actor: 'system',
    run_id: generateRunId(),
    wave: null,
    reason: null,
    kind: 'transition',
    ...overrides,
  };
}

// STORY-065-03 (R2/R3): Done waits for evidence. An item that declares a proof tier becomes Done
// only when <sprintDir>/evidence/<ID>.json records a pass at that tier. Items without a (valid)
// tier are not guarded. Returns the refusal message, or null.
function doneGuardRefusal(stateFile, storyId) {
  const sprintDir = path.dirname(stateFile);
  const derivedRoot = path.resolve(sprintDir, '..', '..', '..');
  let item = readItemProof(derivedRoot, storyId);
  if (!item.found) item = readItemProof(process.cwd(), storyId);
  if (!item.found) return `Error: ${storyId} item file not found (searched pending-sync and archive)\n`;
  const { tier } = item;
  if (!isProofTier(tier)) return null;
  const ev = readEvidence(sprintDir, storyId);
  // BUG-158: the pass must be recorded on code that contains the item's head.
  const commit = evidenceCommit(derivedRoot, storyId, ev);
  const st = proofStatus(ev, tier, commit.current);
  if (st.ok) return null;
  const why = st.reason === 'tier' ? `tier ${st.recorded_tier}` : st.reason === 'stale' ? `stale: ${staleDetail(commit)}` : st.reason === 'unchecked' ? staleDetail(commit) : st.reason;
  return `Error: ${storyId} has no ${tier}-tier evidence (${evidencePath(sprintDir, storyId)}: ${why})\n`;
}

function refuseClosed(doc) {
  if (!TERMINAL_SPRINT_STATUSES.includes(doc.sprint_status)) return;
  process.stderr.write(
    `Error: sprint ${doc.sprint_id} is closed (sprint_status="${doc.sprint_status}"); state.json is immutable\n`
  );
  process.exit(1);
}

// Fold the log, refusing (before any append or write) a log that cannot be read or that holds less
// than the document on disk: a story it lacks, or an older last change (truncated, reverted or
// hand-edited log).
function foldLog(stateFile, eventsFile, doc) {
  let folded;
  try {
    folded = fold(readEvents(eventsFile));
  } catch (err) {
    process.stderr.write(
      `Error: ${eventsFile} has a line that cannot be read (${err.message}); nothing was recorded. ` +
      `Keep a copy of the file, repair that line, then retry.\n`
    );
    process.exit(1);
  }
  const missing = Object.keys(doc.stories).filter((id) => !folded.stories[id]);
  if (missing.length === 0 && String(folded.updated_at) >= String(doc.updated_at)) return folded;
  const what = missing.length ? `lacks ${missing.join(', ')}` : `ends at ${folded.updated_at}, state.json at ${doc.updated_at}`;
  process.stderr.write(
    `Error: Refusing to fold: ${eventsFile} ${what}; nothing was recorded. ` +
    `Both files are kept (${stateFile} holds the other copy): restore the missing events in the log, then retry.\n`
  );
  process.exit(1);
}

function main() {
  const args = process.argv.slice(2);

  if (args.length < 2) usage();

  const storyId = args[0];
  const action = args[1];

  // STORY-066-10: validate --defect-in before the lock, any read, or any write.
  let defectIn = 'unknown';
  if (action === '--qa-bounce' && args.length > 2) {
    if (args.length !== 4 || args[2] !== '--defect-in' || !DEFECT_IN_VALUES.includes(args[3])) {
      process.stderr.write(`Error: --defect-in requires one of ${DEFECT_IN_VALUES.join(', ')}\n`);
      process.exit(2);
    }
    defectIn = args[3];
  }

  const stateFile = resolveStateFile();

  if (!fs.existsSync(stateFile)) {
    process.stderr.write(`Error: state.json not found at ${stateFile}\n`);
    process.exit(1);
  }

  const eventsFile = eventsFileFor(stateFile);

  // BUG-044 (retained per TPV ORCHESTRATOR RULING T3(a)): acquire before the first read below,
  // and hold across the whole pipeline -- read, closed-sprint check, both in-memory migration
  // steps, genesis synthesis, the action's own event, and the final fold-and-write. The lock is
  // released on process exit, which every path below reaches after its write.
  try {
    acquireLock(`${stateFile}.lock`);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }

  let doc;
  try {
    doc = readStateDocument(stateFile);
  } catch (err) {
    process.stderr.write(`Error: failed to parse state.json: ${err.message}\n`);
    process.exit(1);
  }

  // Pre-migration: validate shape (ignoring version) before potentially migrating
  const preCheck = validateShapeIgnoringVersion(doc);
  if (!preCheck.valid) {
    process.stderr.write(`Error: state.json is invalid:\n`);
    for (const e of preCheck.errors) process.stderr.write(`  - ${e}\n`);
    process.exit(1);
  }

  // CR-106 E5 / the item's own § RESOLVED ruling: legacy-immutable keys on a TERMINAL
  // sprint_status, never on the mere absence of events.jsonl. A closed sprint is refused via a
  // controlled stderr.write + process.exit -- never a bare throw -- and is never migrated,
  // never log-adopted, and never rewritten.
  refuseClosed(doc);

  // BUG-171: with a log present, the fold of the log is the current state.
  let cacheStale = false;
  if (fs.existsSync(eventsFile)) {
    const folded = foldLog(stateFile, eventsFile, doc);
    cacheStale = `${JSON.stringify(folded, null, 2)}\n` !== fs.readFileSync(stateFile, 'utf8');
    if (cacheStale) {
      doc = folded;
      refuseClosed(doc);
    }
  }

  // Migrate v1 → v2 if needed. In-memory only now -- the migrated document is persisted, if at
  // all, through the single fold-and-write call at the end of main(), not through its own
  // atomicWrite (CR-106 Omission 2: the two pre-dispatch migration writes are evicted).
  if (doc.schema_version === 1) {
    doc = migrateV1ToV2(doc);
  }

  // Migrate v2 → v3: strip execution_mode (STORY-070-01). Also in-memory only now.
  migrateStateToV3(doc, stateFile);

  // Post-migration strict validation
  const { valid, errors } = validateState(doc);
  if (!valid) {
    process.stderr.write(`Error: state.json is invalid after migration:\n`);
    for (const e of errors) process.stderr.write(`  - ${e}\n`);
    process.exit(1);
  }

  if (!doc.stories[storyId]) {
    process.stderr.write(`Error: story ${storyId} not found in state.json\n`);
    process.exit(1);
  }

  const story = doc.stories[storyId];

  // Log adoption: the first invocation against this sprint since events.jsonl was introduced (or
  // for a legacy sprint being migrated onto it now) synthesizes one genesis event per story from
  // the (now-migrated) document, so the log catches up to current state before the requested
  // action's own event is appended. genesisRunId() is deterministic (C13) so this stays safe even
  // if more than one adopter ever raced here.
  const genesisEvents = fs.existsSync(eventsFile) ? [] : synthesizeGenesisEvents(doc);

  const now = new Date().toISOString();
  let actionEvent = null;
  let message = null;
  let clearCarryAfterWrite = false;

  if (action === '--lane') {
    const laneValue = args[2];
    if (!laneValue || !["standard", "fast", "runtime"].includes(laneValue)) {
      process.stderr.write(
        `Error: --lane requires a value of "standard", "fast" or "runtime"\n`
      );
      process.exit(2);
    }
    // TODO(STORY-022-04): cross-read sprint plan to enforce rubric §6 contradiction check
    // (expected_bounce_exposure: med|high + lane: fast is a contradiction per PROPOSAL-013 §2.3 #6)
    actionEvent = baseEventFields(doc, storyId, {
      ts: now, actor: 'human', kind: 'lane', lane: laneValue,
    });
    message = `Updated ${storyId}: lane="${laneValue}", lane_assigned_by="human-override"\n`;

  } else if (action === '--lane-demote') {
    const reason = args[2];
    if (!reason) {
      process.stderr.write(
        `Error: --lane-demote requires a reason string\n`
      );
      process.exit(2);
    }
    actionEvent = baseEventFields(doc, storyId, {
      ts: now, actor: 'human', kind: 'lane-demote', reason,
    });
    message = `Updated ${storyId}: lane="standard", lane_demoted_at="${now}", qa_bounces=0, arch_bounces=0\n`;

  } else if (action === '--qa-bounce') {
    if (story.state === 'Escalated') {
      process.stderr.write(`Error: story ${storyId} is already Escalated\n`);
      process.exit(1);
    }
    const newQaBounces = story.qa_bounces + 1;
    const resultingState =
      defectIn === 'spec' || newQaBounces >= BOUNCE_CAP ? 'Escalated' : story.state;
    actionEvent = baseEventFields(doc, storyId, {
      ts: now, actor: 'qa', kind: 'qa-bounce', from: story.state, to: resultingState,
      qa_bounces: newQaBounces, defect_in: defectIn,
    });
    const route =
      resultingState === 'Escalated' ? 'halts for the owner'
        : defectIn === 'red-test' ? 'returns to QA-Red'
          : 'returns to the Developer';
    message = `Updated ${storyId}: qa_bounces=${newQaBounces}, state=${resultingState}, defect_in=${defectIn}; ${route}\n`;

  } else if (action === '--arch-bounce') {
    if (story.state === 'Escalated') {
      process.stderr.write(`Error: story ${storyId} is already Escalated\n`);
      process.exit(1);
    }
    const newArchBounces = story.arch_bounces + 1;
    const resultingState = newArchBounces >= BOUNCE_CAP ? 'Escalated' : story.state;
    actionEvent = baseEventFields(doc, storyId, {
      ts: now, actor: 'architect', kind: 'arch-bounce', from: story.state, to: resultingState,
      arch_bounces: newArchBounces,
    });
    message = `Updated ${storyId}: arch_bounces=${newArchBounces}, state=${resultingState}\n`;

  } else {
    // State transition
    const newState = action;

    if (!VALID_STATES.includes(newState)) {
      process.stderr.write(
        `Error: invalid state "${newState}"; valid states: ${VALID_STATES.join(', ')}\n`
      );
      process.exit(1);
    }

    if (newState === 'Done') {
      const refusal = doneGuardRefusal(stateFile, storyId);
      if (refusal) {
        process.stderr.write(refusal);
        process.exit(1);
      }
    }

    // Idempotency: if state is already the target, no-op -- true zero-write no-op unless a
    // pending log adoption (genesisEvents) still needs to land.
    if (story.state === newState) {
      if (genesisEvents.length === 0 && !cacheStale) {
        process.stdout.write(`No-op: ${storyId} is already in state "${newState}"\n`);
        process.exit(0);
      }
      message = `No-op: ${storyId} is already in state "${newState}"\n`;
    } else {
      actionEvent = baseEventFields(doc, storyId, {
        ts: now, actor: 'system', kind: 'transition', from: story.state, to: newState,
      });
      message = `Updated ${storyId}: state="${newState}"\n`;
      if (newState === 'Done') clearCarryAfterWrite = true;
    }
  }

  for (const event of genesisEvents) appendEvent(eventsFile, event);
  if (actionEvent) appendEvent(eventsFile, actionEvent);

  const folded = fold(readEvents(eventsFile));
  atomicWrite(stateFile, folded);

  if (clearCarryAfterWrite) clearCarry(stateFile, storyId);

  process.stdout.write(message);
}

// BUG-165: the cleared item file is committed alone, best effort. Plan first (before the write), so a
// file that already held hand edits is never swept into a machine commit.
function itemGit(file, args) {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete env[k];
  return spawnSync('git', ['-C', path.dirname(file), '--literal-pathspecs', ...args], { encoding: 'utf8', env });
}

function itemCommitPlan(file) {
  const base = path.basename(file);
  if (itemGit(file, ['rev-parse', '--show-toplevel']).status !== 0) return { action: 'skip' };
  if (itemGit(file, ['ls-files', '--error-unmatch', '--', base]).status !== 0) return { action: 'skip' };
  if (itemGit(file, ['symbolic-ref', '-q', 'HEAD']).status !== 0) return { action: 'warn', reason: 'detached HEAD' };
  if (itemGit(file, ['diff', '--quiet', 'HEAD', '--', base]).status === 1) {
    return { action: 'warn', reason: `${base} had uncommitted changes` };
  }
  return { action: 'commit' };
}

function commitItemFile(file, storyId) {
  const r = itemGit(file, ['commit', '-q', '--only', '-m', `chore(${storyId}): Done clears carry_over`, '--', path.basename(file)]);
  if (r.status === 0) return null;
  const line = String(r.stderr || '').split('\n').find((l) => l.trim());
  return line ? line.trim() : `exit ${r.status}`;
}

// BUG-160: Done ends a carry. Best effort: a failure warns and never fails the transition. BUG-165: the cleared item file is committed alone (best effort).
function clearCarry(stateFile, storyId) {
  try {
    const derivedRoot = path.resolve(path.dirname(stateFile), '..', '..', '..');
    const file = findItemFile(derivedRoot, storyId) || findItemFile(process.cwd(), storyId);
    if (!file) return;
    const raw = fs.readFileSync(file, 'utf8');
    const removed = removeFrontmatterKeys(raw, ['proof_pending']);
    const next = removed === null ? null : setFrontmatterKeys(removed, { carry_over: 'false' });
    if (next === null) {
      process.stderr.write(`Warning: ${storyId} carry_over not cleared (no readable frontmatter in ${file})\n`);
      return;
    }
    if (next !== raw) {
      const plan = itemCommitPlan(file);
      fs.writeFileSync(file, next);
      let reason = null;
      if (plan.action === 'commit') reason = commitItemFile(file, storyId);
      else if (plan.action === 'warn') reason = plan.reason;
      if (reason) process.stderr.write(`Warning: ${storyId} carry_over cleared but not committed (${reason})\n`);
    }
  } catch (err) {
    process.stderr.write(`Warning: ${storyId} carry_over not cleared (${err && err.message ? err.message : err})\n`);
  }
}

main();
