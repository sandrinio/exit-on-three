#!/usr/bin/env node
/**
 * verify_host_stream.mjs — SPRINT-52 prerequisite §1 (local-only), compatibility fix.
 *
 * `wave_runner.js`'s predispatch execution-model lock (exact match, before `agent()` is ever
 * called) is the only guarantee a Workflow script can make about its OWN dispatches — a real
 * `agent()` result carries only the dispatch's own schema fields and nothing else (proven
 * live, `.local-proof/host.jsonl`: `Object.keys(result)` is exactly the schema's own keys).
 * It has no access to its own host's stream, so it cannot also prove, after the fact, which
 * model actually ran, under which session, as part of which task.
 *
 * That proof needs an external supervisor: a separate process that captured the HOST's own
 * `claude ... --output-format stream-json` transcript (the one running the `Workflow` tool,
 * not the Workflow script itself) and now reads it back. This file is that supervisor's
 * library (`parseHostStream`, `verifyTrustedHostRun`) plus a runnable local CLI. Nothing
 * calls it automatically — it is opt-in, a second, independent proof on top of (never a
 * substitute for) the predispatch lock.
 *
 * Trust model: every fact this module acts on comes from the HOST's own `system`/`result`
 * events — `workflow_progress` start/done entries and the top-level result line's
 * `modelUsage` — never from any field an agent's own returned JSON could have written.
 *
 * Usage:
 *   node .cleargate/scripts/verify_host_stream.mjs --transcript <stream.jsonl> --manifest <manifest.json>
 *   manifest.json: { "runId": "...", "model": "claude-sonnet-5-6", "labels": ["Developer STORY-D", ...],
 *                     "sessionId"?: "...", "toolUseId"?: "..." }
 * Exit 0 verified; 1 verification failed (violations printed); 2 usage/input error.
 */
import * as fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const USAGE = `Usage: node .cleargate/scripts/verify_host_stream.mjs --transcript <stream.jsonl> --manifest <manifest.json>
  Verifies, against the HOST's own captured stream-json transcript (never the agent's own
  returned JSON), that every label in the manifest's "labels" ran to completion under the
  manifest's "runId" on exactly the manifest's "model" — fails closed on anything missing,
  conflicting, incomplete, replayed, or extra. Exit 0 verified, 1 violations found, 2 usage error.
`;

/** One JSON object per non-blank line; non-JSON lines are skipped (mirrors parseClaudeStream). */
export function parseHostStream(jsonlText) {
  const events = [];
  for (const rawLine of String(jsonlText ?? '').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) events.push(obj);
  }
  return events;
}

/**
 * The exact label `wave_runner.js` builds for a dispatch (`ad.label + ' ' + id + ' pass ' + n`
 * past the first attempt) — exported so a caller building a manifest never re-derives this
 * string by hand and drifts from the real formula.
 */
export function expectedLabel(adapterLabel, itemId, attempt) {
  const n = Number(attempt) || 1;
  return adapterLabel + ' ' + itemId + (n > 1 ? ' pass ' + n : '');
}

