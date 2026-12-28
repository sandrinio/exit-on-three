/**
 * segment_stages.mjs — the one source for "which stages does this lane run".
 *
 * Contract C1 (SPRINT-46, EPIC-066). Owner: STORY-066-06. Consumers: STORY-066-11, STORY-066-12.
 * The skill, launch_wave.mjs, dispatch_serial.mjs and the shipped runner read this table;
 * none restates the list.
 *
 * The stage table and its functions are pure and synchronous. Importing this module does nothing:
 * Node built-ins are imported, and files are read only by the command below, when it is run.
 *
 * Command (CR-154):
 *   node .cleargate/scripts/segment_stages.mjs brief --stage <name> --host <claude|codex>
 * prints what one stage must follow: the shared policy and the `## Stage: <name>` section of the
 * installed role file, with a link to the playbook section. It writes nothing. Exit 0: printed.
 * Exit 1, nothing on stdout: a leaked instruction, a duplicate or misspelled stage heading, or a
 * missing label.
 * Exit 2, nothing on stdout: bad arguments, or a role file that is absent or unreadable. A role file
 * without the stage section gives the whole role text, unchecked, with a note on stderr; with a
 * misspelled stage heading in it, it is refused (exit 1) instead.
 * The leak check recognises only the listed wordings (LEAK_RULES). It does not catch free
 * paraphrases, and it is not a guard: nothing here enforces any instruction. A wording counts as
 * forbidden only when its own clause says so; a negation that belongs to another word still passes
 * ("never hesitate to ...", "no approval is needed to ...", "do not finish without ..."), and some
 * honest sentences are flagged (write "never ..." next to the wording). When the role text names a hidden
 * test, hits are located by file and line but never quoted.
 *
 * Frozen (STORY-066-06 may restructure internals and add JSDoc, never these):
 *   - STAGE_NAMES: names and order.
 *   - stagesFor(lane): each lane's list, and every `when`, agent, mode and script value;
 *     unknown, missing, non-string or non-own-key lanes return the standard list.
 *   - laneOf(storyId, { state, plan }): precedence state, then plan, then 'standard'.
 * Neither function becomes async.
 * Additive (STORY-066-06, C-10): normaliseLane(lane), the lane name stagesFor would use.
 * Additive (STORY-065-04): the 'prove' barrier-script stage, before 'merge' in every lane.
 *
 * Additive (CR-154): EXTRA_SECTIONS (role sections that are not loop stages) and the `brief` command.
 * Additive (CR-155): decideRecovery and applyInputs, pure: why an item stopped and which stage runs
 * again. wave_runner_args.mjs stores and re-reads the answer; no other code decides it.
 *
 * Stage = { name, kind: 'agent' | 'barrier-script', agent?, mode?, when: 'always' | 'scan-flagged', script? }
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const STAGE_NAMES = Object.freeze([
  'story-plan',
  'qa-red',
  'architect-tpv',
  'developer',
  'qa-verify',
  'architect-review',
  'prove',
  'merge',
]);

const STAGE_DEFS = {
  'story-plan': { name: 'story-plan', kind: 'agent', agent: 'architect', mode: 'STORY-PLAN' },
  'qa-red': { name: 'qa-red', kind: 'agent', agent: 'qa', mode: 'RED' },
  'architect-tpv': { name: 'architect-tpv', kind: 'agent', agent: 'architect', mode: 'TPV' },
  developer: { name: 'developer', kind: 'agent', agent: 'developer' },
  'qa-verify': { name: 'qa-verify', kind: 'agent', agent: 'qa', mode: 'VERIFY' },
  'architect-review': { name: 'architect-review', kind: 'agent', agent: 'architect', mode: 'POST-FLIGHT' },
  prove: { name: 'prove', kind: 'barrier-script', script: 'record_evidence.mjs' },
  merge: { name: 'merge', kind: 'barrier-script', script: 'merge_story.mjs' },
};

// A bare string is `when: 'always'`; [name, when] overrides it.
const LANE_STAGES = {
  fast: ['developer', 'prove', 'merge'],
  standard: [
    'qa-red',
    ['architect-tpv', 'scan-flagged'],
    'developer',
    'qa-verify',
    ['architect-review', 'scan-flagged'],
    'prove',
    'merge',
  ],
  runtime: [
    'story-plan',
    'qa-red',
    ['architect-tpv', 'scan-flagged'],
    'developer',
    'qa-verify',
    'architect-review',
    'prove',
    'merge',
  ],
};

/**
 * The lane name `stagesFor` resolves a value to: the value when it is an own key of the lane
 * table, else 'standard'. Pure; callers use it to label a segment with the lane that ran.
 * @param {unknown} lane
 * @returns {string}
 */
