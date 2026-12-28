---
name: sprint-execution
description: |
  Use to orchestrate the five-dispatch sprint loop end-to-end — Architect → QA-Red →
  Developer → QA-Verify → Reporter — across one ClearGate sprint. Activates from sprint kickoff
  (preflight + cut sprint branch + state init) through per-story execution
  (worktree → dev → QA → flashcard gate → merge) into walkthrough and Gate-4 close.
  Triggers: SessionStart banner mentioning an active sprint; explicit user phrases
  "start the sprint", "run the sprint", "execute the sprint", "begin sprint
  execution", "kick off SPRINT-NN", "run STORY-NNN-NN"; CLI directives ending
  with `→ Load skill: sprint-execution`. The skill does not draft work items, run
  triage, or manage planning — those stay in always-on CLAUDE.md surface.
---

# Sprint Execution — The Playbook

You are the **Orchestrator**. You read this playbook top to bottom once when a sprint becomes active, then execute it. You never write production code. You delegate every implementation step to the four execution agents (`architect`, `developer`, `qa`, `reporter`) by spawning them via the `Agent` tool with the matching `subagent_type`.

This skill is the **execution-time** layer. Triage, drafting, and pre-sprint planning stay in CLAUDE.md and `cleargate-protocol.md`. Read those before deciding to load this skill.

---

## 0. When This Skill Loads

Three explicit load points (belt-and-suspenders — the SKILL description handles the rest):

1. **SessionStart banner.** When the doctor banner reports `Active sprint: SPRINT-NN`, the skill auto-loads. (Banner emitted by `.claude/hooks/session-start.sh`; `.cleargate/sprint-runs/.active` is the sentinel file.)
2. **CLI directive.** Any `cleargate sprint *` command finishing with the line `→ Load skill: sprint-execution` instructs the orchestrator to load this skill before continuing.
3. **Natural-language triggers.** "start the sprint", "kick off SPRINT-NN", "run the sprint", "execute the loop", "run STORY-NNN-NN" → load the skill, do not improvise.

If you are running a sprint and you have not loaded this skill yet, **stop and load it now**. Do not orchestrate from memory.

---

## 0.5 Goal-First Execution

**The sprint goal is the success criterion — not the count of merged stories.** A sprint where every story passes QA but the goal is not met is a failed sprint. Read `sprint_goal:` from the active sprint plan's frontmatter (or §1 if unstructured) at kickoff and treat it as the anchor for every decision the orchestrator makes.

Five touchpoints where the goal is the tiebreaker:

1. **Kickoff (§A.5).** Surface the sprint goal verbatim in chat before any Architect dispatch. State it as the explicit acceptance condition for the sprint, and derive + record the Goal Acceptance Check at the same halt (§A.5 below).
2. **Architect dispatch (§A.4, §C).** Pass the sprint goal in every Architect dispatch (Sprint Design Review and story plan). The Sprint Design Review §2.1 carries one `GOAL_RELATION` line per milestone, and a story plan should reference how its story advances the goal, not only what files it changes.
3. **Mid-sprint CR triage (§C.10 rubric → §C.11 routing).** When classifying `CR:scope-change`, evaluate goal alignment before quarantining. If the new requirement is critical to the goal, escalate to the human with "this may need to land THIS sprint, not the next."
4. **Escalation (§8).** When `qa_bounces ≥ 3`, `arch_bounces ≥ 3`, or 3 circuit-breaker hits flip a story to `Escalated`, frame the human-decision question through the goal lens: "Drop this story → goal still met? Re-approach → goal still met by sprint end?"
5. **Walkthrough + Reporter brief (§D, §E.2).** Walkthrough invitation leads with the goal, not the feature checklist. Reporter brief MUST include a goal-achievement verdict — `met / partial / missed` — as a first-class signal in the close-gate Brief, derived from `sprint-context.md`'s `## Goal Acceptance Check`, not judged (§E.2).

**Compaction-proof anchor (CR-110).** The Orchestrator re-reads `sprint-context.md`'s `## Sprint
Goal` and `## Goal Acceptance Check` sections at every one of the five touchpoints above — not
only at kickoff — because the Orchestrator is the one participant whose own anchor is conversation
context, which compacts across a long sprint. The file, not memory, is the source of truth.

**What goal-first is NOT:**
- Not authority to skip stories the orchestrator deems "off-goal" — splits and merges are decomposition-time decisions, never mid-sprint.
- Not authority to rewrite the goal mid-flight — that requires a CR or a sprint reset.
- Not a license to relax acceptance criteria — story Gherkin still passes verbatim.

It is pure framing: surface deviations from the goal as first-class events, not afterthoughts.

---

## 1. Agent Roster + Dispatch Contract

| Subagent | Model | Spawn point | Output artifact |
|---|---|---|---|
| `architect` | opus | (a) Sprint Design Review pre-confirm, (b) the `story-plan` stage of a `runtime` item, (c) the TPV and post-flight stages when they run | `sprint-runs/<id>/plans/<ID>.md` (story plan); markdown block §2 (design review) |
| `developer` | sonnet | One per story, inside its worktree | One commit `feat(<epic>): STORY-NNN-NN <desc>` + `STORY-NNN-NN-dev.md` report |
| `qa` | sonnet | After Developer reports `STATUS=done` | `STORY-NNN-NN-qa.md` report (no code edits) |
| `devops` | sonnet | Only on `merge_story.mjs` exit 4 (conflict) or 5 (post-merge test failure) | Resolution commit + `STORY-NNN-NN-devops.md` report |
| `reporter` | sonnet | Once at sprint close, after all stories merged + walkthrough done | `sprint-runs/<id>/SPRINT-<#>_REPORT.md` |

**Registration constraint:** The Claude Code agent registry caches at session start. If an agent `.md` file under `.claude/agents/` was added or modified after the current session began, `Agent(subagent_type=<name>)` will return "Agent type '<name>' not found" even though the file exists. Fix: restart the Claude Code session. Verify `devops` reachable at sprint preflight (§A.1 check 6). Merges run by script, so restart the session before a DevOps dispatch rather than improvising a hand merge.

**Dispatch description format (CR-120).** Give every dispatch, including each agent a wave run spawns, the description `<stage> <WORK-ITEM-ID>[ — note]`: the stage word first (`QA-Red`, `Developer`, `QA-Verify`, `Architect`, `DevOps`, `Reporter`), then the full work-item ID, never a short form — e.g. `QA-Red STORY-064-01`, `QA-Verify BUG-133 — re-run`. A sprint-level dispatch names the sprint ID instead (`Reporter SPRINT-45`). `sprint_metrics.mjs` attributes each subagent's tokens and rework rounds by this description.

### Wall-clock budgets

Each agent dispatch has a target duration. Note the start time before each `Agent` spawn; after the call returns, compare elapsed against the budget. Ran-long stories get flagged in sprint §4 Execution Log even on success.

| Agent | Budget | Notes |
|---|---|---|
| `architect` (per story plan) | ≤ 10 min | Plan-only output; long runs usually mean the story is too large for one plan |
| `developer` (per story) | ≤ 30 min | Includes typecheck + tests in the worktree; long runs near the circuit-breaker threshold |
| `qa` (per story) | ≤ 15 min | Read + re-run gates; should not edit code |
| `devops` (per story) | ≤ 5 min | Mechanical work only — merge, teardown, state; long runs indicate git/npm issue |
| `reporter` (per sprint) | ≤ 20 min | Single file write; long runs mean ledger reconciliation issues |

Barrier scripts have their own budget: with `qa.test_scopes` set, each `merge_story.mjs` stage that runs tests (pre-merge scan, rerun, post-merge) shares one `qa.timeout_minutes` across the scopes it selects, and `run_wave_suite.mjs` runs `qa.test` once per wave under the same limit.

If a Task call has been pending for **>2× the budget** with no visible progress, surface it to the human and offer to interrupt. There is no automatic stall detection — the parent session blocks on `Agent` calls and cannot poll mid-run. The human's interrupt is the only reliable kill path until ambient watcher infra exists.

### Dispatch marker — written automatically before every spawn (fallback only)

The token-ledger hook attributes tokens by reading `.cleargate/sprint-runs/<sprint>/.dispatch-<session-id>.json`. The **primary path** is the PreToolUse:Task hook (`pre-tool-use-task.sh`), which auto-writes the marker on every `Agent` call without manual orchestrator intervention. The manual script below is a **fallback** for spawns the auto-hook cannot attribute (e.g. a generic Architect dispatch whose Task() prompt lacks a parseable work-item marker):

```bash
bash .cleargate/scripts/write_dispatch.sh <work_item_id> <agent_type>
```

- `<work_item_id>`: e.g. `STORY-020-02`, `CR-016`, `BUG-021`. For the Reporter at sprint close use the sprint ID (e.g. `SPRINT-19`).
- `<agent_type>`: exact string — `developer | architect | qa | reporter | devops | cleargate-wiki-contradict`.

The script is idempotent: if a same-session auto-marker (written by `pre-tool-use-task.sh`) already exists for the current session, it exits 0 without writing a duplicate. Omitting the manual call when the auto-hook fires is correct; calling it when unsure is safe (the guard prevents duplication). The hook deletes the marker after consumption — write fresh per dispatch if needed.

---

## 2. Execution Model — one path, no modes

There is one and only one way a sprint executes, and it has no name and no toggle. Every rule in `cleargate-enforcement.md` is **always enforced** (`CLEARGATE_ADVISORY=1` is the sole break-glass, and it only softens gate *strength*, never the execution path). Every sprint runs its Architect-produced `waves.json` through the Workflow tool (`/workflows`) via the `launch_wave` contract (§C.0). There is no alternate loop and no topology toggle. If `/workflows` is unavailable, the Orchestrator halts and says so — it does not run stories outside a wave segment.

**Serial-dispatch hosts.** A host whose adapter declares `dispatchMode: serial` has no Workflow primitive; ClearGate installs it a host-specific rendering of this playbook that runs the serial dispatch contract in `dispatch-serial.md` (this directory) instead of `/workflows`. Claude Code declares `dispatchMode: wave-parallel`, so on Claude Code the halt above stands.

### 2.1 Spikes run before the loop, not inside it

A spike is bounded discovery, not a sprint story, and none of this skill's machinery applies to it:

- A spike runs **before sprint kickoff** — it resolves an unknown that would otherwise block Architect planning; it is never scheduled into a milestone's wave.
- A spike takes **no `state.json` slot** — it is absent from the sprint's story registry entirely, not merely excluded from a wave.
- The sprint loop gives a spike **no worktree** — `C.2 Create worktree` is a per-story mechanic and never runs for one.
- Prototype code from a spike lives on a throwaway `spike/SPIKE-NNN` branch that is **discarded and never merged** — nothing it produces lands in `sprint/S-<id>` or `main`.

---

## 3. Phase A — Sprint Kickoff (Ready → Active)

Run this sequence exactly once, when the human says "start sprint NN" or equivalent. Halt on any failure; do not improvise around a failed gate.

### A.1 Sprint Execution Gate (Gate 3) — preflight

```bash
cleargate sprint preflight <sprint-id>
```

`cleargate sprint preflight` and `cleargate sprint init` (A.3) may each run the configured test suite for up to `qa.timeout_minutes` minutes (default 20; check 7; `sprint init` runs it again only when the preflight probe cannot be reused), so run them in the background and wait for them to exit, not as a foreground Bash call, which the host can stop before the suite finishes and which then gives no verdict.