/**
 * Verify one Workflow dispatch run (one Workflow tool call = one host-assigned `run_id`,
 * whose `workflow_progress` array accumulates one entry per `agent()` label it has made)
 * against `manifest = { runId, model, labels, sessionId?, toolUseId? }`.
 *
 * Fails closed (returns `{ ok: false, violations }`, never throws) on:
 *   - no host evidence at all for `runId`
 *   - more than one `task_started` for `runId` (should be exactly one Workflow dispatch)
 *   - a second, unrelated `local_workflow` dispatch anywhere in the transcript (an "extra
 *     workflow" the manifest never named)
 *   - any event bound to `runId` missing its own `uuid`, or whose `uuid` is reused for
 *     conflicting event content (an exact repeated row with the same `uuid` — a cumulative
 *     identical snapshot — is allowed)
 *   - a label the manifest expects that never appears, or never reaches `state: 'done'`
 *   - a label observed as `done` with no earlier `state: 'start'` ever observed for it
 *   - a label whose last-known `model` differs from the locked model, or whose `model`
 *     disagrees across its own snapshot history (mixed models, even in an earlier snapshot
 *     later overwritten)
 *   - a label present that the manifest does NOT expect (an extra/unaccounted dispatch)
 *   - a label replayed — reused by more than one distinct `agentId`, or restarted
 *     (`state: 'start'` observed again after an earlier `state: 'done'`)
 *   - a completed label reporting no positive token usage
 *   - a `task_started` not of `task_type: 'local_workflow'`, or any event bound to `runId`
 *     missing a nonempty `session_id`/`task_id`/`tool_use_id`, or one whose `task_id` or
 *     `tool_use_id` disagrees with the run's own `task_started` (foreign binding)
 *   - zero, or more than one, `system`/`task_notification` bound to `runId` (exactly one is
 *     required), or one whose `status` is not `'completed'`
 *   - a `workflow_progress` snapshot missing a nonempty `agentId` or `model`
 *   - evidence for `runId` spanning more than one `session_id` (or disagreeing with an
 *     explicit `manifest.sessionId`), or disagreeing with an explicit `manifest.toolUseId`
 *   - no completion `result` event for this run — either bound via `origin.runId`, or an
 *     originless (no task-notification `origin`) parent result sharing the run's own
 *     session — more than one such result (exactly one is required across both forms), or
 *     one that is an error, not `subtype: 'success'`, not `terminal_reason: 'completed'`,
 *     foreign to the run's own session, or whose `modelUsage` keys are empty or are not
 *     exactly `[model]` (mixed/parent usage included, even with no `origin` to hide behind);
 *     a result with a foreign `origin.runId` is never treated as this run's evidence
 *   - `manifest.labels` containing a duplicate label
 */