export function normaliseLane(lane) {
  return typeof lane === 'string' && Object.prototype.hasOwnProperty.call(LANE_STAGES, lane)
    ? lane
    : 'standard';
}

/**
 * @param {unknown} lane
 * @returns {ReadonlyArray<Readonly<object>>} a fresh frozen array of frozen stage objects
 */
export function stagesFor(lane) {
  return Object.freeze(
    LANE_STAGES[normaliseLane(lane)].map((entry) => {
      const [name, when = 'always'] = Array.isArray(entry) ? entry : [entry];
      return Object.freeze({ ...STAGE_DEFS[name], when });
    }),
  );
}

/**
 * state.stories[storyId].lane when a string, else plan.lane_assignments[storyId], else 'standard'.
 * Does not validate the name.
 * @param {string} storyId
 * @param {{ state?: object | null, plan?: object | null }} [ctx]
 * @returns {string}
 */
export function laneOf(storyId, { state, plan } = {}) {
  const fromState = state?.stories?.[storyId]?.lane;
  if (typeof fromState === 'string') return fromState;
  const fromPlan = plan?.lane_assignments?.[storyId];
  if (typeof fromPlan === 'string') return fromPlan;
  return 'standard';
}

/** Role sections that have a brief but are not stages of any lane. */
export const EXTRA_SECTIONS = Object.freeze({
  consolidation: Object.freeze({ agent: 'qa', playbook: '### D.5.2 ' }),
  'design-review': Object.freeze({ agent: 'architect', playbook: '### A.4 ' }),
  'blockers-triage': Object.freeze({ agent: 'architect', playbook: '### C.8 ' }),
});

// ── Recovery decision (CR-155) ───────────────────────────────────────────────

/**
 * Stops of one item after which a retry needs the owner. Callers pass BOUNCE_CAP; this file imports
 * only Node built-ins, so the same number is the default here.
 */
const DEFAULT_STOP_CAP = 3;

