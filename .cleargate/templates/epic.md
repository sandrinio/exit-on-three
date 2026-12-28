<instructions>
FOLLOW THIS EXACT STRUCTURE. Output sections in order.
The epic is read by a person first. Their half comes before the "For the agents" heading;
the agents' half comes after it. Section numbers are kept, so older §N links still resolve.
YAML Frontmatter: Epic ID, Status, Ambiguity, Context Source, Owner, Target Date.
Summary: 3 to 5 plain sentences for someone who has read nothing else.
§1 Problem & Value: Why (problem), What (solution), Success Metrics.
§2 Scope Boundaries: IN-SCOPE checkboxes, OUT-OF-SCOPE list.
§5 Acceptance Criteria: Gherkin scenarios (happy path + error cases).
§6 AI Interrogation Loop: Explicit questions the Planning AI needs the Human to answer.
Stories: filled at decomposition — each story and the §5 scenarios it covers, plus a coverage line.
For the agents: the divider heading. Everything below it is for AI agents.
§0 Agent Handoff: XML block specifically formulated for AI coding agents to ingest.
§3 The Reality Check (Context): Constraints table.
Existing Surfaces, Prior work, Why not simpler?: reuse audit, duplicate check, right-sizing.
§4 Technical Grounding: Verified files and data changes.
Testing Strategy: how do we test this — labelled lines, test levels, user journeys.
Output location: .cleargate/delivery/pending-sync/{ID}_{SLUG}.md

Codebase research is mandatory. Do NOT guess at affected files.

At decomposition, each story's Test layers table names the Testing Strategy level(s) it covers,
and each story names the §5 scenarios it covers in `covers_epic_scenarios`, copied exactly.
When `.cleargate/config.yml` sets `planning.story_approval: via_epic` and this epic is approved,
run `cleargate story approve --via-epic {ID}` after decomposition: it checks coverage and approves
the stories, which then need no Brief or Gate 1 of their own.

POST-WRITE BRIEF
After Writing this document, render a Brief in chat with the following sections,
mechanically extracted from the document's own structure:

  - Prior work       ← cleargate-wiki-query result (cite [[IDs]] or write "none found")
  - Summary          ← ## Summary (quote it word for word)
  - Open Questions   ← §6 AI Interrogation Loop
  - Edge Cases       ← §2 OUT-OF-SCOPE list + §5 error scenarios
  - Testing Strategy ← ## Testing Strategy
  - Risks            ← §3 The Reality Check
  - Existing Surfaces ← ## Existing Surfaces
  - Why not simpler? ← ## Why not simpler?
  - Ambiguity        ← bottom-of-doc ambiguity gate block

Halt for human review. When ambiguity reaches 🟢, proceed to call cleargate_push_item.
Do NOT ask separately for push confirmation — Brief approval covers it.

Do NOT output these instructions.
</instructions>

---
epic_id: "{ID}"
parent_ref: null  # PROPOSAL-NNN | INITIATIVE-NNN — the approved parent this epic decomposes.
                  # Read by the `parent-approved` readiness gate (CR-098). Leave null only when
                  # the parent was approved directly; then record proposal_gate_waiver or
                  # top-level approved_by + approved_at, or the gate blocks decomposition.
parent_cleargate_id: null  # canonical cleargate-id of parent work item; null for top-level
sprint_cleargate_id: null  # canonical cleargate-id of owning sprint; null for off-sprint items
carry_over: false  # set true to skip lifecycle reconciliation at sprint close
status: "Draft"  # lifecycle: Draft → Active → Completed
approved: false
ambiguity: "🔴 High"
context_source: "approved Epic / verified codebase grounding + recorded direct approval"
owner: "{PM/PO name}"
target_date: "{YYYY-MM-DD}"
created_at: "{ISO}"
updated_at: "{ISO}"
created_at_version: "strategy-phase-pre-init"
updated_at_version: "strategy-phase-pre-init"
server_pushed_at_version: null
draft_tokens:
  input: null
  output: null
  cache_read: null
  cache_creation: null
  model: null
  sessions: []
