---
epic_id: EPIC-007
parent_ref: null
parent_cleargate_id: null
sprint_cleargate_id: null
carry_over: false
status: Draft
approved: false
ambiguity: 🟡 Medium
context_source: User-approved roadmap + PRD_3D_Team_Escape.md v1.2 Principle 6 (Reusable adventures)
owner: sandrinio
target_date: 2027-01-19
created_at: 2026-12-28T20:53:00+04:00
updated_at: 2026-12-28T20:53:00+04:00
source: local-authored
stamp_error: no ledger rows for work_item_id EPIC-007
draft_tokens:
  input: null
  output: null
  cache_creation: null
  cache_read: null
  model: null
  last_stamp: 2026-12-28T16:54:11Z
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
  last_gate_check: 2026-12-28T16:54:11Z
  transition: ready-for-decomposition
---

# EPIC-007: Second Adventure Scenario (*Abyssal-4: Deep Sea Station*)

## Summary

Exit on Three's vision promises reusable adventures driven by data files rather than hardcoded rooms. This epic extracts a clean scenario registry, adds an Adventure selector to the Lobby, and ships a second complete 4-room adventure (*Abyssal-4: Deep Sea Station*) with its own color palette, theme, clues, and puzzles reusing the exact same puzzle engine and server. Teams who finish *Sector 8* can immediately play a brand-new setting.

## 1. Problem & Value

**Why are we doing this?**
Prove that the architecture truly supports multiple adventures and give recurring teams a second escape room with a completely different atmosphere.

**Success Metrics (North Star):**
- Metric 1: Switching adventures in the Lobby updates room palette, signage, clues, and puzzles live for all players with zero server changes per theme.
- Metric 2: *Abyssal-4* is playable end-to-end across all 3 difficulties (`easy`, `medium`, `hard`) and passes the same automated solvability suite as *Sector 8*.

## 2. Scope Boundaries

**IN-SCOPE (Build This)**
- [ ] `scenarios/registry.js` exposing `SCENARIOS` map (`sector8`, `abyssal4`) and unified helper interface
- [ ] Refactor `server.js`, `public/world.js`, `public/puzzles.js`, and `public/app.js` to read active scenario metadata via registry instead of direct `sector8.js` imports
- [ ] New `scenarios/abyssal4.js` (4 deep-sea rooms: *Docking Bay*, *Hydro-Lock A/B across viewport*, *Ballast Core*, *Escape Submersible*) with unique accent colors, clue stories, and solutions
- [ ] Lobby **Adventure** picker synced live in real time alongside Difficulty
- [ ] Corresponding locale entries added to `locales/en.json`

**OUT-OF-SCOPE (Do NOT Build This)**
- Third-party scenario upload UI or custom 3D `.glb` mesh imports
- Breaking existing *Sector 8* room layouts or solutions

## 5. Acceptance Criteria

```gherkin
Feature: Second Adventure Scenario
  Scenario: Select Abyssal-4 in Lobby and sync across clients
    Given Alice and Bob are in the Lobby
    When Alice selects "Abyssal-4: Deep Sea Station"
    Then Bob's Lobby updates live and starting the game loads the deep-sea rooms, colors, and clues

  Scenario: Complete Abyssal-4 end-to-end
    Given a team starts Abyssal-4 on Medium
    When they solve all 4 rooms using Abyssal-4 clues and launch the Escape Submersible
    Then the Debrief screen displays the Abyssal-4 title, splits, and stats

  Scenario: Error — unknown scenario ID is rejected
    Given a client sends set_scenario with an invalid ID
    When the server validates against scenarios/registry.js
    Then the request is ignored and room state remains unchanged
```

## 6. AI Interrogation Loop (Human Input Required)
- **AI Question:** "What theme do you want for the second adventure: *Abyssal-4: Deep Sea Station* (recommended), *Orbital Airlock*, or *Museum Vault*?"
- **Human Answer:** Unresolved — confirm the preferred theme and whether all 3 difficulties (`easy`/`medium`/`hard`) should ship at once.

## Stories

Not decomposed yet.

---

## For the agents

## 0. AI Coding Agent Handoff

