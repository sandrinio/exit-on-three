---
epic_id: EPIC-002
parent_ref: null
parent_cleargate_id: null
sprint_cleargate_id: null
carry_over: false
status: Draft
approved: false
ambiguity: 🟡 Medium
context_source: PRD_3D_Team_Escape.md (Draft v1.2)
owner: sandrinio
target_date: 2027-01-05
created_at: 2026-12-28T20:19:00+04:00
updated_at: 2026-12-28T20:19:00+04:00
source: local-authored
stamp_error: no ledger rows for work_item_id EPIC-002
draft_tokens:
  input: null
  output: null
  cache_creation: null
  cache_read: null
  model: null
  last_stamp: 2026-12-28T16:19:51Z
  sessions: []
cached_gate_result:
  pass: false
  failing_criteria:
    - id: parent-approved
      detail: "OR-group failed — all alternatives failed: parent-approved-proposal / parent-approved-initiative: parent_ref is unset and no parent-approval waiver is recorded. Either set parent_ref to the parent work-item id (e.g. \"INITIATIVE-002\") or to a path relative to this file, or record the waiver as proposal_gate_waiver with approved_by + approved_at (top-level approved_by + approved_at also count)"
    - id: interrogation-resolved
      detail: 1 occurrence at §6
    - id: testing-strategy-complete
      detail: "testing-strategy-complete: level row \"Contract\" is missing"
  last_gate_check: 2026-12-28T16:19:52Z
  transition: ready-for-decomposition
---

# EPIC-002: Parallel Core & Resilient Attendance (M2)

## Summary

Once the M1 vertical slice proves fun, teams need the full parallel middle act so up to 18 players can contribute simultaneously without crowding or getting stalled by attendance changes. This epic adds Room 2 parallel panels, all four independent stations in Room 3 (The Server Core) plus the Central Core Console, live station progress tracking, late-joiner balancing, empty-wing crossing, and graceful step-away/return controls.

## 1. Problem & Value

**Why are we doing this?**
Scale the experience cleanly from 2–5 players up to 18 players on one call while handling real-world meetings (late arrivals, brief disconnects, people stepping away).

**Success Metrics (North Star):**
- Metric 1: All four Room 3 stations support simultaneous collaborative input without silent overwrites.
- Metric 2: Automated tests pass for `N = 2..18`, late arrivals, step-away/return, and empty-wing transfer.

## 2. Scope Boundaries

**IN-SCOPE (Build This)**
- [ ] Room 2 parallel inspection panels using static geometry so larger wings stay engaged
- [ ] Room 3 (The Server Core): Station 1 (Power Routing), Station 2 (Timeline), Station 3 (Waveform Matching), Station 4 (Latching Plate Logic Grid)
- [ ] Central Core Console (4-slot unlock + final confirm) opening the door to Room 4
- [ ] Live station occupancy & progress board (shows who is at each station and what remains)
- [ ] Late-joiner balancing (admit to smaller lab during Room 2), step-away / return button, pause if `< 2` connected players
- [ ] Temporary HUD "Cross to Lab A/B" button if one observation lab becomes empty

**OUT-OF-SCOPE (Do NOT Build This)**
- Room 4 Airlock finale, progressive hints, and deployment hardening — deferred to `EPIC-003`

## 5. Acceptance Criteria

```gherkin
Feature: Parallel Core & Resilient Attendance (M2)
  Scenario: Complete all four Room 3 stations and unlock Core Console
    Given the team has reunited in Room 3 (The Server Core)
    When all four independent stations are solved
    Then the Central Core Console unlocks and opens the exit toward Room 4

  Scenario: Empty lab allows teammate to cross
    Given a player disconnects from Lab B and Lab B becomes empty
    When the grace period expires
    Then players in Lab A see a temporary Cross to Lab B control and can complete both sides
```

## 6. AI Interrogation Loop (Human Input Required)
- **AI Question:** "Should Room 3 floor-plate grid tiles stay permanently latched once correctly stepped on, or allow toggling off?"
- **Human Answer:** Unresolved — confirm toggle-latch vs. lock-on-solve behavior before starting M2.

## Stories

Not decomposed yet.

---

## For the agents

## 0. AI Coding Agent Handoff

```xml
<agent_context>
  <objective>Extend M1 server and Three.js world with Room 3 parallel stations, Central Core Console, and resilient attendance handling.</objective>
  <architecture_rules>
    <rule>Keep room geometry static regardless of N; achieve scaling via parallel sub-tasks.</rule>
    <rule>All station drafts must live-sync collaboratively across viewers.</rule>
  </architecture_rules>
  <target_files>
    <file path="scenarios/sector8.js" action="modify" />
    <file path="locales/en.json" action="modify" />
    <file path="server.js" action="modify" />
    <file path="public/world.js" action="modify" />
    <file path="public/puzzles.js" action="modify" />
    <file path="test/server-sync.test.mjs" action="modify" />
  </target_files>
</agent_context>
```

## 3. The Reality Check (Context)

| Constraint Type | Limit / Rule |
|---|---|
| Scalability | Static geometry supporting 18 players across 4 stations (`5, 5, 4, 4` parallel interactions). |

## Existing Surfaces

- **Surface:** `EPIC-001` targets (`scenarios/sector8.js`, `server.js`, `public/world.js`, `public/puzzles.js`) — to be extended after M1 is built.

## Prior work

- none found

## Why not simpler?

- **Smallest existing surface that could carry this epic:** `EPIC-001` server/scenario architecture.
- **Why isn't extension / parameterization / config sufficient?** Room 3 introduces four new typed puzzle primitives (`path_grid`, `sequence`, `waveform`, `plate_grid`) beyond M1's `keypad` and `toggle_matrix`.

## 4. Technical Grounding (The "Shadow Spec")

**Affected Files:**
- `scenarios/sector8.js`, `locales/en.json`, `server.js`, `public/world.js`, `public/puzzles.js`, `test/scenario.test.mjs`, `test/server-sync.test.mjs`.

**Data Changes:**
- Add `core` room, 4 station state records, latching tile flags, `away` player flag, and empty-wing transfer action.

## Testing Strategy

- **What "working" means:** 3, 5, and 18 simulated clients complete Rooms 1–3 with attendance churn; live browser check confirms all four stations and Core Console work cleanly.
- **Oracle:** Automated `node --test` assertions plus live playtest.
- **Known-positive case:** All 4 stations solved unlocks Central Core Console.
- **Known-negative case:** Attempting Core Console with `< 4` solved stations is rejected.
- **Baseline:** M1 (`EPIC-001`).
- **Release gate:** `npm test` + multi-tab browser test of Room 3.
- **Regression guard:** `npm test`.

| Level | What it proves | Where the tests live | Who runs them, when |
|---|---|---|---|
| Unit | Room 3 clue/solution/locale integrity | `test/scenario.test.mjs` | `npm test` |
| Integration | Attendance churn, empty-wing cross, station sync | `test/server-sync.test.mjs` | `npm test` |
| Real-host end-to-end | Room 3 stations playable in browser | Browser E2E | Before closing EPIC-002 |

### User journeys

| Journey | Actor | Path (trigger → steps → end) | Observable end state | Walked by |
|---|---|---|---|---|
| M2 Core Escape | Team (2–18) | Reunite → solve 4 stations → Core Console | Exit door opens toward Room 4 | Browser E2E + automated tests |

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