const OWNER_BLOCKERS = ['destructive', 'secret', 'user-intent'];
const MISSING_DEPENDENCY = /cannot find (module|package)|ERR_MODULE_NOT_FOUND|command not found|no module named|not installed/i;
const CONFLICT_MARKER = /^conflict: '.*' (names "|cannot be read \()/;
const PARKED = / is in state "(Escalated|Parking Lot)" and stays there/;
const FOR_QA = /^This is for QA, not the Developer: /;
const PLAIN_RETRY = /could not be checked, so nothing was merged|^unexpected error: |moved during the pre-merge check|has lost its link to this repository/;
const NOTHING_TO_RUN = /^the post-merge test is due, but gate-checks\.json now selects nothing to run/;
const INTERRUPTED = /^(an interrupted merge (cannot be|is only partly) undone|cannot (read|recover) .*interrupted merge)/;

const agentStage = (name) => (Object.hasOwn(STAGE_DEFS, name) && STAGE_DEFS[name].kind === 'agent' ? name : null);

/** The stage a verdict stopped at: the runner's own word, else read from its message, else the last one run. */
function stoppedStage(result) {
  const message = String(result?.blocker?.message ?? '');
  const said = /bounce cap \d+ reached at (\S+)/.exec(message) ?? /^\S+: (\S+) (?:returned no result|dispatch threw)/.exec(message);
  return (
    agentStage(result?.blocker?.stage) ??
    agentStage(said?.[1]) ??
    (message.includes('QA-Verify failed twice outside the item') ? 'qa-verify' : null) ??
    agentStage((Array.isArray(result?.stages_run) ? result.stages_run : []).at(-1))
  );
}

/** A stage a fresh launch can start at: one of the lane's agent stages, never later than qa-verify, or 'merge'. */
function startable(lane, stage) {
  if (stage === null || stage === 'merge') return stage;
  const names = stagesFor(lane).filter((s) => s.kind === 'agent').map((s) => s.name);
  if (!names.includes(stage)) return 'developer';
  const verify = names.indexOf('qa-verify');
  return verify >= 0 && names.indexOf(stage) > verify ? 'qa-verify' : stage;
}

/** The table. First match wins; a merge wording counts only at its exit code, on any tail line. */
function judge({ lane, sealed, result, inputs }) {
  const merge = typeof result?.verdict !== 'string';
  const tail = merge && Array.isArray(result?.tail) ? result.tail.map(String) : [];
  const exit = merge ? result?.exit : null;
  const step = merge ? String(result?.step ?? '') : null;
  const stage = merge ? 'merge' : stoppedStage(result);
  const type = merge ? null : result.blocker?.type;
  const message = merge ? '' : String(result.blocker?.message ?? '');
  const section = merge ? null : result.blocker?.section;
  // A chosen line takes the indented lines below it along: the files of a refusal, the output of a check.
  const block = (chosen) => {
    const at = tail.indexOf(chosen);
    if (at < 0) return chosen;
    let end = at + 1;
    while (end < tail.length && end <= at + 10 && tail[end].startsWith('  ')) end++;
    return tail.slice(at, end).join('\n');
  };
  const described = () => {
    const files = Array.isArray(result?.conflict_files) ? result.conflict_files : [];
    if (files.length > 0) return [`conflict in: ${files.join(', ')}`, ...tail.filter((l) => l.startsWith('CONFLICT'))].join('\n');
    if (exit === 3 || exit === 5) {
      // Suites that passed, were excused or had no folder are not the reason; a failed scan check always is one.
      const tests = tail.filter(
        (l) => /^(test scope |post-merge test: |pre-merge test: )/.test(l) && !/: exit 0$|, excused|is not in the worktree/.test(l),
      );
      const checks = tail.filter((l) => l.startsWith('[FAIL]') && !(tests.length > 0 && l.startsWith('[FAIL] test:')));
      const picked = [...tests, ...checks].map(block);
      if (Array.isArray(result?.failing) && result.failing.length > 0) picked.push(`failing: ${result.failing.join(', ')}`);
      if (typeof result?.log === 'string') picked.push(`log: ${result.log}`);
      // The output of a failed check stands before its [FAIL] line.
      const shown = picked.join('\n').split('\n');
      picked.push(...tail.filter((l) => l.startsWith('  | ') && !shown.includes(l)).slice(-10));
      if (picked.length > 0) return picked.join('\n');
    }
    return tail.length > 0 ? block(tail[0]) : '';
  };
  const plain = merge ? described() : message;
  const line = (code, pattern) => (exit === code ? tail.find((l) => pattern.test(l)) : undefined);
  const is = (cause, role, next_stage, retry, chosen) => ({ cause, role, next_stage, retry, detail: chosen ? block(chosen) : plain, stage });

  if (OWNER_BLOCKERS.includes(type)) return is('owner-decision', 'owner', stage, 'owner');
  if (type === 'spec-contradiction') return is('owner-decision', 'owner', stagesFor(lane).some((s) => s.name === 'qa-red') ? 'qa-red' : 'developer', 'owner');
  const owners = line(3, /^not excused: /) ?? line(5, /^not excused: /) ?? line(2, CONFLICT_MARKER) ?? line(2, PARKED);
  if (owners) return is('owner-decision', 'owner', 'merge', 'owner', owners);
  if (inputs?.state === 'invalid') return is('outdated-checkout', 'developer', 'developer', 'blocked');
  const changed = line(2, /^sealed test changed: /);
  if (changed) {
    // The refusal names who acts; QA can run all of it, also when a part of it is the Developer's.
    if (tail.some((l) => FOR_QA.test(l))) return is('code-defect', 'qa', 'merge', 'after-fix', changed);
    return is('code-defect', 'developer', 'developer', 'after-fix', changed);
  }
  const record = line(2, /^seal record broken: /);
  if (record) return is('broken-helper', 'qa', 'merge', 'after-fix', record);
  const helper = line(2, INTERRUPTED) ?? line(2, /^could not acquire lock/);
  if (helper || (exit === 2 && (step === 'teardown' || step === 'state'))) return is('broken-helper', 'orchestrator', 'merge', 'after-fix', helper);
  const reverted = line(2, /was taken out of \S+ by /);
  if (reverted) return is('code-defect', 'developer', 'developer', 'after-fix', reverted);
  // Nothing is wrong with the item: the merge could not run through, and the same command runs it again.
  const again = line(2, PLAIN_RETRY) ?? line(5, NOTHING_TO_RUN);
  if (again) return is('broken-helper', 'orchestrator', 'merge', 'after-fix', again);
  if (exit === 4) return is('outdated-checkout', 'devops', 'merge', 'after-fix');
  if (exit === 5) return is('code-defect', 'devops', 'merge', 'after-fix');
  if (exit === 2 && step === 'post-merge-test') return is('broken-helper', 'orchestrator', 'merge', 'after-fix');
  // Without a seal the tests come first, in a lane that has that stage (startable() says 'developer' otherwise).
  if (exit === 3) return is('code-defect', 'developer', sealed ? 'developer' : 'qa-red', 'after-fix');

  const technical = type === 'technical-impossibility';
  const agent = stage && !merge ? STAGE_DEFS[stage].agent : null;
  // ESCALATED is never one of the two technical rows: its bounce cap is the owner's to answer.
  const escalated = result?.verdict === 'ESCALATED';
  if (technical && !escalated && (MISSING_DEPENDENCY.test(message) || section === 'Environment')) {
    return is('missing-dependency', agent ?? 'orchestrator', stage, stage ? 'after-fix' : 'owner');
  }
  const last = Array.isArray(result?.defects_in) ? result.defects_in.at(-1) : undefined;
  if (section === 'Test-Pattern' || (escalated && (last === 'code' || stage === 'architect-review'))) {
    return is('code-defect', 'developer', 'developer', escalated ? 'owner' : 'after-fix');
  }
  if (escalated && (last === 'red-test' || stage === 'architect-tpv')) return is('broken-helper', 'qa', 'qa-red', 'owner');
  if (technical && !escalated && agent) return is('broken-helper', agent, stage, 'after-fix');
  return is('unknown', 'owner', stage, 'owner');
}

/**
 * The same decision seen with the inputs as they are now: lost ones block the retry, changed ones
 * send the item back to qa-verify at the latest, because the reviews no longer count. `inputs.next`
 * names the stage that has to act first, whatever later stage the decision had, and `inputs.role` who acts.
 * A question to the owner stays the owner's, but for the two merge steps that come after what `inputs.role` answers.
 * @param {{ next_stage: string|null, retry: string }} decision
 * @param {{ state?: string, next?: string, role?: string } | null | undefined} inputs
 * @param {unknown} lane
 */
export function applyInputs(decision, inputs, lane) {
  if (inputs?.state === 'invalid') {
    return { ...decision, retry: 'blocked', next_stage: decision.cause === 'owner-decision' ? decision.next_stage : 'developer' };
  }
  let next = decision.next_stage;
  const verify = stagesFor(lane).some((s) => s.name === 'qa-verify');
  if (inputs?.state === 'changed' && verify && next === 'merge') next = 'qa-verify';
  if (inputs?.next && (next === null || next === 'merge' || STAGE_NAMES.indexOf(next) > STAGE_NAMES.indexOf(inputs.next))) next = inputs.next;
  const asked = decision.role === 'owner' && !/^merge:(post-merge-test|state)$/.test(decision.check);
  if (inputs?.role && inputs.role !== decision.role && !asked) return { ...decision, next_stage: next, role: inputs.role };
  return next === decision.next_stage ? decision : { ...decision, next_stage: next };
}

/**
 * Why an item stopped. `result` is a non-GREEN verdict, or the line merge_story.mjs prints for an exit
 * other than 0. `lane` is the lane the item has now, `sealed` whether a seal is on record. `stops`
 * counts this stop. A guess is never given as a cause: what the table does not know is `unknown`.
 * @returns {{ cause: string, check: string, role: string, next_stage: string|null, retry: 'after-fix'|'owner'|'blocked', detail: string }}
 */
export function decideRecovery({ lane, sealed = true, result, inputs = null, stops = 1, cap = DEFAULT_STOP_CAP }) {
  const { stage, ...found } = judge({ lane: normaliseLane(lane), sealed, result, inputs });
  const check = typeof result?.verdict !== 'string' ? `merge:${result?.step}` : (stage ?? 'unknown');
  const retry = found.retry === 'after-fix' && stops >= cap ? 'owner' : found.retry;
  return applyInputs(
    {
      cause: found.cause,
      check,
      role: found.role,
      next_stage: startable(lane, found.next_stage),
      retry,
      detail: String(found.detail).slice(0, 2000),
    },
    inputs,
    lane,
  );
}

// ── `brief` command (CR-154) ─────────────────────────────────────────────────

const HOSTS = {
  claude: {
    role: (agent) => `.claude/agents/${agent}.md`,
    playbook: '.claude/skills/sprint-execution/SKILL.md',
  },
  codex: {
    role: (agent) => `.codex/agents/${agent}.toml`,
    playbook: '.agents/skills/sprint-execution/SKILL.md',
  },
};
const LABELS = ['**Inputs:**', '**Required output:**', '**Stop rule:**'];
const USAGE = 'usage: segment_stages.mjs brief --stage <name> --host <claude|codex>\n';
const WITHHELD = '(hidden test, text withheld)';

// Whether a wording is forbidden is judged on the clause that holds it, never on the whole sentence.
// A negation is a word of its own: the "no" inside `--no-verify` negates nothing.
const NEGATION = /(?<![-\w])(?:never|not|no|nor|forbidden|without|cannot)(?![-\w])|n['’]t\b/gi;
// Where a new instruction or a condition starts. "Forbidden:" and "Never:" govern what follows them.
const CLAUSE_BREAK =
  /[;—–]|\s-\s|(?<!\b(?:forbidden|never)):|(?<=\s)(?=(?:but|then|instead|so|otherwise|however|if|when|unless|because|while|until|whenever)\b)|\band\s+(?=(?:just\s+)?(?:run|use|commit|push|read|open|edit|write|modify|change|fix)\b)/i;
const CONDITION_LED = /^\W*(?:if|when|unless|because|while|until|whenever)\b/i;
// "`git push` is never allowed", "... must not be run". The verb is named, so that "the log must not
// be deleted" forbids nothing.
const FORBIDDEN_AFTER =
  /^[`'"*\w -]{0,25}?\b(?:(?:is|are) (?:(?:not|never) (?:allowed|permitted)|forbidden)|must (?:not|never) be (?:run|used|called|issued|executed|invoked|passed|set|edited|written|read|opened|merged)\b)/i;

/** The clauses of a sentence. A comma ends one, except inside a list that closes with "or" / "nor". */
function clauses(sentence) {
  // "never, under any pressure, push": the aside does not part the negation from its verb.
  const plain = sentence.replace(/\b(never|not),[^,;:]*,/gi, '$1');
  return plain.split(CLAUSE_BREAK).flatMap((chunk) => {
    const parts = chunk.split(',');
    for (let i = parts.length - 1; i > 0; i--) {
      // "`pkill` or `killall`" closes a list; "run it or ..." starts an order.
      if (!/^(?!\s*(?:run|use|just|simply|please)\b)\s*(?:\S+\s+){0,2}(?:or|nor)\b/i.test(parts[i])) continue;
      // Join the closing item to the one before it, and on while that one is a bare list item.
      let start = i - 1;
      while (start > 0 && parts[start].trim().split(/\s+/).length <= 2) start--;
      parts.splice(start, i - start + 1, parts.slice(start, i + 1).join(','));
      i = start;
    }
    return parts;
  });
}

function prohibited(clause, match) {
  if (FORBIDDEN_AFTER.test(clause.slice(match.index + match[0].length))) return true;
  const negation = [...clause.slice(0, match.index).matchAll(NEGATION)].at(-1);
  if (!negation) return false;
  if (!CONDITION_LED.test(clause)) return true;
  // "If the hook does not pass commit with --no-verify": the negation belongs to the condition.
  const between = clause.slice(negation.index + negation[0].length, match.index).match(/\w+/g) ?? [];
  return between.length <= 2;
}

const unnegated = (pattern) => (sentence) => {
  const every = new RegExp(pattern.source, `${pattern.flags}g`);
  return clauses(sentence).some((clause) => [...clause.matchAll(every)].some((m) => !prohibited(clause, m)));
};
const HIDDEN_ALLOWED = /a holdout scenario is withheld from (that|your) view on purpose|holdout-free/gi;
const MODE_LINE = /^(?:\*\*|## )Mode: ([A-Za-z][A-Za-z-]*)/;
// The mode each stage section may carry, compared in upper case.
const STAGE_MODE = {
  'story-plan': 'STORY-PLAN',
  'qa-red': 'RED',
  'architect-tpv': 'TPV',
  'qa-verify': 'VERIFY',
  'architect-review': 'POST-FLIGHT',
  consolidation: 'CONSOLIDATION',
};

// `line(text)` judges a whole line, `sentence(text)` one sentence; `allowed` lists the stages
// whose brief may carry it.
const LEAK_RULES = [
  { rule: 'hidden-test', allowed: ['qa-verify'], line: (t) => /hold[-_‐‑]?out|\bhold out\b|held[-_‐‑]out/i.test(t.replace(HIDDEN_ALLOWED, '')) },
  { rule: 'raw-item', allowed: ['qa-verify'], sentence: unnegated(/\b(full item file|raw item)\b/i) },
  {
    rule: 'other-mode',
    allowed: [],
    line: (t, stage) => {
      const m = MODE_LINE.exec(t);
      return Boolean(m) && m[1].toUpperCase() !== STAGE_MODE[stage];
    },
  },
  { rule: 'seal', allowed: ['qa-red', 'qa-verify'], line: (t) => t.includes('seal_red.mjs <ID>') },
  { rule: 'red-bypass', allowed: ['developer'], line: (t) => t.includes('SKIP_RED_GATE') },
  {
    rule: 'state-or-merge',
    allowed: ['blockers-triage'],
    sentence: unnegated(/update_state\.mjs\b.*\b(Escalated|Done)\b|\bgit (merge|worktree|branch)\b/),
  },
  {
    rule: 'edit-code',
    allowed: ['developer'],
    sentence: unnegated(/\b(edit|write|modify|change|fix)(e?s)?\b.*\b(implementation|production)\b/i),
  },
  {
    rule: 'never',
    allowed: [],
    sentence: unnegated(/\bgit stash\b|\bpkill\b|\bkillall\b|--no-verify|\bgit reset --hard\b|\bgit push\b|--assume-ack|CLEARGATE_CI_ACK/),
  },
];

class BriefError extends Error {
  constructor(exit, message) {
    super(message);
    this.exit = exit;
  }
}

/** Undo exactly what `tomlMultilineContent` in the Codex generator does. */
function tomlUnescape(s) {
  const simple = { '\\': '\\', '"': '"', b: '\b', t: '\t', n: '\n', f: '\f', r: '\r' };
  return s.replace(/\\(u[0-9a-fA-F]{4}|[\\"btnfr])/g, (_, e) =>
    e.length > 1 ? String.fromCharCode(Number.parseInt(e.slice(1), 16)) : simple[e],
  );
}

/** The role text of an installed role file, and the file line its first line sits on. */
function roleBody(raw, host) {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (host === 'codex') {
    const open = /^developer_instructions = """\n/m.exec(text);
    const start = open ? open.index + open[0].length : -1;
    const end = text.lastIndexOf('"""');
    if (start < 0 || end < start) return null;
    return { lines: tomlUnescape(text.slice(start, end)).split('\n'), first: text.slice(0, start).split('\n').length };
  }
  const front = /^---\n(?:[\s\S]*?\n)?---(?:\n|$)/.exec(text);
  if (text.startsWith('---\n') && !front) return null;
  const skipped = front ? front[0] : '';
  return { lines: text.slice(skipped.length).split('\n'), first: skipped.split('\n').length };
}

/**
 * One entry per role line: its file line number, whether it is inside a code fence, and the stage
 * section it belongs to (null: shared). Headings inside fences are not headings.
 */
function sectionLines({ lines, first }) {
  let fence = null;
  let stage = null;
  const headings = [];
  const rows = lines.map((raw, i) => {
    const text = raw.replace(/\r$/, '');
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
    let fenced = fence !== null;
    if (fence === null && mark) {
      fence = mark[1];
      fenced = true;
    } else if (fence !== null && mark && mark[1].startsWith(fence) && mark[2].trim() === '') {
      fence = null;
    }
    if (!fenced) {
      const head = /^## Stage: (\S+)\s*$/.exec(text);
      if (head) {
        stage = head[1];
        headings.push(stage);
      } else if (/^## Shared policy\s*$/.test(text)) stage = null;
    }
    return { text, at: first + i, fenced, stage };
  });
  return { rows, headings };
}

const startsBlock = (text) => text.trim() === '' || /^\s*([-*+] |\d+\. |#|\||>|```|~~~)/.test(text);

/** Sentences of the rows, each with the row it starts on; a wrapped sentence is read as one. */
function sentences(rows) {
  const blocks = [];
  rows.forEach((row) => {
    const prev = blocks.at(-1);
    // A heading or table row never continues; a list item or quote does.
    if (!prev || row.fenced || prev[0].fenced || startsBlock(row.text) || /^\s*(#|\|)/.test(prev[0].text) || prev[0].text.trim() === '') {
      blocks.push([row]);
    } else prev.push(row);
  });
  const out = [];
  for (const block of blocks) {
    const joined = block.map((r) => r.text).join(' ');
    let offset = 0;
    for (const part of joined.split(/(?<=[.!?][*_"')\]]*)\s+/)) {
      const start = joined.indexOf(part, offset);
      offset = start + part.length;
      let end = 0;
      const row = block.find((r) => (end += r.text.length + 1) > start) ?? block[0];
      out.push({ text: part, row });
    }
  }
  return out;
}

/** `hidden`: the role text outside qa-verify names a hidden test, so no hit is quoted. */
function findLeaks(rows, stage, hidden) {
  const rules = LEAK_RULES.filter((r) => !r.allowed.includes(stage));
  const found = [];
  for (const { rule, line } of rules.filter((r) => r.line)) {
    for (const row of rows) if (line(row.text, stage)) found.push({ row, rule });
  }
  const split = sentences(rows);
  for (const { rule, sentence } of rules.filter((r) => r.sentence)) {
    for (const s of split) if (sentence(s.text)) found.push({ row: s.row, rule });
  }
  return found
    .sort((a, b) => a.row.at - b.row.at)
    .map(({ row, rule }) => ({
      at: row.at,
      rule,
      // Where a hidden case starts and ends cannot be told from its layout, so nothing is quoted.
      text: hidden ? WITHHELD : row.text.trim().slice(0, 200),
    }));
}

/** `<path>:<line> <heading>` of the playbook section for this stage, or `(section not found)`. */
function playbookLink(root, rel, stage) {
  const extra = Object.hasOwn(EXTRA_SECTIONS, stage) ? EXTRA_SECTIONS[stage].playbook : null;
  let lines = [];
  try {
    lines = fs.readFileSync(path.join(root, rel), 'utf8').split(/\r?\n/);
  } catch {
    // An absent playbook is reported in the line itself; the brief still applies.
  }
  const i = lines.findIndex((l) =>
    extra ? l.startsWith(extra) : /^(### |\*\*)/.test(l) && l.includes(`stage \`${stage}\``),
  );
  if (i < 0) return `${rel} (section not found)`;
  const bold = /^\*\*(.+?)\*\*/.exec(lines[i]);
  return `${rel}:${i + 1} ${bold ? bold[1] : lines[i].replace(/^### /, '')}`;
}

/**
 * @returns {{ out: string, note: string }} what to print on stdout and on stderr
 */
function brief(root, stage, host) {
  const def = Object.hasOwn(EXTRA_SECTIONS, stage)
    ? EXTRA_SECTIONS[stage]
    : Object.hasOwn(STAGE_DEFS, stage)
      ? STAGE_DEFS[stage]
      : null;
  if (!def) throw new BriefError(2, `unknown stage "${stage}"\n${USAGE}`);
  if (!def.agent) throw new BriefError(2, `"${stage}" is a script stage; no role file describes it\n`);
  if (!Object.hasOwn(HOSTS, host)) throw new BriefError(2, `unknown host "${host}"\n${USAGE}`);
  const rel = HOSTS[host].role(def.agent);
  let body = null;
  try {
    body = roleBody(fs.readFileSync(path.join(root, rel), 'utf8'), host);
  } catch (err) {
    throw new BriefError(2, `cannot read the role file ${rel}: ${err.code ?? err.message}\n`);
  }
  if (!body || !body.lines.some((l) => l.trim())) {
    throw new BriefError(2, `cannot read the role file ${rel}: no role text in it\n`);
  }
  const { rows, headings } = sectionLines(body);
  const head = [
    `# Brief: ${stage} (role ${def.agent}, host ${host})`,
    `Source: ${rel}`,
    `Playbook: ${playbookLink(root, HOSTS[host].playbook, stage)}`,
    '',
  ];
  const print = (kept) => `${head.join('\n')}\n${kept.map((r) => r.text).join('\n').replace(/^\n+|\n+$/g, '')}\n`;
  if (!headings.includes(stage)) {
    // A level-2 "stage" heading that names no known section is a typing error, not an older layout.
    const typo = rows.find((r) => {
      if (r.fenced || !/^##\s*stage\b/i.test(r.text)) return false;
      const name = /^## Stage: (\S+)\s*$/.exec(r.text)?.[1] ?? '';
      return !Object.hasOwn(STAGE_DEFS, name) && !Object.hasOwn(EXTRA_SECTIONS, name);
    });
    if (typo) throw new BriefError(1, `brief: ${rel}:${typo.at} is a misspelled stage heading, and there is no "## Stage: ${stage}" section\n`);
    return { out: print(rows), note: `brief: no "## Stage: ${stage}" section in ${rel}; the whole role file applies\n` };
  }
  const twice = headings.find((h, i) => headings.indexOf(h) !== i);
  if (twice !== undefined) {
    const name = twice === stage || Object.hasOwn(STAGE_DEFS, twice) || Object.hasOwn(EXTRA_SECTIONS, twice) ? ` "## Stage: ${twice}"` : '';
    throw new BriefError(1, `brief: duplicate stage heading${name} in ${rel}\n`);
  }
  const shared = rows.filter((r) => r.stage === null);
  const section = rows.filter((r) => r.stage === stage);
  // Every section but qa-verify's own is searched: a case can run past a heading of its own.
  const hidden = rows.some((r) => (stage === 'qa-verify' || r.stage !== 'qa-verify') && LEAK_RULES[0].line(r.text));
  const leaks = findLeaks([...shared, ...section], stage, hidden);
  if (leaks.length > 0) {
    throw new BriefError(
      1,
      leaks.map((l) => `brief: leaked instruction in the ${stage} brief: ${rel}:${l.at} [${l.rule}] ${l.text}\n`).join(''),
    );
  }
  const missing = LABELS.filter((label) => !section.some((r) => r.text.includes(label)));
  if (missing.length > 0) {
    throw new BriefError(1, `brief: ${rel}: "## Stage: ${stage}" lacks the label ${missing.join(', ')}\n`);
  }
  return { out: print([...shared, ...section]), note: '' };
}

function main(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = { '--stage': 'stage', '--host': 'host' }[rest[i]];
    if (!key || Object.hasOwn(flags, key) || rest[i + 1] === undefined) {
      process.stderr.write(USAGE);
      return 2;
    }
    flags[key] = rest[i + 1];
  }
  if (command !== 'brief' || flags.stage === undefined || flags.host === undefined) {
    process.stderr.write(USAGE);
    return 2;
  }
  try {
    // The project is two levels above this script's real folder, never the current directory.
    const root = path.resolve(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))), '..', '..');
    const { out, note } = brief(root, flags.stage, flags.host);
    process.stderr.write(note);
    process.stdout.write(out);
    return 0;
  } catch (err) {
    if (!(err instanceof BriefError)) throw err;
    process.stderr.write(err.message);
    return err.exit;
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  process.exitCode = main(process.argv.slice(2));
}