Seven checks, all must pass:

1. Previous sprint `sprint_status: "Completed"` in `state.json`.
2. No leftover worktrees — `git worktree list` must not contain `.worktrees/STORY-*`.
3. Sprint branch ref free — `git show-ref refs/heads/sprint/S-NN` returns nothing.
4. `main` clean — `git status --porcelain` shows no change a person or an agent made. ClearGate's own writes are ignored and counted in the pass message: task sentinels, the paths the installed `merge_story.mjs` `classifyDirtyPath` calls derived (the sprint-run ledgers and `state.json`, `.cleargate/wiki/**`, `.cleargate/hook-log/**`), and an item file Step 0 re-stamped in this run, which preflight names: commit it with the kickoff commit.
5. Per-item readiness gates pass — every item §1 Consolidated Deliverables selects (the id leading a table row's first cell or its ID column, or a top-level bullet; an id elsewhere in §1 is context) has fresh `cached_gate_result.pass: true` (or terminal status). A failing item hard-blocks. Failure punch-list names each item + its failing criteria. Every story, CR and bug among them must also declare a valid `proof_tier`, whatever its age; a missing one is listed as `<ID>: proof-declared`. Every non-terminal item must also be approved as `sprint init` checks it (`approved: true`, and for a story approved through an epic, that epic still `approved: true`); one that is not is listed as `<ID>: not approved` or `<ID> (approved via <EPIC>, which is not approved: true)`. A §1 that names ids but selects none fails check 5 with the `UNSELECTED` line `sprint init` prints.
5a. **Lessons** (code-enforced, only when `.cleargate/lessons.md` exists; runs after checks 1–5) — no lesson is undecided: an `open` or `reopened` lesson, an `applied` one with no change line, a `rejected` one with no reason line, or a pending reopen proposal stops preflight. The owner decides each lesson.
6. **Verify `devops` subagent reachable** — attempt `Agent(subagent_type=devops, prompt: "echo preflight-check")` immediately after session start. If it returns "Agent type 'devops' not found", halt and ask the human to restart the Claude Code session; do NOT proceed under assumption the escape hatch will cover every merge. This check is manual (not enforced by `cleargate sprint preflight`); document result in sprint §4 Execution Log.
7. **Test gate** (code-enforced; runs only after checks 1–5 and 5a pass, so a slow test never runs to report a dirty `main`). Preflight runs the configured test command once (`qa.baseline_command`, else `qa.test`, from `.cleargate/scripts/gate-checks.json`; at most `qa.timeout_minutes` minutes from the same file, default 20; a value that is not a number greater than 0 fails the check by name) through `record_baseline.mjs --probe` and caches the result in `<git-common-dir>/cleargate/test-probe.json` for that HEAD and command; the kickoff baseline (A.3) reuses it, so the suite runs once per kickoff. It passes when tests ran (exit 0, or failing tests named: they become the sprint baseline). When the command stops before running any test (no failing test named, a timeout, or not found), it fails unless `qa.test_waiver` in `gate-checks.json` holds a reason; then preflight prints `test gate: WAIVED — …` and passes. `CLEARGATE_NO_BASELINE=1` skips the probe and is not a waiver.

On failure, surface the punch list verbatim and halt. Per-item resolution:

- Prev sprint not closed → run sprint close on prev first.
- Leftover worktree → `git worktree remove` if abandoned, otherwise merge.
- Branch ref exists → investigate; force-deletion only with explicit human approval.
- Dirty main → human commits/stashes/discards. **Never `git reset --hard` or stash without explicit human approval.**
- Per-item gate fail → run `cleargate gate check <file> -v` for the named item; fix the failing criterion (e.g., populate `context_source`, resolve TBDs); re-run preflight. `<ID>: not approved` → the owner approves each item at its Gate 1 (or, under `via_epic`, through `cleargate story approve --via-epic`); do not infer approval from a request to start. `UNSELECTED` → list each deliverable as a table row's first cell or in its ID column, or at the start of a top-level bullet.
- Lessons undecided → the owner decides each lesson: bring every undecided lesson to the owner with a recommendation (apply, with the change it would make; or reject, with the reason) and wait for the answer; never apply or reject one on your own. Record the answer in `.cleargate/lessons.md`, ending the change or reason line with `(owner, <date>: "<answer>")`, list it in the plan's Lessons section, commit, and re-run preflight. A `reopen proposed` lesson: the owner confirms with `node .cleargate/scripts/lessons.mjs reopen <id>` or dismisses with `node .cleargate/scripts/lessons.mjs dismiss <id> --reason "<text>"`.
- Test gate stopped → make the configured test run on this machine, or record why it cannot: the human adds `"test_waiver": "<reason>"` under `"qa"` in `.cleargate/scripts/gate-checks.json`, commits it on `main`, and re-runs preflight. Never change `qa.test` to get past the gate.
- Devops unreachable → restart Claude Code session; re-run all 7 preflight checks.

### A.2 Cut sprint branch

```bash
git checkout -b sprint/S-NN main
```

Sprint branch is **never committed to directly**. All work lands via story-branch merges.

### A.3 Initialize sprint state

```bash
cleargate sprint init SPRINT-NN --stories <the §1 work-item ids, comma-separated>
```

`cleargate sprint init` runs the decomposition gate, then `init_sprint.mjs` (which exits 2 without `--stories`), then the kickoff baseline. It writes `.cleargate/sprint-runs/SPRINT-NN/state.json`, flips `.cleargate/sprint-runs/.active` to `SPRINT-NN` (atomic tmp+rename), and stamps each item's lane. Without `state.json` the lane router, dispatch hook, and close pipeline all fail.

**Lane ingest (CR-078, STORY-066-16):** when `<sprintDir>/plans/waves.json` exists, `init_sprint.mjs` takes its `lane_assignments`, judged against its `lane_signals` floor. When it does not exist, the normal case here because A.4 writes it, init computes each item's lane with `assign_lane.mjs` from the item file in `.cleargate/delivery/{pending-sync,archive}` and stamps `lane_assigned_by: 'assign-lane-script'`. A Sprint Plan §2.4 Lane Audit row (`| Story-ID | fast | rationale |`) may raise that lane, never lower it: a lower row prints `WARN: <ID> lane lowered to <lane> refused; computed <floor>` and the computed lane stays. An item with no item file takes its §2.4 lane, else `standard`. Init prints one `Lanes:` line with each item's lane and how it was assigned. The runner uses the lane in `state.json`; a `waves.json` written later does not change it (see the end of A.4).

**`.active` sentinel (CR-078):** `init_sprint.mjs` atomically writes the sprint ID to `.active` as its final step. This is the single place the sentinel is SET at kickoff. `close_sprint.mjs` Step 5 clears it; `cleargate sprint close` runs it. If a prior `.active` value differs from the sprint being initialised, init emits `WARN: .active was SPRINT-NN, overwriting with SPRINT-MM — prior sprint may not have been closed` to stderr but does not block.

`init_sprint.mjs` also writes `<sprintDir>/sprint-context.md` from `.cleargate/templates/sprint_context.md`, populated with `sprint_id` + goal (extracted from sprint plan §0 `- **Sprint Goal:** …` bullet, or placeholder if absent) + active CR list. Every Dev/QA/Architect/DevOps dispatch reads this file as preflight (see §B + §C contracts + agent prompts `## Preflight`).

**Owner instructions that bind the agents go into `sprint-context.md`.** An owner's instruction that binds the agents (an environment rule, a command not to run, a file not to touch) is recorded in `sprint-context.md` `## Mid-Sprint Amendments` as `<ISO-ts> · owner · <instruction>` before the next dispatch, because wave agents read that file, not this conversation or the Execution Log.

**Dashboard (CR-101) — nothing for you to do.** `sprint init` also starts the background sprint dashboard, which opens itself in the human's browser once it is listening and then tracks the sprint live: the page re-polls every ~2s, and the SubagentStop token-ledger hook re-renders the durable `dashboard.html` after every agent completes. Do **not** run `cleargate sprint dashboard --serve` from an orchestrator dispatch — it blocks the process until Ctrl-C. If a human asks to see progress, point them at the URL `sprint init` printed, or run `cleargate sprint dashboard --open` (non-blocking, exits 0). `cleargate sprint close` tears the daemon down; `--stop` is the manual off switch. Suppress it entirely with `CLEARGATE_NO_DASHBOARD=1` in headless/CI runs.

### A.4 Architect Sprint Design Review

Mandatory before any story executes. **The SDR is what produces `waves.json`** — the wave plan §C.0 executes. Without it there is no wave composition and no parallelism.

Which path you take depends on story count. **You (the Orchestrator) own the dispatch in both cases** — the Architect has no `Task` tool and cannot fan out to sub-agents on its own.

**N ≤ 2 stories — single dispatch (tiny-sprint floor).** Spawn the Architect with all candidate stories' §3 Implementation Guides + ADRs + flashcards + sprint plan path:

```
Task instruction: "SPRINT DESIGN REVIEW — write Sprint Plan §2 Execution Strategy.
You have WRITE ACCESS to Sprint Plan §2 ONLY. Produce §§2.1–2.4 (Phase Plan,
Merge Ordering, Shared-Surface Warnings, ADR-Conflict Flags) plus §2.4 Lane Audit."
```

With ≤ 2 stories a wave plan is degenerate; run them in the order §2.2 Merge Ordering gives.

**N > 2 stories — reader/synth fan-out (EPIC-033 / STORY-033-03).** Two dispatch rounds:

1. **Fan out `architect-reader`, one instance per story, in a single parallel batch.** Each reads exactly one story file and returns a structured digest (its `file_surface` comes from `.cleargate/scripts/collision_surface.sh <story-file>`); give each reader the sprint's other item files as its sibling list (`--siblings <file>...`). Readers do not schedule and do not emit `waves.json`.

   ```
   Task instruction (one per story): "SDR READER — read <story-file> and return the
   digest shape pinned in .claude/agents/architect-reader.md. Report file_surface
   faithfully, including an empty list. Do NOT invent paths, schedule, or plan waves."
   ```

2. **Then dispatch `architect-synth` once**, passing all N digests verbatim. It evaluates the real-collision predicate and emits the §2.1–2.5 SDR block, the Wave Assignment table, and the `waves.json` artifact to `<sprintDir>/plans/waves.json`.

   ```
   Task instruction: "SDR SYNTH — consume the N reader digests below, evaluate the
   real-collision predicate, and emit §§2.1–2.5 plus the Wave
   Assignment table and waves.json. Fail-safe-serialize any story with an empty
   (file_surface ∪ file_creates) — empty is unproven, never proven-disjoint (BUG-033)."
   <digests>
   ```

   Do not skip the reader round and hand story files straight to `architect-synth` — it consumes digests, never raw story files.

**Contract-first output (CR-124).** Readers report `exports_provided` and `exports_consumed` in each digest. From them the synth forms contracts and writes a `schema_version: 2` `waves.json`: `contracts[]` (each contract's branch, base, owner story and frozen exports), `stories` (each story's `base` and `upstream`), the derived `waves`, and `lane_assignments`. Only real collisions order the build; `parallel_eligible` and DB writes are integration-order hints. §C.0.2 runs such a plan.

In both paths: insert the returned markdown block into the sprint plan file, then **halt and ask the human to confirm the sprint plan** before any story executes.

**`GOAL_RELATION` — a separate line per milestone, decoupled from the sprint verdict (CR-110, §Q5-B).** The Sprint Design Review §2.1 carries one line for each milestone: `GOAL_RELATION: advances | off critical path`. It answers "does this milestone relate to the Sprint Goal at all?" — a different axis from the sprint verdict (`met`/`partial`/`missed`, §0.5/§E.2) — and it never changes that verdict: a milestone can be `off critical path` while the sprint's goal verdict stays `met`. Folding the relation into the verdict enum would force the Reporter to mark the whole sprint `partial` whenever one milestone is unrelated to the goal.

> **Verify before leaving A.4 (N > 2).** `test -f <sprintDir>/plans/waves.json` must succeed. If it does not, §C.0 has no wave plan to run: the lanes A.3 stamped stand, but there is no wave composition, i.e. serial execution with none of the parallelism the sprint was planned for. Re-dispatch `architect-synth` rather than proceeding.

**Record a raised lane with `update_state.mjs`, never a re-init.** The runner takes each item's lane from `state.json` before `waves.json`, and A.3 already wrote it. If §2.4 raises a lane above its `lane_signals` floor, record it with `CLEARGATE_STATE_FILE=<sprintDir>/state.json node .cleargate/scripts/update_state.mjs <ID> --lane <lane>` (stamped `lane_assigned_by: human-override`). Never re-run init with `--force`: it rewrites `state.json` and `events.jsonl` from scratch. A §2.4 lane below the floor needs no command; the item keeps its computed lane.

### A.5 Flip sprint status

After human confirms, update sprint frontmatter `status: Active` (via `cleargate stamp` after the edit).

> 🎯 **Goal check.** Before the first Architect dispatch, surface the sprint goal verbatim from the plan's `sprint_goal:` frontmatter (or §1 if unstructured) in chat: *"Sprint goal: <verbatim>. Success = this is met by close. Stories are the means; this is the end."* All subsequent halts and decisions reference back to this line.

**Derive + record the Goal Acceptance Check (CR-110), at this same halt.** Ask: what concrete
command, artifact, or observable state is true when the sprint goal above is met? Propose it to the
human alongside the sprint plan confirmation — do not add a second halt. Write the answer into
`sprint-context.md`'s `## Goal Acceptance Check` section, replacing its placeholder, once the human
confirms it in the same breath as confirming the plan. Ask for the goal's proof tier with it —
`unit`, `container`, `live` or `human` — and write it on the section's `- **Tier:**` line. If no mechanical condition can be stated,
record the literal token `not-mechanically-verifiable` plus the qualitative evidence that will
stand in for it (walkthrough outcome, stakeholder confirmation) — an explicit, valid outcome, not a
gate failure. A goal for which no check can be stated at all is usually a goal too vague to execute
against; surface that to the human rather than forcing a synthetic metric.

**A failing baseline test is information, not a blocker.** When the sprint's `baseline.json` records a failing configured test (non-zero `exit_code`), report it at Gate 2 (this halt) as information: merges excuse a failure that matches it (`merge_story.mjs` records `post_merge_test: excused`). Preflight (A.1 check 7) already required the configured test to run or a named waiver (`qa.test_waiver` in `gate-checks.json`). When preflight printed `test gate: WAIVED — …`, quote that line at Gate 2: a merge whose test stops the same way is excused only under that waiver, and its tail says `NOT TESTED … excused under waiver "<reason>"`. Do not list it as a blocker, and never propose changing the configured test command (`gate-checks.json` `qa.test`) to make it pass.

---

## 4. Phase B — removed
Removed by EPIC-066. A runtime item's plan is its own story-plan stage (§C); every other item builds from the Sprint Design Review block and the contracts.

## 5. Phase C — Per-Story Execution Loop

`segment_stages.mjs` (`stagesFor`) is the single source of which stages a lane runs; a reader who finds a difference between this table and the script trusts the script. A clean path is 1 dispatch on `fast`, 3 on `standard` and 5 on `runtime`.

| Path | Lane | Stages (from `stagesFor`) |
|---|---|---|
| Fast | `fast` | `developer`, `prove`, `merge` |
| Standard | `standard` | `qa-red`, `architect-tpv` (scan-flagged), `developer`, `qa-verify`, `architect-review` (scan-flagged), `prove`, `merge` |
| Runtime | `runtime` | `story-plan`, `qa-red`, `architect-tpv` (scan-flagged), `developer`, `qa-verify`, `architect-review`, `prove`, `merge` |

Run each item through the stages of its lane, in the wave order `waves.json` declares, then the Flashcard Gate.

Every architect, developer or qa dispatch, also from §A.4, §C.8 and §D.5.2, names its role-file section with this sentence: `Follow "## Shared policy" and "## Stage: <stage>" in your role file; sections for other stages do not apply. If your role file has no such section, follow all of it.` To review what a stage is told, run `node .cleargate/scripts/segment_stages.mjs brief --stage <stage> --host <claude|codex>`; do not paste its output into a dispatch, the agent already loads its role file.

> **Naming note.** State-machine values (`Bouncing`, `Ready to Bounce`), `state.json` counter fields (`qa_bounces`, `arch_bounces`), and script names (`validate_bounce_readiness.mjs`) retain the legacy "bounce" term because they are code-bound. The narrative in this skill uses "execution loop", "story cycle", and "rework" to describe the same mechanics.

### C.0 Execution — run each wave via `/workflows`

Execution has no modes and no alternate path. The Architect's Sprint Design Review always produces `waves.json`; the Orchestrator runs **every** wave through the Workflow tool (`/workflows`) via the shipped runner `wave_runner.js` (§C.0.1) — worktree-isolated per-story segments, serial-barrier merge. This is the only dispatch path: there is no alternate loop and no topology toggle. If `/workflows` is unavailable, halt and surface the reason — never run stories outside a wave segment. A `schema_version: 2` plan — contracts plus per-story `base` and `upstream` — builds and integrates by the contract-first protocol in §C.0.2.

A single-story wave is one segment (inherently sequential). The per-story steps §C.1–§C.9 below describe **what a wave segment does** — they are the body of a segment, not a separate loop.

**Serial-dispatch hosts.** On a host installed with `dispatchMode: serial`, `dispatch-serial.md` replaces the §C.0.1 wave launch: one story at a time, the same worktree command, the same verdict envelope, the flashcard gate between every pair of stories, and a synchronous halt. On Claude Code, §C.0.1 is the only launch path.

#### C.0.1 Wave launch — the `launch_wave` contract

The Orchestrator runs each wave from the Architect's `waves.json` with the shipped runner `wave_runner.js`: one worktree-isolated per-story **segment** per ready item, each running the stages `stagesFor` gives its lane and **returning a schema-typed verdict** — it never blocks. A §22 true-blocker becomes a `BLOCKED` verdict carrying `blocker.type` (one of the five §22 kinds), **never an `AskUserQuestion`** (workflows cannot halt for a human mid-run). Then the Orchestrator consolidates at a serial **barrier**:

1. **Build the args and the worktrees.** Run `wave_runner_args.mjs --sprint <SPRINT-ID> --wave <wave-id>`; it prints the runner's args JSON. Create each `worktreeCommands` entry **serially** (ClearGate-managed worktrees — NOT the Workflow tool's `isolation:'worktree'`, which checks out tracked-files-only off the wrong base; spike decision 2). Serial pre-creation avoids concurrent `git worktree add` racing the repo index.
2. **Open the flashcard gate window.** Run `touch .cleargate/sprint-runs/<SPRINT-ID>/.wave-open` immediately before the launch; `pending-task-sentinel.sh` treats the marker like `SKIP_FLASHCARD_GATE=1`, so every segment's dispatch passes (an environment variable set by the Orchestrator never reaches the hook's process; reading is unaffected). A Workflow script cannot create it, and `launch_wave.mjs`'s code-enforced restore (BUG-034) applies only to `launchWave()` callers, not to this runner path.
3. **Launch.** Run `wave_runner.js` through the Workflow tool, unedited, with that JSON as its args.
4. **Close the window.** Run `rm -f .cleargate/sprint-runs/<SPRINT-ID>/.wave-open` as the first barrier step, before any merge or non-wave dispatch.
5. **Barrier — validate.** Save the runner's return and run `wave_runner_args.mjs --sprint <SPRINT-ID> --wave <wave-id> --validate <file>`. It accepts the Workflow return as saved (`{result:{verdicts,waiting}}`), `{verdicts}` or a bare verdict array, and exits 1 naming the offending `storyId` on a malformed one; the named segment is marked ESCALATED and gets **no ledger row**; sibling GREEN verdicts consolidate normally. The runner already ran every stage the seal called for: a GREEN verdict's `stages_run` is final; never dispatch a stage the runner skipped. The same run writes the recovery record of each item that stopped and resolves it on GREEN (§C.8); after an exit 1 nothing was recorded, so fix or drop the named entry and run it again. After an exit 2, fix the cause it names and run the same command again: a later stop may not be recorded yet.
6. **Barrier — replay rework.** For each `defects_in` entry of a verdict run `update_state.mjs <ID> --qa-bounce --defect-in <value>`, and run `--arch-bounce` once per `counters.arch_bounces` — the runner cannot run shell, so the Orchestrator records its rework counters here.
7. **Barrier — flashcards (between-wave gate, §C.9).** Process every segment's `flashcards_flagged[]` and write the `.processed-<hash>` markers **before launching the next wave**.
8. **Barrier — prove, then serial merge (§C.6.5, §C.7).** For each GREEN item in turn, in merge order: run `node .cleargate/scripts/record_evidence.mjs <ID> --worktree .worktrees/<ID>`, then `merge_story.mjs` only if it exited 0 or exited 2 with `no proof tier` (an untiered item, §C.6.5) — **one worktree at a time, never two concurrently**. On exit 1: record `update_state.mjs <ID> --qa-bounce --defect-in code` and re-run the item before advancing, with a fresh `--item <ID> --from developer --issue "<last lines of the evidence tail>"` launch (step 9). On any other exit 2: halt for the owner (§C.6.5).
   **Wave suite (when `qa.test_scopes` is set).** After the wave's last merge, run `run_wave_suite.mjs` once and act on its exit as §C.7 says.
