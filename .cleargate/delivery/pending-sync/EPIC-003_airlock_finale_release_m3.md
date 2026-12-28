---
epic_id: EPIC-003
parent_ref: null
parent_cleargate_id: null
sprint_cleargate_id: null
carry_over: false
status: Draft
approved: false
ambiguity: 🟡 Medium
context_source: PRD_3D_Team_Escape.md (Draft v1.2)
owner: sandrinio
target_date: 2027-01-12
created_at: 2026-12-28T20:19:00+04:00
updated_at: 2026-12-28T20:19:00+04:00
source: local-authored
stamp_error: no ledger rows for work_item_id EPIC-003
draft_tokens:
  input: null
  output: null
  cache_creation: null
  cache_read: null
  model: null
  last_stamp: 2026-12-28T16:19:53Z
  sessions: []
cached_gate_result:
  pass: false
  failing_criteria:
    - id: parent-approved
      detail: "OR-group failed — all alternatives failed: parent-approved-proposal / parent-approved-initiative: parent_ref is unset and no parent-approval waiver is recorded. Either set parent_ref to the parent work-item id (e.g. \"INITIATIVE-002\") or to a path relative to this file, or record the waiver as proposal_gate_waiver with approved_by + approved_at (top-level approved_by + approved_at also count)"
    - id: interrogation-resolved
      detail: 1 occurrence at §6
    - id: existing-surfaces-verified
      detail: "'## Existing Surfaces' has no path citations and no \"no overlap found\" sentinel"
    - id: testing-strategy-complete
      detail: "testing-strategy-complete: level row \"Contract\" is missing"
  last_gate_check: 2026-12-28T16:19:53Z
  transition: ready-for-decomposition
---

# EPIC-003: Airlock Finale, Hints & Release (M3)

## Summary

To complete *Sector 8: Lockdown* for real remote teams on Meet and Zoom, the team needs a memorable finale, self-paced help when stuck, and a reliable production deployment. This epic delivers Room 4 (Escape Airlock recall + 2-second personal ready activation + AFK fallback), per-player 3-tier progressive hints, the full debrief with non-destructive Play Again, 18-player laptop performance tuning, and the `Dockerfile` deployment setup.

## 1. Problem & Value

**Why are we doing this?**
Close the 40–50 minute team adventure cleanly, prevent stalls when teammates get distracted, and ship a self-hostable container image.

**Success Metrics (North Star):**
- Metric 1: Full 4-room adventure finishes in 40–50 minutes on live mixed-experience Meet/Zoom playtests.
- Metric 2: Maintains 30–60 FPS on integrated-GPU laptops with 18 avatars present.

## 2. Scope Boundaries

**IN-SCOPE (Build This)**
- [ ] Room 4 (Escape Airlock): 4-room symbol recall (all guaranteed in merged Clue Drawer, including for late joiners)
- [ ] Personal browser ready control requiring all active players ready for 2 seconds to open the airlock
- [ ] AFK fallback prompt temporarily marking unresponsive players away (with one-click return)
- [ ] 3-tier progressive on-demand hints revealed **per player**, deduplicated by `(puzzleId, hintTier)` in debrief
- [ ] Full Debrief screen with total time, all room splits, hints, discoveries, and non-destructive Play Again
- [ ] 18-player GPU/FPS optimization check + minimal single-port `Dockerfile`

**OUT-OF-SCOPE (Do NOT Build This)**
- Multiple adventures beyond *Sector 8: Lockdown*, accounts, or built-in voice/video

## 5. Acceptance Criteria

```gherkin
Feature: Airlock Finale, Hints & Release (M3)
  Scenario: Synchronized airlock activation with 2s hold
    Given the team solved the 4-room symbol recall in Room 4
    When all active players hold personal ready for 2 seconds
    Then the airlock opens and displays the full team debrief

  Scenario: Per-player hint reveal does not spoil teammates
    Given Player A requests Hint Tier 1 on a puzzle
    Then only Player A sees the hint text and debrief counts (puzzleId, 1) once even if Player B also requests it
```