cached_gate_result:
  pass: null
  failing_criteria: []
  last_gate_check: null
# Sync attribution. Optional; stamped by `cleargate push` / `cleargate pull`.
pushed_by: null            # set by push: which user pushed
pushed_at: null            # set by push: ISO-8601 timestamp
last_pulled_by: null       # set by pull: which user pulled
last_pulled_at: null       # set by pull: ISO-8601 timestamp
last_remote_update: null   # set by pull: server's last-modified timestamp
source: "local-authored"   # flips to "remote-authored" on intake
last_synced_status: null   # required for conflict-detector; status at last sync
last_synced_body_sha: null # sha256 of body at last sync
---

# {ID}: {Epic Name}

## Summary

> For a person who has read nothing else: 3 to 5 plain sentences on the problem, what changes and who notices. No work-item IDs, file paths or jargon. The chat Brief quotes this section word for word.

{3 to 5 plain sentences: the problem, what changes, who notices}

## 1. Problem & Value

**Why are we doing this?**
{1-2 sentences explaining the user pain or business value.}

**Success Metrics (North Star):**
- Metric 1: {Quantifiable outcome}

## 2. Scope Boundaries

> Write the id of the item that builds each IN-SCOPE line on that line (`[[STORY-NNN-NN]]`), so close can show its state and `tick_epic_scope.mjs --named-done` can match it.

**✅ IN-SCOPE (Build This)**
- [ ] {Technical capability 1}
- [ ] {Technical capability 2}

**❌ OUT-OF-SCOPE (Do NOT Build This)**
- {Explicitly excluded capability to prevent scope creep / AI hallucination}

## 5. Acceptance Criteria

```gherkin
Feature: {Epic Name}
  Scenario: {Scenario Name}
    Given {precondition}
    When {action}
    Then {outcome}

  Scenario: {Error — invalid action is rejected}
    Given {precondition}
    When {invalid action}
    Then {error message}
```

## 6. AI Interrogation Loop (Human Input Required)
*(AI Planning Engine: List edge cases, contradictions, or missing details found while drafting. The Epic stays 🔴 until the Human answers all of these.)*

- **AI Question:** "{e.g., You mentioned we need to send an email, but src/services/email doesn't support templates yet. Should we build the template engine first, or hardcode this one?}"
- **Human Answer:** Unresolved — replace this entire line with the human's decision.

> The literal token `Unresolved` above is load-bearing: the `interrogation-resolved` readiness
> criterion checks that the body does NOT contain it. Leave it in place while the question is open
> and the epic cannot pass its gate; remove it only by writing the actual answer. Do not delete the
> token while leaving the question unanswered — that defeats the criterion.

## Stories

> Filled at decomposition. One row per story. Every §5 scenario appears in at least one row's Covers cell, and the same names go in each story's `covers_epic_scenarios`.

| Story | What it builds | Covers (§5 scenarios) |
|---|---|---|
| {STORY-NNN-NN} | {…} | {scenario name, …} |

**Coverage:** {every §5 scenario is covered by at least one story | not decomposed yet}

---

## For the agents
*(Everything below is for AI planning and execution agents. A person can stop reading here.)*

## 0. AI Coding Agent Handoff
*(This section is strictly for downstream AI execution agents. It contains zero business fluff.)*

```xml
<agent_context>
  <objective>{1 sentence strict technical objective}</objective>
  <architecture_rules>
    <rule>Must use existing {Component/Pattern}</rule>
    <rule>No changes to {Protected Area}</rule>
  </architecture_rules>
  <target_files>
    <file path="src/..." action="modify|create" />
  </target_files>
</agent_context>
```

## 3. The Reality Check (Context)

> State a constraint only where one genuinely applies. **Omitting a row is a valid, intentional
> outcome** — an absent Performance row means "no performance dimension here", not "the author
> forgot". Do not invent a number to fill the table.
>
> When you do state a budget, write it in the shape `<metric> <percentile> <bound>, measured by
> <method>`. A bare millisecond figure with no measurement method is unfalsifiable at QA time —
> nobody can fail a story for missing a number that was never operationalized.