export function verifyTrustedHostRun(events, manifest) {
  const violations = [];
  const runId = manifest && manifest.runId;
  const model = manifest && manifest.model;
  const expectedLabels = Array.isArray(manifest && manifest.labels) ? manifest.labels : [];
  if (!runId) violations.push('manifest: missing "runId" to bind evidence to');
  if (!model) violations.push('manifest: missing "model" (the locked model)');
  if (expectedLabels.length === 0) violations.push('manifest: "labels" is empty — nothing to verify');
  const labelCounts = new Map();
  for (const l of expectedLabels) labelCounts.set(l, (labelCounts.get(l) ?? 0) + 1);
  for (const [l, count] of labelCounts) {
    if (count > 1) violations.push(`manifest: label "${l}" listed ${count} times — labels must be unique`);
  }
  if (violations.length > 0) return { ok: false, violations };

  const allEvents = Array.isArray(events) ? events : [];

  // Extra workflows: any OTHER `local_workflow` dispatch anywhere in the transcript is
  // evidence of a second real Workflow call the manifest never named.
  for (const e of allEvents) {
    if (e && typeof e === 'object' && e.type === 'system' && e.subtype === 'task_started' && e.task_type === 'local_workflow' && e.run_id !== runId) {
      violations.push(`extra workflow dispatch on host beyond the expected run: run_id "${e.run_id}"`);
    }
  }

  const sessionIds = new Set();
  let toolUseId = null;
  let sawRunEvidence = false;
  let taskStartedCount = 0;
  let lockedTaskId = null;
  let lockedToolUseId = null;
  /** uuid -> canonical JSON of the first event seen under it (detects forged/conflicting reuse). */
  const seenUuids = new Map();
  /** label -> [{ state, agentId, model, tokens, index }], in stream order. */
  const labelHistory = new Map();
  /** every system/task_notification bound to this run_id, in stream order. */
  const notifications = [];

  const requireBinding = (e, what) => {
    if (!(typeof e.session_id === 'string' && e.session_id)) violations.push(`run "${runId}" ${what} is missing a nonempty "session_id"`);
    if (!(typeof e.task_id === 'string' && e.task_id)) {
      violations.push(`run "${runId}" ${what} is missing a nonempty "task_id"`);
    } else if (lockedTaskId === null) {
      lockedTaskId = e.task_id;
    } else if (e.task_id !== lockedTaskId) {
      violations.push(`run "${runId}" ${what} has foreign task_id "${e.task_id}", expected "${lockedTaskId}"`);
    }
    if (!(typeof e.tool_use_id === 'string' && e.tool_use_id)) {
      violations.push(`run "${runId}" ${what} is missing a nonempty "tool_use_id"`);
    } else if (lockedToolUseId === null) {
      lockedToolUseId = e.tool_use_id;
    } else if (e.tool_use_id !== lockedToolUseId) {
      violations.push(`run "${runId}" ${what} has foreign tool_use_id "${e.tool_use_id}", expected "${lockedToolUseId}"`);
    }
  };

  for (const e of allEvents) {
    if (!e || typeof e !== 'object' || e.run_id !== runId) continue;

    if (typeof e.uuid === 'string' && e.uuid) {
      const canonical = JSON.stringify(e);
      const prior = seenUuids.get(e.uuid);
      if (prior === undefined) seenUuids.set(e.uuid, canonical);
      else if (prior !== canonical) violations.push(`uuid "${e.uuid}" reused for conflicting event data — refusing to trust replayed/forged evidence`);
      // an exact repeat (same uuid, same content) is a cumulative identical snapshot row: allowed.
    } else {
      violations.push('an event bound to this run is missing its required "uuid" field');
    }

    if (typeof e.session_id === 'string' && e.session_id) sessionIds.add(e.session_id);
    if (e.type === 'system' && e.subtype === 'task_started') {
      sawRunEvidence = true;
      taskStartedCount += 1;
      if (e.task_type !== 'local_workflow') {
        violations.push(`run "${runId}" task_started has task_type ${JSON.stringify(e.task_type)}, not "local_workflow"`);
      }
      requireBinding(e, 'task_started');
      if (typeof e.tool_use_id === 'string' && e.tool_use_id) toolUseId = e.tool_use_id;
    } else if (e.type === 'system' && e.subtype === 'task_progress') {
      sawRunEvidence = true;
      requireBinding(e, 'task_progress');
      if (Array.isArray(e.workflow_progress)) {
        for (const wp of e.workflow_progress) {
          if (!wp || typeof wp !== 'object' || typeof wp.label !== 'string') continue;
          if (!(typeof wp.agentId === 'string' && wp.agentId)) {
            violations.push(`dispatch "${wp.label}" has a workflow_progress snapshot missing a nonempty "agentId"`);
          }
          if (!(typeof wp.model === 'string' && wp.model)) {
            violations.push(`dispatch "${wp.label}" has a workflow_progress snapshot missing a nonempty "model"`);
          }
          const hist = labelHistory.get(wp.label) ?? [];
          hist.push({ state: wp.state, agentId: wp.agentId, model: wp.model, tokens: wp.tokens, index: wp.index });
          labelHistory.set(wp.label, hist);
        }
      }
    } else if (e.type === 'system' && e.subtype === 'task_updated') {
      sawRunEvidence = true;
    } else if (e.type === 'system' && e.subtype === 'task_notification') {
      sawRunEvidence = true;
      requireBinding(e, 'task_notification');
      notifications.push(e);
    }
  }

  if (notifications.length === 0) {
    violations.push(`no "task_notification" event found for run "${runId}"`);
  } else if (notifications.length > 1) {
    violations.push(`run "${runId}" has ${notifications.length} "task_notification" events — expected exactly one`);
  } else if (notifications[0].status !== 'completed') {
    violations.push(`run "${runId}" task_notification status is ${JSON.stringify(notifications[0].status)}, not "completed"`);
  }

  if (!sawRunEvidence) {
    violations.push(`no host evidence found for run "${runId}" — refusing to accept an unevidenced run`);
    return { ok: false, violations };
  }

  if (taskStartedCount !== 1) {
    violations.push(`run "${runId}" has ${taskStartedCount} "task_started" events — expected exactly one`);
  }

  if (typeof manifest.sessionId === 'string' && manifest.sessionId) {
    if (sessionIds.size !== 1 || !sessionIds.has(manifest.sessionId)) {
      violations.push(`session mismatch: expected exactly "${manifest.sessionId}", saw ${JSON.stringify([...sessionIds])}`);
    }
  } else if (sessionIds.size > 1) {
    violations.push(`run "${runId}" evidence spans more than one session: ${JSON.stringify([...sessionIds])}`);
  }
  if (typeof manifest.toolUseId === 'string' && manifest.toolUseId && toolUseId !== null && toolUseId !== manifest.toolUseId) {
    violations.push(`task binding mismatch: expected tool_use_id "${manifest.toolUseId}", saw "${toolUseId}"`);
  }

  const expectedSet = new Set(expectedLabels);
  for (const [label, hist] of labelHistory) {
    const agentIds = new Set(hist.map((h) => h.agentId).filter((a) => a !== undefined && a !== null));
    if (agentIds.size > 1) {
      violations.push(`replayed dispatch "${label}": ${agentIds.size} distinct agent ids reused the same label`);
    }
    const models = new Set(hist.map((h) => h.model).filter((m) => m !== undefined && m !== null));
    if (models.size > 1) {
      violations.push(`unstable model for "${label}" across host snapshots (mixed models, even if an earlier one): saw ${JSON.stringify([...models])}`);
    }
    let sawDone = false;
    let sawStart = false;
    for (const h of hist) {
      if (h.state === 'start') {
        sawStart = true;
        if (sawDone) {
          violations.push(`replayed dispatch "${label}": restarted after already completing`);
          break;
        }
      } else if (h.state === 'done') {
        sawDone = true;
      }
    }
    if (sawDone && !sawStart) {
      violations.push(`dispatch "${label}" reached "done" with no observed "start" — refusing to trust an unevidenced completion`);
    }
    if (!expectedSet.has(label)) {
      violations.push(`extra/unaccounted dispatch not in the expected manifest: "${label}"`);
    }
  }
  for (const label of expectedLabels) {
    const hist = labelHistory.get(label);
    if (!hist || hist.length === 0) {
      violations.push(`missing dispatch: "${label}"`);
      continue;
    }
    const last = hist[hist.length - 1];
    if (last.model !== model) {
      violations.push(`wrong model for "${label}": got ${JSON.stringify(last.model)}, locked to "${model}"`);
    }
    if (last.state !== 'done') {
      violations.push(`incomplete dispatch "${label}": last known state is ${JSON.stringify(last.state)}`);
    } else if (!(typeof last.tokens === 'number' && last.tokens > 0)) {
      violations.push(`completed dispatch "${label}" reports no positive token usage`);
    }
  }

  // Successful completion + result modelUsage — the host's own authoritative line, bound to
  // this exact run via `origin.runId` (never trusted from the agent's own schema output).
  // A live stream also carries a second, originless "parent" result row for the same
  // completion; that row is harmless and allowed (at most one), but never counted as the
  // run's own bound evidence, and a `result` row carrying any other origin is foreign and
  // rejected outright.
  const resultEvents = (Array.isArray(events) ? events : []).filter((e) => e && e.type === 'result');
  let boundCount = 0;
  let parentCount = 0;
  for (const last of resultEvents) {
    let label;
    if (last.origin) {
      if (last.origin.kind === 'task-notification' && last.origin.runId === runId) {
        boundCount++;
        label = `run "${runId}" bound completion result`;
      } else {
        violations.push(`run "${runId}" has a "result" event with a foreign origin (${JSON.stringify(last.origin)}) — refusing to trust it`);
        continue;
      }
    } else {
      parentCount++;
      if (parentCount > 1) {
        violations.push(`run "${runId}" has more than one originless parent "result" event — expected at most one`);
        continue;
      }
      label = `run "${runId}" originless parent completion result`;
    }
    if (last.is_error) violations.push(`${label} completed with is_error=true`);
    if (last.subtype !== 'success') violations.push(`${label} subtype is ${JSON.stringify(last.subtype)}, not "success"`);
    if (last.terminal_reason !== 'completed') violations.push(`${label} terminal_reason is ${JSON.stringify(last.terminal_reason)}, not "completed"`);
    if (!(typeof last.session_id === 'string' && last.session_id)) {
      violations.push(`${label} is missing a nonempty "session_id"`);
    } else if (sessionIds.size > 0 && !sessionIds.has(last.session_id)) {
      violations.push(`${label} session_id "${last.session_id}" is foreign to the run's own session evidence`);
    }
    const usageKeys = last.modelUsage && typeof last.modelUsage === 'object' ? Object.keys(last.modelUsage) : [];
    if (usageKeys.length === 0) {
      violations.push(`${label} carries no modelUsage — refusing to accept completion without host-reported usage`);
    } else if (!(usageKeys.length === 1 && usageKeys[0] === model)) {
      violations.push(`${label} modelUsage names ${JSON.stringify(usageKeys)}, not exactly ["${model}"]`);
    }
  }
  if (boundCount === 0) {
    violations.push(`no completion "result" event bound to run "${runId}" via origin.runId`);
  } else if (boundCount > 1) {
    violations.push(`run "${runId}" has ${boundCount} completion "result" events bound via origin.runId — expected exactly one`);
  }

  return { ok: violations.length === 0, violations };
}