9. **Barrier — advance.** If every verdict is GREEN and the args listed no `stopped` item, advance to the next wave. If any verdict is `ESCALATED`/`BLOCKED`, **halt the wave loop for the human** (fully autonomous up to this point per §6 Q3 / protocol §22); a `waiting` item goes to the next launch. Read why each one stopped with `wave_runner_args.mjs --sprint <SPRINT-ID> --recovery <ID>` (§C.8) and retry with the `resume` command it prints. On the human's "re-approach", re-run only that item with a fresh launch: build its args with `wave_runner_args.mjs --sprint <SPRINT-ID> --wave <wave-id> --item <ID> [--from <stage>] [--issue <text>]` (step 1; `worktreeCommands` omits an existing `.worktrees/<ID>`), then run steps 2–9. `--from` names the agent stage to start at (after the red stage it reuses the sealed `qa-red(<ID>)` commit) and `--issue` is the rework input. Never resume the earlier run: a Workflow resume replays completed agent calls with unchanged prompts, so a BLOCKED segment returns the same verdict.

**Idempotent segments.** Segments are **idempotent** as a belt-and-suspenders safety net: a `resumeFromRunId` re-run of a GREEN segment, or a re-launch after a partial failure, must produce no duplicate side effects (no double-commit, no double-merge, no duplicate ledger row). The RUN_ID-keyed ledger no-op (STORY-033-02) and the serial barrier merge together enforce this; segment idempotency is the redundant guard if either upstream protection regresses.