```xml
<agent_context>
  <objective>Decouple hardcoded sector8.js imports behind scenarios/registry.js and add a complete second adventure scenario playable across Easy/Medium/Hard.</objective>
  <architecture_rules>
    <rule>server.js, world.js, puzzles.js, and app.js must resolve scenario data via registry.getScenarioModule(id).</rule>
    <rule>Reuse existing puzzle primitives (keypad, toggle_matrix, path_grid, sequence_order, waveform_match, logic_quiz, symbol_recall, core_console).</rule>
    <rule>Keep all player-facing copy in locales/en.json.</rule>
  </architecture_rules>
  <target_files>
    <file path="scenarios/registry.js" action="create" />
    <file path="scenarios/abyssal4.js" action="create" />
    <file path="scenarios/sector8.js" action="modify" />
    <file path="locales/en.json" action="modify" />
    <file path="server.js" action="modify" />
    <file path="public/world.js" action="modify" />
    <file path="public/puzzles.js" action="modify" />
    <file path="public/app.js" action="modify" />
    <file path="public/index.html" action="modify" />
    <file path="test/scenario.test.mjs" action="modify" />
    <file path="test/server-sync.test.mjs" action="modify" />
  </target_files>
</agent_context>
```

## 3. The Reality Check (Context)

| Constraint Type | Limit / Rule |
|---|---|
| Reuse | Zero scenario-specific `if (id === 'abyssal4')` branches inside `server.js` or `puzzles.js`. |

## Existing Surfaces

- **Surface:** `scenarios/sector8.js:136` (`getScenario`), `scenarios/sector8.js:646` (`getRoomInteractables`), `server.js:62` (`createScenarioProgress`), `public/world.js:105` (`createWorld`)
- **Coverage of this epic's scope:** ≥80% extension — puzzle types and locale-key separation already exist; only the module import needs a registry indirection.

## Prior work

- [[EPIC-001]] — initial *Sector 8* data-driven schema
- [[EPIC-004]] — seeded randomization (orthogonal; both compose cleanly)

## Why not simpler?

- **Smallest existing surface that could carry this epic:** `scenarios/sector8.js`.
- **Why isn't extension / parameterization / config sufficient?** Adding a second theme inside `sector8.js` would couple unrelated stories and violate Principle 6 (reusable scenario files). A tiny `scenarios/registry.js` cleanly enables any number of future adventures.

## 4. Technical Grounding (The "Shadow Spec")

**Affected Files:**
- `scenarios/registry.js` — maps `scenarioId` → scenario module & shared geometry helpers.
- `scenarios/abyssal4.js` — new 4-room adventure data file.
- `locales/en.json` — add `abyssal4.*` keys.
- `server.js` — add `set_scenario` lobby message; store `room.scenarioId`.
- `public/world.js` — rebuild shell palette & fog/lights when `state.scenarioId` changes.
- `public/app.js` / `public/index.html` — Adventure picker in Lobby waiting view.

**Data Changes:**
- `Room.scenarioId`: `'sector8' | 'abyssal4'` (default `'sector8'`).

## Testing Strategy

- **What "working" means:** Selecting *Abyssal-4* in Lobby swaps the 3D theme, room names, clues, and puzzle answers across both tabs and plays through to Debrief.
- **Oracle:** Generic scenario validation test iterating over every entry in `scenarios/registry.js`.
- **Known-positive case:** Both `sector8` and `abyssal4` pass locale, spawn, AABB, and full E2E checks.
- **Known-negative case:** Submitting Sector 8 answers inside Abyssal-4 is rejected; unknown `scenarioId` ignored.
- **Baseline:** Only `sector8` exists.
- **Release gate:** `npm test` + live browser E2E run on `abyssal4`.
- **Regression guard:** `test/scenario.test.mjs` loops over all registered scenarios.

| Level | What it proves | Where the tests live | Who runs them, when |
|---|---|---|---|
| Unit | Every registered scenario has valid locale keys, spawns, solutions | `test/scenario.test.mjs` | `npm test` |
| Integration | Lobby `set_scenario` sync and full Abyssal-4 run | `test/server-sync.test.mjs` | `npm test` |
| Real-host end-to-end | Visual theme switch and full Abyssal-4 browser escape | Live browser E2E | Before closing EPIC-007 |

### User journeys

| Journey | Actor | Path (trigger → steps → end) | Observable end state | Walked by |
|---|---|---|---|---|
| Switch & Escape Abyssal-4 | Alice & Bob | Lobby switch to Abyssal-4 → solve Rooms 1–4 → Escape | Both tabs show Abyssal-4 theme and Debrief | Browser E2E |

---

## ClearGate Ambiguity Gate (🟢 / 🟡 / 🔴)
**Current Status: 🟡 Medium Ambiguity**

- [ ] `approved: true` is set in the YAML frontmatter.
- [x] The `<agent_context>` block is complete and validated.
- [x] §4 Technical Grounding contains 100% real, verified file paths.
- [ ] §6 AI Interrogation Loop is resolved.
- [x] 0 "TBDs" exist in the document.
- [x] Existing Surfaces cites real source-tree paths with line numbers.
- [x] Why not simpler? has both sub-bullets answered.
- [x] Testing Strategy includes user journeys and real-host proof.