## 6. AI Interrogation Loop (Human Input Required)
- **AI Question:** "What AFK timeout duration (e.g., 30s vs. 60s), license, and public hosting plan should be used for release?"
- **Human Answer:** Unresolved — finalize based on M1/M2 live playtests and PRD §9 open decisions.

## Stories

Not decomposed yet.

---

## For the agents

## 0. AI Coding Agent Handoff

```xml
<agent_context>
  <objective>Add Room 4 Airlock finale, per-player progressive hints, AFK fallback, debrief polish, and Dockerfile deployment.</objective>
  <architecture_rules>
    <rule>Hint reveals must be per-player; deduplicate team hint totals by (puzzleId, hintTier).</rule>
    <rule>Switching tabs or muting must never count as AFK.</rule>
  </architecture_rules>
  <target_files>
    <file path="Dockerfile" action="create" />
    <file path="scenarios/sector8.js" action="modify" />
    <file path="locales/en.json" action="modify" />
    <file path="server.js" action="modify" />
    <file path="public/puzzles.js" action="modify" />
    <file path="public/app.js" action="modify" />
    <file path="test/server-sync.test.mjs" action="modify" />
  </target_files>
</agent_context>
```

## 3. The Reality Check (Context)

| Constraint Type | Limit / Rule |
|---|---|
| Performance | 30–60 FPS on integrated-GPU laptops with `devicePixelRatio <= 1.5` and 18 avatars visible. |

## Existing Surfaces

- **Surface:** `EPIC-001` & `EPIC-002` codebase — to be extended after M2.

## Prior work

- none found

## Why not simpler?

- **Smallest existing surface that could carry this epic:** `EPIC-002` runtime.
- **Why isn't extension / parameterization / config sufficient?** Adds finale sync-ready timer with AFK prompt, per-player hint tracking, and container packaging.

## 4. Technical Grounding (The "Shadow Spec")

**Affected Files:**
- `Dockerfile`, `scenarios/sector8.js`, `locales/en.json`, `server.js`, `public/{world.js,puzzles.js,app.js}`, `test/server-sync.test.mjs`.

**Data Changes:**
- Add `airlock` room, `hintsRevealed` per player + deduplicated team set, `afkPrompt` state, and `play_again` non-destructive room invite.

## Testing Strategy

- **What "working" means:** Complete 4-room run on Meet/Zoom with 18 players, hint deduplication verified, AFK prompt verified, container starts on `PORT=3000`.
- **Oracle:** Automated `node --test`, `docker build` smoke test, live playtest.
- **Known-positive case:** All active players ready for 2s opens exit.
- **Known-negative case:** Participant leaving/unreadying cancels pending 2s countdown.
- **Baseline:** M2 (`EPIC-002`).
- **Release gate:** `npm test`, Docker smoke test, full live playtest.
- **Regression guard:** `npm test`.

| Level | What it proves | Where the tests live | Who runs them, when |
|---|---|---|---|
| Unit | Hint tiers and Room 4 recall locale keys | `test/scenario.test.mjs` | `npm test` |
| Integration | 2s airlock countdown cancel/reset, hint dedup, AFK away/return | `test/server-sync.test.mjs` | `npm test` |
| Real-host end-to-end | Full 4-room browser playtest + Docker check | Browser E2E + container run | Before release |

### User journeys

| Journey | Actor | Path (trigger → steps → end) | Observable end state | Walked by |
|---|---|---|---|---|
| M3 Full 4-Room Adventure | Remote team (2–18) | Lobby → Rooms 1–4 → Debrief → Play Again | Shared debrief with splits, deduplicated hints, new round invite works | Live playtest + E2E |

---

## ClearGate Ambiguity Gate (🟢 / 🟡 / 🔴)
**Current Status: 🟡 Medium Ambiguity**

- [ ] `approved: true` is set in the YAML frontmatter.
- [x] The `<agent_context>` block is complete and validated.
- [x] §4 Technical Grounding lists real target paths.
- [ ] §6 AI Interrogation Loop is resolved.
- [x] 0 "TBDs" exist in the document.
- [x] Existing Surfaces cited.
- [x] Why not simpler? answered.
- [x] Testing Strategy completed.