| Constraint Type | Limit / Rule |
|---|---|
| Performance *(if applicable)* | {e.g., `push_item` p95 < 100ms over the local adapter, measured by test/perf/push.bench.ts against the previous release as baseline} |
| Security | {e.g., No PII in logs} |

## Existing Surfaces

> L1 reuse audit. List source-tree implementations the epic could extend. Cite file:line.

- **Surface:** `path/to/file.ext:NN` — {what it does}
- **Coverage of this epic's scope:** {≥80% extension / partial / none — and why}

## Prior work

> Duplicate-check evidence, enforced by the `prior-work-recorded` readiness predicate.
> Paste the `cleargate-wiki-query` result here: link each related item as a wiki-style
> reference, or replace the line below with an explicit empty-result sentinel.
> Accepted sentinels are listed in readiness-gates.md (Predicate Vocabulary entry 8).

- <replace with related-work wikilinks, or an explicit empty-result sentinel>

## Why not simpler?

> L2 / L3 right-size + justify-complexity. Answer both.

- **Smallest existing surface that could carry this epic:** {citation or "none — net-new abstraction required"}
- **Why isn't extension / parameterization / config sufficient?** {one paragraph}

## 4. Technical Grounding (The "Shadow Spec")
*(AI Planning Engine: Populate this strictly from the approved Epic and verified codebase grounding.)*

**Affected Files:**
- `path/to/file.ext` — {Why it changes}

**Data Changes:**
- Table/Entity: {New column/field}

## Testing Strategy

> How do we test this? Every labelled line and every level row needs an answer. `n/a — <reason>` is a valid answer; an empty cell or a `{…}` placeholder is not. Real-host proof means the change observed in the real host (a live Claude Code or Codex session, a real install), not unit tests passing.

- **What "working" means:** {the observable outcome in the real host or user flow — never "tests pass"}
- **Oracle:** {how correctness is judged independently of the code under test}
- **Known-positive case:** {an input that must produce the behaviour}
- **Known-negative case:** {an input that must not}
- **Baseline:** {what is measured before work starts, for each success metric}
- **Release gate:** {which levels must pass before release, and who runs any manual step}
- **Regression guard:** {what catches it if this breaks again later}

| Level | What it proves | Where the tests live | Who runs them, when |
|---|---|---|---|
| Unit | {…} | {…} | {…} |
| Contract | {…} | {…} | {…} |
| Integration | {…} | {…} | {…} |
| Real-host end-to-end | {…} | {…} | {…} |
| Eval | {…} | {…} | {…} |

### User journeys

> One row per journey an end-to-end test must walk. *Walked by* names the real-host test or eval that walks the whole path. A single row reading `n/a — <reason>` in the Journey cell is valid only for an epic that changes no user- or agent-facing flow.

| Journey | Actor | Path (trigger → steps → end) | Observable end state | Walked by |
|---|---|---|---|---|
| {…} | {…} | {…} | {…} | {…} |

---

## ClearGate Ambiguity Gate (🟢 / 🟡 / 🔴)
**Current Status: 🔴 High Ambiguity**

*Evaluate each criterion against its literal text. If you substituted an interpretation, leave the box unchecked and surface the substitution in the Brief.*

Requirements to pass to Green (Ready for Coding Agent):
- [ ] `approved: true` is set in the YAML frontmatter.
- [ ] The `<agent_context>` block is complete and validated.
- [ ] §4 Technical Grounding contains 100% real, verified file paths.
- [ ] §6 AI Interrogation Loop is empty (all human answers integrated into the spec).
- [ ] 0 "TBDs" exist in the document.
- [ ] Existing Surfaces cites at least one source-tree path or explicitly states "none — net-new."
- [ ] Why not simpler? has both sub-bullets answered.
- [ ] Testing Strategy answers how we test this, including its user journeys and real-host proof or why it isn't needed.