function readJson(file, what) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new Error(`cannot read ${what} (${file}): ${e.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${what} is not valid JSON (${file}): ${e.message}`);
  }
}

function parseFlags(argv) {
  const f = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') f.help = true;
    else if (a === '--transcript' || a === '--manifest') {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
      f[a.slice(2)] = v;
    } else throw new Error(`unknown argument '${a}'`);
  }
  return f;
}

function usageFail(reason) {
  process.stderr.write(`verify_host_stream.mjs: ${reason}\n${USAGE}`);
  return 2;
}

export function main(argv = process.argv.slice(2)) {
  let flags;
  try {
    flags = parseFlags(argv);
  } catch (e) {
    return usageFail(e.message);
  }
  if (flags.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (!flags.transcript) return usageFail('missing --transcript');
  if (!flags.manifest) return usageFail('missing --manifest');
  let transcriptText;
  try {
    transcriptText = fs.readFileSync(flags.transcript, 'utf8');
  } catch (e) {
    return usageFail(`cannot read --transcript (${flags.transcript}): ${e.message}`);
  }
  let manifest;
  try {
    manifest = readJson(flags.manifest, 'manifest file');
  } catch (e) {
    return usageFail(e.message);
  }
  let lineNo = 0;
  for (const rawLine of transcriptText.split('\n')) {
    lineNo += 1;
    const line = rawLine.trim();
    if (!line) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch (e) {
      return usageFail(`--transcript line ${lineNo} is malformed (not valid JSON): ${e.message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return usageFail(`--transcript line ${lineNo} is malformed (not a JSON object)`);
    }
  }
  const events = parseHostStream(transcriptText);
  const { ok, violations } = verifyTrustedHostRun(events, manifest);
  if (ok) {
    process.stdout.write(`VERIFIED: run "${manifest.runId}" — ${manifest.labels.length} dispatch(es) on ${manifest.model}, trusted host evidence only.\n`);
    return 0;
  }
  process.stderr.write(`NOT VERIFIED: run "${manifest.runId}":\n`);
  for (const v of violations) process.stderr.write(`  - ${v}\n`);
  return 1;
}

function isEntry() {
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}
if (isEntry()) process.exitCode = main();