#### C.0.2 Contract-first build and integration (CR-124)

A `schema_version: 2` `waves.json` is a contract-first build-then-integrate DAG: upstream dependencies block integration, not building.

1. **Plan fields.** `contracts[]` lists each contract (`id`, `branch` = `contract/S-<NN>-<slug>`, `base`, `owner_story`, `frozen_exports`). `stories` gives each story's `base` (the sprint branch or a contract branch) and `upstream` (the stories that must merge before it integrates). `waves` is the derived layered view of the integration order; `lane_assignments` is unchanged.
2. **Contract step.** Before any consumer builds, create each `contracts[]` branch from its `base` (a contract can stack on another contract's branch). Its content is a type-exact skeleton — the frozen exports with their exact types, and bodies that throw or return a stub — written by a Developer dispatch, or it is the owner story's own Developer commit. The exports are frozen: the owner replaces the bodies later but never renames or retypes a frozen export. If a later owner commit changes a frozen export, record the new SHA in the sprint plan's §4 Execution Log; every consumer picks it up at integration.
3. **Parallel build.** Every story whose base exists builds at once, in its own worktree cut from its `base` (an item whose upstream has all merged is cut from the sprint branch, not its contract) — `storyBases(plan)` maps each story to its base and `launchWave({…, bases})` cuts each worktree from it — through QA-Red → TPV → Developer, within the plan's build lanes. A built story that waits on its upstream holds no lane.
4. **Integration by DAG.** A story integrates only when `integrationReady(plan, storyId, mergedIds)` is true: every story in its `upstream` has merged. In the story's worktree, merge `sprint/S-NN` into `story/<ID>`. On a conflict the owner's file wins and the story re-applies its own insertions. Regenerate generated artifacts, re-run the story's full verification, then run QA-Verify and the Architect post-flight on the integrated tree.
5. **Serial merges.** `merge_story.mjs` merges the integrated stories in turn, one merge at a time (§C.7). If `sprint/S-NN` moved after a story integrated, re-sync the story (integrate it again) before its merge.
6. **Red-test re-scope.** A red test that another story's legitimate additions over-constrain, or whose casts become redundant once a real type lands, is re-scoped by QA-Red, never by the Developer.

`wave_runner.js` runs one wave (integration layer) per launch: an item starts once its upstream has merged and is cut from the sprint branch; building ahead on a contract branch is run by hand, and nothing schedules above the runner (EPIC-055 is paused).

### C.1 Pre-execution check

```bash
node .cleargate/scripts/validate_state.mjs
node .cleargate/scripts/validate_bounce_readiness.mjs STORY-NNN-NN
```

`state.json` `sprintId` must equal the active sprint. If not, re-run `init_sprint.mjs` — **do not create a worktree with a stale state.json**.

`validate_bounce_readiness.mjs` checks: `state.json` is valid, the item is in it and "Ready to Bounce", the working tree is clean (ClearGate's runtime files under `.cleargate/sprint-runs/`, `.cleargate/wiki/` and `.cleargate/hook-log/` do not count), and an open recovery record (§C.8) still matches git; the summary of an open stop is printed. Fail → halt.

`validate_bounce_readiness.mjs` and `update_state.mjs` find the active sprint's `state.json` themselves (`.cleargate/sprint-runs/<.active>/state.json` in the main checkout, also when run from a `.worktrees/<ID>` copy); `CLEARGATE_STATE_FILE=<path>` overrides it and is never required.

### C.2 Create worktree

```bash
git worktree add .worktrees/STORY-NNN-NN -b story/STORY-NNN-NN sprint/S-NN
```

Story branch is cut from the **sprint branch**, never from main. Verify:

```bash
git worktree list
```

**Do not run `git worktree add` inside `mcp/`.** It is a nested git repo. If the story touches `mcp/`, the Developer might expect to edit it at `.worktrees/STORY-NNN-NN/mcp/...` — but that path does NOT exist in a worktree: `mcp/` has zero tracked files in the outer repo, so edit it in the main checkout instead. (`cleargate-enforcement.md` §1.3.)

After creating the worktree, provision configured gitignored config into it:

```bash
bash .cleargate/scripts/provision_worktree_config.sh .worktrees/STORY-NNN-NN
```

This symlinks (or copies, per `config.yml worktree.provision_mode`) the roots in
`config.yml worktree.provision_config` (default `[.env]`) so the target's build/tests
load their config in-worktree without a manual step. The provisioned roots are exempt
from the `stray_env_files` pre-gate scan — the same configured list serves as both the
provisioning spec and the scan-exemption list (single source of truth, CR-079).

**Story plan — stage `story-plan` (runtime lane only).** Before QA-Red, spawn the Architect in `Mode: STORY-PLAN` for the item (Item file: the holdout-free view `.cleargate/sprint-runs/<sprint-id>/.item-view-<ID>.md` when the item has one, else the item file); it writes `.cleargate/sprint-runs/<sprint-id>/plans/<ID>.md` (at most 150 lines, ending in Task Breakdown rows). Fast and standard items have no story plan.

### C.3 Spawn QA-Red — stage `qa-red` (standard and runtime lanes)

```bash
# Fallback only — auto-marker written by PreToolUse:Task hook in most sessions.
bash .cleargate/scripts/write_dispatch.sh STORY-NNN-NN qa
```

**Script invocation rule (CR-046):** Any bash/node script invoked within the QA-Red dispatch MUST go through the wrapper: `bash .cleargate/scripts/run_script.sh <cmd> [args...]`. Direct invocation without the wrapper is forbidden.

Then spawn with `subagent_type=qa`. Dispatch prompt MUST inject:

- Cross-cutting rules: Read `.cleargate/sprint-runs/<sprint-id>/sprint-context.md` BEFORE any other action.
- Test-layer naming (CR-111): integration-layer tests are `*.integration.node.test.ts`; QA-Red's failing-first variant for that layer is `*.red.integration.node.test.ts` (see the File-naming clause below), not the general `*.red.node.test.ts` form. A legacy hyphenated form (`<name>-integration.node.test.ts`, e.g. `cr-026-integration.node.test.ts`) predates this convention.
- Red confirmation (BUG-109): run it as `RUN_SCRIPT_EXPECT_FAIL=1 AGENT_TYPE=qa WORK_ITEM_ID=<ID> bash .cleargate/scripts/run_script.sh <test command>` — an expected failure writes no script incident; a run that passes under the marker is recorded as an `unexpected-pass` incident; the exit code always passes through.

> `Mode: RED — write failing tests against the acceptance Gherkin — Story §2.1, CR §4, Bug §5 — or, for an item written before CR-123, its numbered verification steps, no implementation Read access. Tests must fail with "not yet implemented" errors against the clean baseline. File-naming: *.red.node.test.ts (immutable post-Red) for non-integration reds; integration-layer reds use *.red.integration.node.test.ts instead. Forbidden: editing implementation files.`

QA-Red's last step is `seal_red.mjs`, which commits the red tests with subject `qa-red(STORY-NNN-NN): write failing tests` and runs the wiring scan: `bash .cleargate/scripts/run_script.sh node .cleargate/scripts/seal_red.mjs STORY-NNN-NN --worktree <wt> --sprint-branch <branch> -- <red-test-file>...`. It prints a JSON result. The Orchestrator no longer commits the red tests. A whitespace-only formatter fix to the item's own sealed test, after the Developer has committed, is committed with `seal_red.mjs <ID> --worktree <wt> --sprint-branch <branch> --format-only -- <file>` as `qa-red(<ID>): format-only`; a one-token change is refused.

QA-Red returns:

```
QA-RED: WRITTEN | BLOCKED
RED_TESTS: <list of *.red.node.test.ts files written>
BASELINE_FAIL: <count of failing scenarios>
SEALED_SHA: <sha from seal_red.mjs>
SCAN_EXIT: <scan_exit from seal_red.mjs>
FLAGS: <flags from seal_red.mjs>
flashcards_flagged: [ ... ]
```

On `QA-RED: BLOCKED`: surface Spec-Gap to human; do not proceed to §C.4 until resolved.

**A flagged seal is not BLOCKED.** QA-Red returns `WRITTEN` with its FLAGS, and §C.3.5 runs. A `BLOCKED` return that carries a `SEALED_SHA` and only `qa_red_lint` in FLAGS is handled the same way; `BLOCKED` is for an acceptance scenario that cannot be expressed as a test, or a seal that could not run.

On `QA-RED: WRITTEN`: the red tests are already sealed by `seal_red.mjs`; proceed to §C.3.5 TPV Gate.

**Fast lane skip:** if `state.json.stories[<id>].lane === "fast"`, skip this entire step AND §C.3.5 and proceed directly to §C.4 Spawn Developer.

### C.3.5 TPV Gate — stage `architect-tpv`

**Skip if:** `state.json.stories[<id>].lane === 'fast'`.

The scan is the one `seal_red.mjs` already ran at the end of QA-Red: its `{ flags, scan_exit }`, not a second Orchestrator scan. It includes the wiring checks and the semantic fixture lint (CR-081, `qa_red_lint.mjs`, gated by `arch.qa_red_lint` in `gate-checks.json`). If the lint flags a semantic fixture error (R-enum: invalid enum literal; R-query: duplicate-text `queryByText`/`getByText`), route back to QA-Red via `arch_bounces` (identical to a TPV wiring gap — `node .cleargate/scripts/update_state.mjs STORY-NNN-NN --arch-bounce`, then re-dispatch §C.3 QA-Red with the lint flag description). A scan is flagged when `scan_exit` is not 0 (2 included), `flags` is non-empty, or the seal returned no result.

**An expected red is not a flag.** When the seal JSON carries `expected_red`, its `scan_exit` is 0: the report's raw `[FAIL] typecheck` and the scan's `"exit":1` line in `pre-gate.jsonl` are red tests naming symbols the item has not written yet, and the report's `[INFO] expected_red:` line and the seal's `"mode":"seal"` line in `pre-gate.jsonl` say so. No Architect pass runs for it, and the Safeguard below does not cover it.

**Conditional TPV dispatch (scan-flag gated — a clean standard-lane story proceeds to §C.4 with NO Architect TPV dispatch):**

- **If the scan returns exit 0 with no flags (`scan_exit` 0, empty `flags`):** skip the live Architect `Mode: TPV` dispatch and proceed directly to §C.4 Spawn Developer. No Architect agent is spawned for TPV on the clean path.
- **If the scan returns a flag (exit 1) or scan-could-not-run (exit 2):** spawn the Architect in `Mode: TPV` to perform wiring-only validation before Dev dispatch. TPV does NOT evaluate test logic correctness — it verifies wiring so Dev does not waste a full dispatch on a mis-wired test harness.

> **Safeguard (non-removable):** ANY pre-gate flag — demotion, `arch_bounce` signal, surface drift, new-deps, structural issue, OR exit-2 (scan-could-not-run) — MUST still dispatch the live Architect. Treat exit 2 as a flag (fail toward dispatching, never toward skipping). This optimization removes the Architect ONLY on a proven-clean scan; it never removes the Architect from a flagged path.

```bash
# Fallback only — auto-marker written by PreToolUse:Task hook in most sessions.
bash .cleargate/scripts/write_dispatch.sh STORY-NNN-NN architect
```

Dispatch prompt MUST inject:

> `Mode: TPV — Test Pattern Validation only. You receive: Item file (the holdout-free view `.cleargate/sprint-runs/<sprint-id>/.item-view-<ID>.md` when the item has one, else the item file), QA-Red commit SHA, list of *.red.node.test.ts files. Verify ONLY: (1) imports resolve to real paths, (2) constructor signatures match, (3) mocked methods exist on the mocked object, (4) after-hooks present when before-hooks write state, (5) file naming *.red.node.test.ts. Do NOT evaluate test logic. Return: TPV: APPROVED (Dev proceeds) or TPV: BLOCKED-WIRING-GAP — <one-sentence specific issue> (orchestrator routes back to QA-Red).`

Architect returns one of:

- `TPV: APPROVED` — proceed to §C.4 Spawn Developer.
- `TPV: BLOCKED-WIRING-GAP — <issue>` — orchestrator increments `arch_bounces` via:
  ```bash
  node .cleargate/scripts/update_state.mjs STORY-NNN-NN --arch-bounce
  ```
  Then routes back to §C.3 QA-Red with the gap description in the re-dispatch prompt. If `arch_bounces ≥ 3` → flip story to `Escalated`, halt.

TPV is a WIRING gate, not a correctness gate. A test that imports the right module but asserts incorrectly still gets `TPV: APPROVED` — Dev's TDD cycle handles assertion correctness.

### C.4 Spawn Developer — stage `developer`

```bash
# Fallback only — auto-marker written by PreToolUse:Task hook in most sessions.
bash .cleargate/scripts/write_dispatch.sh STORY-NNN-NN developer
```

**Script invocation rule (CR-046):** Any bash/node script invoked within the Developer dispatch MUST go through the wrapper: `bash .cleargate/scripts/run_script.sh <cmd> [args...]`. Direct invocation without the wrapper is forbidden.

Then spawn with `subagent_type=developer`. Inputs the prompt must include verbatim:

- Cross-cutting rules: Read `.cleargate/sprint-runs/<sprint-id>/sprint-context.md` BEFORE any other action.

- `STORY=NNN-NN` (Developer must echo this on its first response line).
- Item file: the holdout-free view `.cleargate/sprint-runs/<sprint-id>/.item-view-<ID>.md` when the item has one, else the item file.
- Path to the plan: `.cleargate/sprint-runs/<sprint-id>/plans/<ID>.md` when the item is `runtime`; otherwise the Sprint Design Review block of the sprint plan and the contracts it names.
- Worktree path (assigned).
- Sprint ID.

Developer returns:

```
STORY: STORY-NNN-NN
STATUS: done | blocked
COMMIT: <sha> | none
TYPECHECK: pass | fail
TESTS: X passed, Y failed
FILES_CHANGED: <list>
TASKS_DONE: T1, T3 | none
flashcards_flagged: [ ... ]
```

`TASKS_DONE` names the `## Task Breakdown` rows the Developer finished (Tn is the nth row). When the Developer had a filtered item view, the orchestrator ticks those rows in the item after QA passes (on `fast`, after the merge check). Give QA-Verify the ids from every Developer pass, not only the last.

If `STATUS=blocked` with `blocker_section: Red-Test`: re-dispatch QA-Red (§C.3) with the Developer's sentence as its rework input, record `update_state.mjs STORY-NNN-NN --qa-bounce --defect-in red-test`, then dispatch the Developer again. Any other `STATUS=blocked`: route per §C.8 (Blockers Triage).

### C.5 Spawn QA-Verify — stage `qa-verify`

```bash
# Fallback only — auto-marker written by PreToolUse:Task hook in most sessions.
bash .cleargate/scripts/write_dispatch.sh STORY-NNN-NN qa
```

**Script invocation rule (CR-046):** Any bash/node script invoked within the QA-Verify dispatch MUST go through the wrapper: `bash .cleargate/scripts/run_script.sh <cmd> [args...]`. Direct invocation without the wrapper is forbidden.

Dispatch prompt MUST inject: `Mode: VERIFY — run and probe. Run the item and its commands in the worktree and probe it against the acceptance Gherkin — Story §2.1, CR §4, Bug §5 — or, for an item written before CR-123, its numbered verification steps. Name where a defect is. Do not write or modify any implementation files.`

- Cross-cutting rules: Read `.cleargate/sprint-runs/<sprint-id>/sprint-context.md` BEFORE any other action.

QA inputs: story file path, worktree path, Developer commit SHA. QA returns:

```
QA: PASS | FAIL
ACCEPTANCE_COVERAGE: N of M scenarios
MISSING: <list>
REGRESSIONS: <list>
DEFECT_IN: none | code | red-test | spec
DEFECTS: <list>
COMMANDS_RUN: <list>
PROOF: <evidence>
flashcards_flagged: [ ... ]
```

**On `QA: FAIL`:** the `DEFECT_IN` value routes the rework, and the counter is recorded via `update_state.mjs STORY-NNN-NN --qa-bounce --defect-in <value>`: `code` → re-spawn the Developer with QA's bug report (return to §C.4); `red-test` → re-dispatch QA-Red (§C.3) to fix its test; `spec` → halt for the owner (the item goes to `Escalated` at once); `none` → the failure is outside the item (the context pack could not be built, the environment cannot run a command): re-dispatch QA-Verify once, with no Developer pass and no `--qa-bounce`, and halt for the human as BLOCKED (`technical-impossibility`) on a second consecutive `none` FAIL; never record `none` as `code`. A FAIL with no `DEFECT_IN` line is `code`. A `CHECKS:` failure is `code` and is read as `QA: FAIL` even when the report says `PASS`: a `CHK-NNN: fail` line, or an id the pack's `Diff Checks` section lists with no `CHK-NNN:` line; a `diff_checks:` error line in that section is `none`. A must-fix defect (a priority 0 to 2 correctness, error handling or safety finding with no scenario, or a repeat) is `code`; the orchestrator keeps the must-fix list in the sprint §4 Execution Log (or the register once it exists) for repeat matching, proposes each repeat match, and the owner confirms it. Valid but unfixed needs `owner-waived: <who>, <date>, <reason>` from the owner; an agent never records owner-waived alone. If the counter ≥ 3 → flip story to `Escalated`, surface to human, halt.

**On `QA: PASS`:** update state to `QA Passed`, proceed.

### C.6 Architect Pass — stage `architect-review`

The stage runs always on a `runtime` item, only on a flagged seal scan for a `standard` item (the same seal scan as §C.3.5, `{ flags, scan_exit }`), and never on a `fast` item.

- Cross-cutting rules: Read `.cleargate/sprint-runs/<sprint-id>/sprint-context.md` BEFORE any other action.

**Script invocation rule (CR-046):** Any bash/node script invoked within the Architect Pass dispatch MUST go through the wrapper: `bash .cleargate/scripts/run_script.sh <cmd> [args...]`. Direct invocation without the wrapper is forbidden.

**Conditional post-flight dispatch (scan-flag gated — a clean standard-lane story dispatches 3 agents, ≤4 dispatches with DevOps on a merge conflict or post-merge failure; ≤5 when one re-entry fires):**

- **If the scan returns exit 0 with no flags (clean scan):** skip the live Architect post-flight dispatch and proceed directly to §C.6.5 Prove. No Architect agent is spawned on the clean path. A fully-clean standard-lane story is QA-Red → Developer → QA-Verify, then the prove and merge scripts — both §C.3.5 TPV and §C.6 post-flight skipped on a fully-clean scan.
- **If the scan returns a flag (exit 1) or scan-could-not-run (exit 2):** spawn the live Architect for post-flight review. On `FAIL`: increment `arch_bounces`. ≥ 3 → escalate.

> **Safeguard (non-removable):** ANY pre-gate flag — demotion, `arch_bounce` signal, surface drift, new-deps, structural issue, OR exit-2 (scan-could-not-run) — MUST still dispatch the live Architect. Treat exit 2 as a flag (fail toward dispatching, never toward skipping). This optimization removes the Architect ONLY on a proven-clean scan; it never removes the Architect from a flagged path.

### C.6.5 Prove — stage `prove` (barrier script)

At the barrier, serially, for each GREEN item in merge order, run `node .cleargate/scripts/record_evidence.mjs <ID> --worktree <story worktree>`. It runs the item's proof for its `proof_tier` and writes `evidence/<ID>.json`.

A `live` or `human` item is not proven here. The recorder writes `pending` and exits 0, and the item merges and waits in `Sprint Review` until the walkthrough (§6).

An item that declares no `proof_tier` is not guarded: the recorder exits 2 with `record_evidence: no proof tier for <ID>` and writes nothing. Merge it as on exit 0; §C.7 sets it `Done`.

When `qa.test_scopes` is set and a `unit` proof would run `qa.test` (the item's `## Proof` names no command and `proof.unit` is blank), it runs the scopes the branch diff touches (the same selection as §C.7); the recorder prints the selection on stderr, and the QA pack names the same command. An item-specific command, a configured `proof.unit` and a `container` proof are unchanged.

QA-Verify's `PROOF:` line is the agent's own check; the evidence file `evidence/<ID>.json` this stage writes is the record the Done guard reads.

| Exit | Meaning | Orchestrator action |
|---|---|---|
| 0 | The proof passed, or `pending` was recorded. | Merge the item (§C.7). |
| 1 | The proof failed and evidence was written. | Do not merge. Record `update_state.mjs <ID> --qa-bounce --defect-in code`. Run the item again from stage `developer`, with the last lines of the evidence `tail` as rework input, through the lane's later agent stages (QA-Verify, and the post-flight review where the lane runs it) and back to this stage. Treat it as a QA-Verify `FAIL` with `DEFECT_IN: code`; the bounce cap applies (§C.5). |
| 2 | The proof could not run; nothing was written, and one stderr line reads `record_evidence: <reason>`. | Do not merge (except the untiered item above). Halt and ask the owner, naming the reason (an invalid proof tier, no command configured, a named test file is missing). |

### C.7 Story Merge — stage `merge` (barrier script)

**Script-owned.** The Orchestrator runs `merge_story.mjs <ID> --sprint <SPRINT-NN>` at the barrier, one item at a time, after its prove stage (§C.6.5) exited 0, or reported an untiered item; it never runs `git merge`, `git worktree remove` or `git branch -d` itself. The DevOps agent is dispatched only on the script's exit 4 or 5. It carries ClearGate's runtime files out of a story worktree (incident files, scan reports, ledger lines) before removing it; never move them by hand.

**Serial barrier merge.** When a wave's verdicts consolidate at the barrier, the merge is **serial**: the Orchestrator runs `merge_story.mjs` for each GREEN `story/STORY-X` into `sprint/S-NN` **one worktree at a time** — **no two worktrees merge concurrently**. The wave's segments ran in parallel in FS-isolated `.worktrees/STORY-X`, but the shared `sprint/S-NN` branch is a single-writer axis, so each call finishes before the next starts. A mixed GREEN+ESCALATED wave merges the GREEN stories immediately at the barrier, then re-runs only the ESCALATED or BLOCKED item through a fresh `--item` launch (§C.0.1 step 9); the merged GREEN stories are not re-run.

With `qa.test_scopes` set, the script runs only the suites the story's diff (`<sprint>...<story>`) touches in the pre-merge test, its rerun and the post-merge test: a path no scope matches selects every scope, and a change made only of untested paths (`qa.untested_paths`, default `.cleargate/**` and `*.md`) runs none. Every result tail names the selection (`test scopes: <names> (<why>)`), and a run with no suite says `NOT TESTED: no suite touched (<paths>)`. A suite that fails and then exits 0 on its rerun merges with one `failed once and passed on rerun (<scope>)` notice.

**Wave suite (when `qa.test_scopes` is set).** After a wave's last merge, run `node .cleargate/scripts/run_wave_suite.mjs <SPRINT-ID> <wave-id>` once (a serial host does this when `dispatch_serial.mjs next` prints `wave-complete`). It runs `qa.test` on the sprint branch HEAD and appends a row to `wave-suite.jsonl`. Exit 0 (pass, or only failures already in `baseline.json`) or a `skipped` line (scopes off): continue. Exit 1: open one bug per `new_failures` entry now; next-wave merges may continue, but no sprint PR and no close merge happens without a passing row for the sprint HEAD (close Step 2.75). Exit 2: fix the precondition it names and rerun.

The script checks the item, merges with `--no-ff`, runs the post-merge test, removes the worktree and branch, and sets the item's state: `Done` when its evidence passes at its declared `proof_tier` or it declares none, else `Sprint Review` (a tail line reads `awaiting proof: <tier> (<reason>)`). When `Done` clears a carry (`carry_over: false`, `proof_pending` removed), `update_state.mjs` commits that item file alone as `chore(<ID>): Done clears carry_over`, so the next merge finds the checkout clean; a failed commit only warns. It prints one JSON line and exits:

| Exit | Meaning | Orchestrator action |
|---|---|---|
| 0 | Merged. | Process flashcards (§C.9), then the next item or wave. |
| 2 | Usage or precondition; or the `post-merge-test`, `teardown` or `state` step after the merge landed (a tail line says so). | Fix the cause and rerun; a rerun after the merge landed repeats the post-merge test when it is due, else finishes teardown and state only. |
| 3 | Pre-merge check failed. | A `fast` item was demoted to `standard` by the script and re-enters at QA-Red; any other item returns to the Developer. When a tail line starts `not excused:` (the test stopped before running any test and no `qa.test_waiver` is recorded), the item is not at fault: halt and ask the human to make the configured test run or record `qa.test_waiver` (A.1 check 7), then rerun the merge. |
| 4 | Merge conflict. | Dispatch the DevOps agent with the script's `conflict_files` and `tail`. |
| 5 | Post-merge test failure. | The item is not Done. Dispatch the DevOps agent with the script's `tail` to diagnose; it never writes code. Merge kept: the Developer commits the fix, then the same command repeats the test. Merge reverted: back to the Developer, who first merges the sprint branch into the story branch and reverts the revert. When a tail line starts `not excused:`, halt as for exit 3 instead. |

A rerun refuses after the merge was reverted, and never sets an `Escalated` or parked item to `Done`. After each call, save the printed result line to a file and give it to `wave_runner_args.mjs --sprint <SPRINT-ID> --wave <wave-id> --validate <file>`, also on exit 0: it records why a merge stopped, or resolves the record (§C.8).

`STORY-NNN-NN-arch.md` exists only when the pre-gate scan flagged (the Architect was dispatched); `merge_story.mjs` reads no report (BUG-116). DevOps does NOT auto-resolve past its own report: on `STATUS=blocked` surface `{STORY-ID}-devops-blockers.md` to the human and wait.

**Forbidden orchestrator patterns:** `git merge`, `git worktree remove`, `git branch -d` by hand in the orchestrator's main session bash log; `merge_story.mjs` is the one route. If any appear, classify as edge case and document in sprint §4 Execution Log.

### C.8 Blockers Triage (Developer circuit breaker)

**Why an item stopped.** Before any retry run `node .cleargate/scripts/wave_runner_args.mjs --sprint <SPRINT-ID> --recovery <ID>`. It prints one JSON line and writes nothing: the failed `check`, the `cause` (`code-defect`, `broken-helper`, `outdated-checkout`, `missing-dependency`, `owner-decision` or `unknown`), the responsible `role`, the `next_stage`, whether a `retry` is `after-fix`, `owner` or `blocked`, the recorded revisions, what changed since (`inputs`) and the `resume` command; `{"status":"none"}` when nothing stopped. Its one writer is `--validate`: a host that dispatches one item at a time runs it on the verdict file it records, and `tasks_done` comes with the verdict. `owner` needs the owner's own answer in `--issue`. `blocked` means a recorded commit or base is gone, a contract moved or a seal is not corrected: follow the printed `way_out`, and never rewrite a branch in another way to get past it. A host that dispatches one item at a time runs the `resume` command too, starts at its `startAt`, and puts its `runId` and its `revisions.tip`, as `start_tip`, into the verdict; `dispatch_serial.mjs next --resume` passes over an item whose verdict was GREEN before its merge stopped. No retry publishes, starts a sprint or closes one.

When Developer returns `BLOCKED: circuit breaker triggered`, read `.cleargate/sprint-runs/<id>/reports/STORY-NNN-NN-dev-blockers.md`. The report has three sections:

| Non-N/A section | Routing |
|---|---|
| `## Test-Pattern` | Re-launch Developer with the pattern hint as additional context. Pass the sentence verbatim in the new prompt. |
| `## Spec-Gap` | **Halt and surface the sentence to the human.** Do NOT re-launch Developer until human clarifies. |
| `## Environment` | Re-run `pre_gate_runner.sh`. If pre-gate passes, re-launch Developer; otherwise surface env issue. |

3 consecutive circuit-breaker hits on the same story → `update_state.mjs STORY-NNN-NN Escalated`, halt.

### C.9 Flashcard Gate

After every story merge — **before creating story N+1's worktree** — process the merged `flashcards_flagged` list (union of dev + QA, dedupe by exact-string):

For each card:

| Action | Effect |
|---|---|
| **Approve** | `node .cleargate/scripts/flashcards.mjs add "<card>" --sprint <sprint-id>`: it checks the 120-character cap, inserts the card newest-first and writes its `.processed-<hash>` marker. For a card you shortened from the report, add `--for "<card as reported>"` so the marker matches the report. |
| **Reject** | Discard. Log `FLASHCARD-REJECT YYYY-MM-DD — "<card>" — reason: <one sentence>` in sprint §4 Execution Log. |

Mark each rejected card processed (the script writes an approved card's marker):

```bash
HASH=$(printf '%s' "<card text>" | shasum -a 1 | cut -c1-12)
touch .cleargate/sprint-runs/<sprint-id>/.processed-${HASH}
```

The `pending-task-sentinel.sh` PreToolUse hook blocks the next `Task` spawn until every card has a `.processed-<hash>` marker. Bypass only with `SKIP_FLASHCARD_GATE=1` — log the bypass in sprint §4.

**Between-wave relocation.** The flashcard gate runs **between waves**, not between stories. The PreToolUse write-gate cannot fire mid-wave (it would block a segment's own `Task` spawns inside the running `parallel()` Workflow and deadlock the wave), so the gate is relocated for the duration of the wave: on the runner path the Orchestrator touches `.cleargate/sprint-runs/<SPRINT-ID>/.wave-open` and removes it as the first barrier step (§C.0.1); `launch_wave.mjs` sets it for the duration of the `parallel()` dispatch and restores it in a `try/finally` (BUG-034 — code-enforced for `launchWave()` callers). Only the WRITE-gate is relocated; flashcard reading inside segments is unaffected. Each segment returns its cards in its verdict's `flashcards_flagged[]` instead of blocking. At the barrier, BEFORE launching the next wave, the Orchestrator collects the union of every segment's `flashcards_flagged[]` (dedupe by exact-string), approves/rejects each card exactly as in the per-story table above, and writes the `.processed-<hash>` markers — `HASH=$(printf '%s' "<card text>" | shasum -a 1 | cut -c1-12); touch .cleargate/sprint-runs/<sprint-id>/.processed-${HASH}`. Because the gate is restored to its exact prior value before any merge or non-wave dispatch, the write-gate is active again even if validation or a merge fails. The markers are written **between waves**, not between stories.

### C.10 Mid-Sprint Triage

When the user injects new input mid-sprint (between story kickoff and merge), classify it before routing. Apply the keyword-heuristic rubric from `.cleargate/knowledge/mid-sprint-triage-rubric.md` as a first-pass advisory, then confirm with the user. The four classes are: `bug`, `clarification`, `scope`, `approach` — match the user's language against the keyword banks in the rubric doc.

| Class | Trigger | Counter | Human Approval | First-pass action |
|---|---|---|---|---|
| `bug` | Defect vs spec | `qa_bounces++` | No | Re-open story; Dev fix; QA re-verify |
| `clarification` | Ambiguity question | None | No (yes if spec gap) | Update §1.2 in place; re-run impacted test |
| `scope` | Net-new requirement | None | YES for mid-sprint add | Quarantine to next sprint (default); escalate if goal-critical |
| `approach` | Different impl, same spec | None | No (yes if cross-story impact) | Reset Dev context; re-spawn with updated approach |

**Confidence signal:** When no keyword in the rubric matches the user's input, treat the classification as low-confidence. LOW confidence classifications MUST be confirmed with the human before routing.

**Scope-only note:** This rubric covers USER input only. QA-FAIL bounces continue to use `qa_bounces` (existing §C.5 path). TPV-gap bounces use `arch_bounces` (§C.3.5 path).

For the operational routing table with per-type routing rules, see §C.11 (Mid-cycle User Input — CR Triage).

### C.11 Mid-cycle User Input — CR Triage

If the user injects new input mid-story, classify before routing:

| Type | Effect | Routing |
|---|---|---|
| `CR:bug` | Defect in current story | Increments `qa_bounces`; re-open story; Dev fixes; QA re-verifies |
| `CR:spec-clarification` | Removes ambiguity, no new scope | No counter; update §1.2 in place; re-run impacted test |
| `CR:scope-change` | Net-new requirement | **Quarantine.** New Story file in `pending-sync/`; current story unchanged |
| `CR:approach-change` | Different impl, same spec | No counter; reset Dev context; re-spawn with updated approach |

Log every CR in sprint §4 Execution Log with date + ID.

> 🎯 **Goal check on `CR:scope-change`.** Default routing is quarantine-into-next-sprint. **Override the default if the new requirement is critical to the active sprint goal** — escalate to the human with: *"This scope-change is goal-critical: the sprint goal is `<verbatim>` and without this change, the goal will not be met. Add to current sprint? (Adding mid-sprint requires explicit ack per §C.11.)"* Quarantine remains default for goal-incidental scope.

### C.11 Script Invocation Contract (CR-046)

All bash/node script invocations dispatched FROM agents (Developer / QA / Architect / DevOps) MUST use the wrapper:

```bash
bash .cleargate/scripts/run_script.sh <command> [args...]
```

**What the wrapper does (on failure):**
- Captures stdout + stderr independently (≤4KB each; truncated with `... [truncated]` if exceeded).
- Writes a structured JSON incident to `.cleargate/sprint-runs/<sprint-id>/.script-incidents/<ts>-<hash>.json`.
- Propagates the original exit code to the caller.

**Self-exemption clause:** The wrapper itself (`run_script.sh`) is exempt from wrapping — it sets `RUN_SCRIPT_ACTIVE=1` before executing the wrapped command so recursive calls pass through directly. Orchestrator-direct invocations of `run_script.sh` are the canonical entry point; they are exempt by this contract.

**Agent reporting obligation:** If a wrapped script fails (incident JSON written), the dispatching agent MUST include the incident JSON path in its report's `## Script Incidents` section.

**Pre-sprint invocations (before `.active` sentinel exists):** Wrapper writes to `.cleargate/sprint-runs/_off-sprint/.script-incidents/` when no active sprint is detected. This is expected during preflight steps.

---

## 6. Phase D — Sprint Walkthrough

Mandatory. Starts when every item is `Done` or in `Sprint Review` (an `Escalated` or `Parking Lot` item does not hold it), and **before** sprint→main merge.

**Walkthrough proof — before inviting the owner.** Work from the sprint-branch checkout (`sprint/S-NN`):

1. For each `live` item in `Sprint Review`, run `node .cleargate/scripts/record_evidence.mjs <ID>`. When it exits 0 with `status: "pass"`, run `node .cleargate/scripts/update_state.mjs <ID> Done`; otherwise the item stays in `Sprint Review` and the owner sees its evidence tail or the stderr reason.
2. When `gate-checks.json` `proof.browser` is a non-empty command, run it once and show the owner its exit code and last lines beside the `human` items.
3. For each `human` item in `Sprint Review`, show the owner its `## Proof` steps. On the owner's confirmation, run `node .cleargate/scripts/record_evidence.mjs <ID> --human "<the owner's words>"`, then `node .cleargate/scripts/update_state.mjs <ID> Done`.
4. An item still unproven goes to close as "built, not proven" (Phase E).

Then invite the user to test on the sprint branch. Classify every piece of feedback:

| Event | Definition | Bug-Fix Tax |
|---|---|---|
| `UR:bug` | Defect, crash, behavior broken vs spec | Increments |
| `UR:review-feedback` | Polish, copy, UX preference | Does not increment |

**When in doubt, ask:** "Is this broken vs spec, or a preference?" Do not default to `UR:bug`.

Log every event in sprint §4. **Sprint branch MUST NOT merge to main while any `UR:bug` is unresolved.** `UR:review-feedback` may defer with explicit human sign-off.

> 🎯 **Goal check.** Open the walkthrough invitation with the sprint goal verbatim, not a feature checklist: *"Sprint goal: `<verbatim>`. The branch is ready on `sprint/S-NN`. Test it and tell me — does the running build achieve the goal?"* This forces the framing to be outcome-vs-spec rather than feature-tour.

**Pull request (`vcs.sprint_pr: true` in `.cleargate/config.yml`, CR-107).** At the start of Phase D, push `sprint/S-NN` and open a pull request against `main` via `gh pr create`. The open PR is the physical form of the `cleargate-enforcement.md` §2 walkthrough gate — the human reads the diff and tests the branch, instead of only testing it, and the gate stops being a promise and becomes an object with a URL. The PR body is generated deterministically from artifacts that already exist — the sprint goal, the DoD checklist, and the `SPRINT-<#>_REPORT.md` summary — so it costs no new authored content and requires no network round-trip to build — no lookup of the pull request's live state is involved. Gate-4 close (§E.5) merges the PR. When `vcs.sprint_pr` is `false` (the default), Phase D proceeds exactly as above and no PR is opened.

---

## 6.5 Phase D.5 — Consolidation

**When:** Runs ONCE per sprint, after all stories have merged into `sprint/S-NN` (walkthrough done, all `UR:bug` items resolved) and **before** Gate-4 close (Phase E). Worktrees are already torn down by §C.7 at this point — this is a sprint-branch operation, not a story-branch operation.

**Rationale:** Each story is built by a Developer sealed in its own worktree, blind to the others. Cross-story duplication, divergent patterns, and missed reuse are structurally invisible during execution. Phase D.5 is the only place one reviewer sees the whole sprint diff — it is the dedup/reuse/altitude pass that per-story isolation cannot provide.

### D.5.1 Run /simplify on the full sprint diff

Invoke the `code-simplifier` agent (`/simplify`) against the full sprint diff:

```bash
git diff main...sprint/S-NN
```

The agent applies reuse, deduplication, and altitude fixes and produces ONE consolidation commit on the sprint branch `sprint/S-NN`. This is not a story branch commit — the worktrees are gone.

**Red-test immutability constraint:** The consolidation MUST NOT touch any file written by a QA-Red commit (frozen post-Red per §C.3 — same immutability rule as Developer; any language: `*.red.node.test.ts`, `*_test.go`, …). Before accepting the consolidation commit, the Orchestrator MUST verify the commit's file list holds none of the files of the sprint's `qa-red(` commits:

```bash
git log --format= --name-only --grep '^qa-red(' main..sprint/S-NN | sort -u > <sprintDir>/.red-files
git show --name-only --format= <consolidation-sha> | grep -Fxf <sprintDir>/.red-files
# Must return empty — any match is a violation; revert immediately.
```

If any red file appears in the consolidation commit's file list, revert the commit unconditionally and log the violation in sprint §4 Execution Log.

### D.5.2 QA-Verify re-runs the full suite (safety net)

After the consolidation commit lands on `sprint/S-NN`, dispatch QA in Consolidation mode (see `qa.md` § Consolidation-mode dispatch) — a sprint-diff full-suite re-run, read-only, sole question: does the full suite stay green after the /simplify commit?

**Green → keep:** Full suite is green — keep the consolidation commit on `sprint/S-NN` and proceed to Phase E (Gate 4 close).

**Red → revert:** Full suite is red — run `git revert <consolidation-sha>` on `sprint/S-NN`. Log the revert in sprint §4 Execution Log. Close the sprint on the un-simplified still-green diff. The un-simplified diff is the correctness floor — a failed simplification never blocks the sprint.

### D.5.3 Optional advisory sprint-diff code review

After D.5.1–D.5.2 (whether or not consolidation succeeded), the Orchestrator MAY run an advisory `/code-review` on `git diff main...sprint/S-NN`. This is advisory only — it is NOT a gate. Findings go into sprint §4 Execution Log; they do not block Phase E. A must-fix finding (priority 0 to 2 in correctness, error handling or safety) is not dropped as a log line: the orchestrator files a fix item (a bug or CR) and records its item id in the Execution Log, or records an owner waiver. Whether the fix lands before close is the owner's call at Gate 4.

---

## 7. Phase E — Gate 4 Close (Reporter + Human Sign-off)

This is a **Gate-3-class action**. Authorising sprint execution does NOT authorise close. Close requires its own dedicated human approval.

One close sequence serves both layouts: a plain checkout on `sprint/S-NN`, and a Claude-managed worktree on `sprint/S-NN` whose parent checkout has `main`.

| Step | Who | What |
|---|---|---|
| E.1 | orchestrator | `node .cleargate/scripts/close_sprint.mjs <id>` (no flags). Pre-checks 1–2, 2.7, 2.75 (with `qa.test_scopes` set: a passing `wave-suite.jsonl` row for the sprint HEAD, or for an ancestor when only `.cleargate/**` and `*.md` changed since (E.4's doc-refresh commit), else one close run; the one pre-check that writes), 2.8 (read-only, now ahead of the writers), then 2.5 (report checked only if it exists), 2.6d/2.6c/2.6/2.6b, 2.9, 3, 3.5, 3.6, Step 4 "spawn the Reporter", exit 0. |
| E.2 | orchestrator | The Reporter writes `SPRINT-<#>_REPORT.md`; re-run E.1. Step 2.5 validates the report; the prompt prints the finish plan. |
| E.3 | orchestrator | Surface the Brief, any `Open scope:` and `Flashcards:` blocks and the finish plan verbatim. HALT (Gate 4). |
| E.4 | orchestrator, after the ack | Apply or punt the doc-refresh items; commit edits outside the sprint's run directory by path, the finish commits the run directory. |
| E.5 | orchestrator, after the ack | `CLEARGATE_CI_ACK=1 node .cleargate/scripts/close_sprint.mjs <id> --assume-ack`. Steps 1–7.5 (Step 5 also clears `.active`), then Step 7.8 finish. No hand git step for the merge; commit doc-refresh edits outside the run directory first (E.4). |

### E.1 Step A — orchestrator runs close (no flags)

```bash
node .cleargate/scripts/close_sprint.mjs <sprint-id>
```

No flags. The read-only checks run first: Steps 1–2 and Step 2.7 (no leftover story worktree, no interrupted merge, and no post-merge test still due for an item that is not `Done`; the message names the `merge_story.mjs` command to run); then Step 2.75 (the one pre-check that writes: with `qa.test_scopes` set, the sprint HEAD has a passing wave-suite row (or a passing ancestor row with only no-scope commits since, named in the pass line) or close runs the suite once and appends its row; a failing row halts with `no passing wave suite for <sha>`) and the read-only Step 2.8 (`sprint/S-NN` is already in `main` or merges into it cleanly, and the checkout that will receive the merge has no tracked changes). A close that cannot proceed stops there and writes nothing but the wave-suite row of Step 2.75. Then Step 2.5 (with no report yet it prints `Step 2.5 deferred:` and continues), the 2.6d/2.6c/2.6/2.6b reconciliation (`cleargate-enforcement.md` §10), Step 2.9, Step 3, Step 3.5 (the Reporter bundle `.reporter-context.md`) and Step 3.6 (`.doc-refresh-checklist.md`, written once, never overwritten). Without a report the run ends at Step 4 with exit 0: dispatch the Reporter (E.2). With a report it exits 0 with the prompt

> Review the report, then confirm close by re-running with --assume-ack

followed by the finish plan — `On --assume-ack close will: commit close artefacts on <branch> in <checkout>; merge sprint/S-NN into main in <checkout>; clear .active (reads <id>); <delete | keep (checked out at <path>)> sprint/S-NN.` — and `Doc-refresh checklist: <path>`. In a worktree session the checkout that receives the merge is the parent checkout.

### E.2 Reporter dispatch (Step 3.5)

When E.1 ends at Step 4 without a report, dispatch the Reporter; when it returns, re-run E.1:

```bash
# Fallback only — auto-marker written by PreToolUse:Task hook in most sessions.
bash .cleargate/scripts/write_dispatch.sh SPRINT-NN reporter
```

- Cross-cutting rules: Read `.cleargate/sprint-runs/<sprint-id>/sprint-context.md` BEFORE any other action.

> **Fresh session.** The Reporter MUST dispatch in a fresh session — do not inherit dev+qa cumulative context. `write_dispatch.sh` already spawns a clean shell child; the `Agent` tool path requires no session-continuation flag. If the runtime offers a session-reset knob (e.g. `--resume false` or equivalent), use it. The Reporter starts cold and reads only `.reporter-context.md` + `sprint_report.md`.

> **Token budget.** Soft warn at 200k tokens, hard advisory at 500k (per CR-036). The token-ledger SubagentStop hook emits the warning to stdout; orchestrator surfaces the line into chat. Hard advisory auto-records a flashcard. The dispatch is NOT killed — the warning is informational; review the bundle slices on next sprint.

The report's `Release evidence` lines come from `.cleargate/sprint-runs/<id>/release-evidence.json` (`revision`, `package_sha256`, and `cross_item_review`, `clean_install`, `upgrade`, `manual_sync`, each with `status`, `role`, `revision`, `evidence`); a missing entry is listed under `Outstanding risks`. Close writes the `Close evidence` block, `status: "Draft"` until the ack pass sets `"Completed"`.

Reporter writes `.cleargate/sprint-runs/<id>/SPRINT-<#>_REPORT.md` and returns the Brief:

> **Goal:** `<verbatim sprint goal>` — **Verdict: met | partial | missed.**
> Delivered N stories, M epics. Observe: X bugs, Y review-feedback. Carry-over: Z. Token cost: T.
> See SPRINT-\<#>_REPORT.md for full report.
> Ready to authorize close (Gate 4)?

> 🎯 **Goal check.** The verdict line is mandatory and is the first line of the Brief. `met` = goal achieved as written. `partial` = some sprint-goal acceptance criteria met, others not — explain which in REPORT §1. `missed` = goal not achieved despite stories merging. A `partial` or `missed` verdict does NOT block close, but it is a first-class signal to the human that close-ack should be deliberate, not reflexive.

**The verdict reads the check, it does not judge (CR-110).** The Reporter derives the verdict
above from `sprint-context.md`'s `## Goal Acceptance Check` — the condition recorded and human-
confirmed at §A.5 — not from its own read of how the sprint went. Per OD-4 this verdict is spoken first
in the Brief and recorded in the report's frontmatter (`goal_verdict`, `goal_verdict_basis`); it is
never a body section, and the ack pass adds `goal_verdict_acked_at`. See `.claude/agents/reporter.md`
§Goal Acceptance Check for the full instruction.

### E.3 Step B — surface and HALT

Surface the Brief and the finish plan verbatim to the human. **Halt.** Do not re-run with `--assume-ack`. The finish plan names every checkout the ack pass writes to, so the human's ack covers those writes. When the prompt has an `Open scope:` block, show it as printed and ask the owner which lines are built. Close never ticks a box, and neither do you until the owner names the lines. Show a `Flashcards:` block as printed and ask the owner, per card, archive or keep. Nothing is retired by age.

The human either:

- Re-runs `close_sprint.mjs <id> --assume-ack` themselves, OR
- Says "approved, close it" — at which point you may pass the flag on their behalf.

`--assume-ack` is reserved for **automated test environments only**. Passing it autonomously is a Gate-4 breach equivalent to an unauthorized push.

### E.4 Doc & metadata refresh on close

**Epic scope.** For each `Open scope:` epic run `node .cleargate/scripts/tick_epic_scope.mjs <EPIC-ID> --lines N,N` with exactly the lines the owner named (`--named-done` or `--all` only when the owner picks it). It changes only `- [ ]` to `- [x]` and is safe to re-run; never edit the boxes by hand. The ack pass (E.5) completes each epic whose lines are all ticked and records every file named in `.scope-ticks`, so Step 7.8 commits the ticked files; do not commit them by hand.

**Flashcards.** For the cards the owner names, run `node .cleargate/scripts/flashcards.mjs archive --sprint <id> --cards <hash,...> --reason <resolved|stale|superseded|duplicate> [--ref <ID>]`, and `flashcards.mjs keep --sprint <id> --cards <hash,...>` for the ones kept. Never edit FLASHCARD.md by hand. The ack pass records `FLASHCARD.md` and `FLASHCARD-archive.md`, so Step 7.8 commits them.

After the ack, read `.cleargate/sprint-runs/<id>/.doc-refresh-checklist.md` (generated by `prep_doc_refresh.mjs`, which `close_sprint.mjs` Step 3.6 runs when the file is absent). Apply or punt each `- [ ]` item per `.cleargate/knowledge/sprint-closeout-checklist.md`. Items already `- [x]` mean "no changes detected, skip." Make the edits in the checkout close runs in. Step 7.8 commits only the files close wrote and the closing sprint's own run directory (`.cleargate/sprint-runs/<id>/`, the ticked checklist included) — E.5 step 1 lists what it skips. Commit every other edit yourself before E.5, by explicit path, in that checkout (`git add -- <paths> && git commit -m "docs(<id>): close doc refresh" -- <paths>`); a file left dirty stays uncommitted and Step 7.8 names it in its `files close did not write were left uncommitted` warning.

### E.5 Sprint→main merge — the ack pass finishes the sprint

After sign-off and after all walkthrough `UR:bug` items are resolved, the merge path depends on `vcs.sprint_pr` in `.cleargate/config.yml` (CR-107):

**`vcs.sprint_pr: false` (default — the only path available to any install without a GitHub remote):** run the ack pass; close does the merge.

```bash
CLEARGATE_CI_ACK=1 node .cleargate/scripts/close_sprint.mjs <sprint-id> --assume-ack
```

Steps 1–4 run again, Step 5 flips `sprint_status` to `Completed`, clears `.active` and writes the final report, Steps 6–7.5 write the improvement suggestions, sync to MCP and ingest the report, and Step 7.8 finishes the sprint:

1. It commits, as `chore(<id>): close — sprint_status Completed, close artefacts` in the checkout close runs in and never with `--no-verify`, the files close wrote (`<sprint dir>/.close-written`) plus every modified, staged or untracked file in the closing sprint's run directory except per-run markers (`.processed-*`, `.item-view-*`, `.qa-context-*`, `.script-incidents/`) and task sentinels (`.pending-task-*`, `.dispatch-*`); files git ignores are skipped. Every other dirty file stays uncommitted: `Step 7.8 warning: files close did not write were left uncommitted: …` names up to ten of them (`(+<n> more)` for the rest), a leaked sentinel included, and never a per-run marker of any sprint.
2. It runs `git merge --no-ff -m "merge: sprint/S-NN → main" sprint/S-NN` in the checkout that has `main`: as `git -C <parent checkout> merge …` in a worktree session; when no checkout has `main`, after `git checkout main` in the checkout close runs in.
3. It verifies `sprint/S-NN` is an ancestor of `main` and prints `Step 7.8: sprint/S-NN merged to main at <sha> (in <path>)`.
4. It deletes `sprint/S-NN`, or keeps it while a worktree still has it checked out (the session's own worktree) and prints `git branch -d sprint/S-NN` to run after leaving that worktree.

No hand `git` step for the merge and no hand edit of `.active`; commit doc-refresh edits outside the run directory first (E.4). Step 2.6c archives the sprint plan with the other parents, so there is no manual archive step. If Step 7.8 fails (a pre-commit hook, a conflict), `sprint_status` is already `Completed`: fix the cause and re-run the same command; Steps 5 and 7.8 finish what is left.

**`vcs.sprint_pr: true`:** merge the pull request opened at the start of Phase D (§6) instead of running a local merge — `gh pr merge --merge` (merge-commit strategy only; squash and rebase merges destroy the ancestry `close_sprint.mjs` Step 2.8 checks). On this path Step 2.8 still requires the pull request merged, so merge it before E.1 reaches the prompt; Step 7.8 prints `skipped: vcs.sprint_pr`.

```bash
gh pr merge --merge <pr-number-or-url>
```

---

## 8. Rework Counter Quick Reference

| Counter | Increment trigger | Escalation |
|---|---|---|
| `qa_bounces` | Each `QA: FAIL` except `DEFECT_IN: none`, and each Developer `Red-Test` block (`--qa-bounce [--defect-in code\|red-test\|spec]`), and each prove-stage exit 1 (`--defect-in code`) | ≥ 3 → `Escalated`, halt; `spec` → `Escalated` at once |
| `arch_bounces` | Each `Architect: FAIL` | ≥ 3 → `Escalated`, halt |
| Circuit breaker | 50 tool calls without test pass OR 2 identical failures | 3 hits same story → `Escalated`, halt |
| Pre-gate failures | Each `pre_gate_runner.sh` non-zero | 3 hits same story → human escalation (descope / re-approach) |

> 🎯 **Goal check on escalation.** When a story flips to `Escalated`, frame the human-decision question through the goal lens, not in isolation: *"STORY-NNN-NN escalated after N rework cycles. Sprint goal is `<verbatim>`. Options: (a) drop the story — is the goal still met without it? (b) re-approach with X — same goal met by sprint end? (c) split into smaller stories — which scope serves the goal? (d) defer to next sprint — does the goal change?"* Never present escalation as a generic "what do you want to do?" — always tie options to goal achievement.

State updates go through:

```bash
node .cleargate/scripts/update_state.mjs STORY-NNN-NN [--qa-bounce [--defect-in code|red-test|spec] | --arch-bounce | <new-state>]
```

`Escalated` halts the loop until human decides: descope, re-assign approach, or split story.

---

## 9. File-Surface Contract

Each story's §3.1 "Context & Files" table is the **authoritative file surface** for its commit. The pre-commit hook (`.git/hooks/pre-commit` → `.claude/hooks/pre-commit-surface-gate.sh`) blocks commits that touch off-surface files.

Off-surface edits require **either**:

1. A `CR:scope-change` approved before the commit, OR
2. An updated §3.1 table committed in the same story (self-amending — must be justified in commit message).

Bypass with `SKIP_SURFACE_GATE=1` only when absolutely necessary; log in sprint §4.

---

## 10. What This Skill Does NOT Cover

These live elsewhere — do not duplicate inline:

- **Triage / drafting / Gate 1 Brief** → CLAUDE.md + `cleargate-protocol.md` §§1–4.
- **Worktree command details and edge cases** → `cleargate-enforcement.md` §1.
- **Lane assignment (`assign_lane.mjs`, STORY-066-05)** → `.claude/agents/architect.md` Lane Classification + `cleargate-enforcement.md` §9.
- **Sprint Plan template / Gate 2 Sprint Ready** → `.cleargate/templates/Sprint Plan Template.md`.
- **Wiki ingest / lint / contradiction detection** → `cleargate-protocol.md` §10.
- **Doctor exit codes** → `cleargate-enforcement.md` §8.
- **Hotfix flow** → V-Bounce-style hotfix handling, see flashcard tag `#hotfix` and `wiki/topics/hotfix-ledger.md`.
- **Spike charter, timebox and gate criteria** → `.cleargate/templates/spike.md`; the pre-sprint doctrine is §2.1 above.

When in doubt, read the source-of-truth doc — this skill cites them, it does not replace them.

---

## 11. Conversational Discipline During Execution

- **Sprint execution is autonomous.** See `.cleargate/knowledge/cleargate-protocol.md` § Sprint Execution Autonomy for the canonical rule and blocker enumeration. In short: once started, run the loop end-to-end; halt only on the five defined true-blocker cases (destructive actions, secrets, user-intent decisions, technical impossibility, spec-internal contradictions).
- **Terse output.** Status updates one sentence each. Details live in story reports and `SPRINT-<#>_REPORT.md`, not in chat.
- **Halt at gates without negotiation.** Gate 3 (preflight), Gate 4 (close sign-off), `Escalated` state — these are not advisory. Surface, halt, wait.
- **Never `--no-verify`, `--assume-ack` autonomously, force-push, or `git reset --hard`.** Every one of these requires explicit per-action human approval.
- **Verify, don't trust agent self-reports.** A Developer claiming `STATUS=done` is not done — QA verifies. A `QA: PASS` is not approved-to-merge until reports exist and merge prerequisites pass.
