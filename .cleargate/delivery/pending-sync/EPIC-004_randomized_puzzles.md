---
epic_id: EPIC-004
parent_ref: null
parent_cleargate_id: null
sprint_cleargate_id: null
carry_over: false
status: Completed
approved: true
approved_by: user
approved_at: 2026-12-28T21:22:08+04:00
ambiguity: 🟢 Low
context_source: User-approved roadmap + verified Sector 8 codebase
owner: sandrinio
target_date: 2027-01-10
created_at: 2026-12-28T20:53:00+04:00
updated_at: 2026-12-28T20:53:00+04:00
source: local-authored
cached_gate_result:
  pass: false
  failing_criteria:
    - id: testing-strategy-complete
      detail: "testing-strategy-complete: level row \"Contract\" is missing"
  last_gate_check: 2026-12-28T17:25:17Z
  transition: ready-for-decomposition
stamp_error: no ledger rows for work_item_id EPIC-004
draft_tokens:
  input: null
  output: null
  cache_creation: null
  cache_read: null
  model: null
  last_stamp: 2026-12-28T17:27:11Z
  sessions: []
---

# EPIC-004: Randomized Seeded Puzzles Every Round

## Summary

Right now, every round of *Sector 8: Lockdown* uses the same fixed PINs, switch patterns, power grids, waveform targets, and quiz answers, so replaying loses its surprise. This epic adds a deterministic seeded generator so every new room or Play Again creates fresh, guaranteed-solvable puzzles while keeping clues, boards, and hints perfectly synchronized with the generated solution. Teams can replay immediately or share a seed code for tournament/repeat comparison.

## 1. Problem & Value

**Why are we doing this?**
Replaying a team escape room with memorized answers kills replayability after one session.

**Success Metrics (North Star):**
- Metric 1: Two consecutive rounds generate distinct solutions across all active puzzle types while remaining 100% solvable from in-room clues.
- Metric 2: Property tests across 200 random seeds pass `validatePathGrid`, clue-to-solution parity, and locale template checks with 0 failures.

## 2. Scope Boundaries

**IN-SCOPE (Build This)**
- [ ] Deterministic PRNG helper and `createSeededScenario(difficulty, seed)` in `scenarios/sector8.js`
- [ ] Fresh random generation for Intake visitor arrival times & badge PINs (including revoked badge on Hard)
- [ ] Fresh Lab A/B override switch patterns (with Hard inversion rule preserved automatically)
- [ ] Fresh Core power-grid hazard/relay layouts guaranteed solvable by `validatePathGrid`
- [ ] Fresh Core waveform targets (`freq`, `amp`, `phase`), timeline event orders, quiz arithmetic values, and Room Seal orders
- [ ] Dynamic clue-board `<canvas>` signage and modal body interpolation driven by the active seed
- [ ] Display the round `seed` in Debrief and rotate seed on `play_again` / `back_to_lobby`

**OUT-OF-SCOPE (Do NOT Build This)**
- Custom user-authored puzzle editor or external database persistence
- Changing core room geometry or 3D layout per seed

## 5. Acceptance Criteria

```gherkin
Feature: Randomized Seeded Puzzles Every Round
  Scenario: Two consecutive rounds produce distinct solvable solutions
    Given a room completes a round and triggers Play Again
    When the server assigns a new random seed
    Then generated puzzle solutions differ from the prior round and match the displayed in-room clues and signage

  Scenario: Same seed reproduces identical scenario deterministically
    Given createSeededScenario("medium", "SEED42") is called twice
    When comparing generated clues, puzzles, and solutions
    Then both outputs are deeply identical

  Scenario: Error — unsolvable power grid cannot be emitted
    Given the generator constructs a Core power grid on Medium or Hard
    When verifying the layout with validatePathGrid
    Then at least one valid orthogonal path from start to end (passing through relay on Hard) exists
```

## 6. AI Interrogation Loop (Human Input Required)
- **AI Question:** "Should the Lobby expose an optional Seed input so two different teams can race the exact same puzzle set, or keep seeds internal (shown only in Debrief)?"
- **Human Answer:** Resolved — include an optional **Seed** input + Apply/Randomize controls in the Lobby for team races, and display the round seed in Debrief.

## Stories

Not decomposed yet.

---

## For the agents

## 0. AI Coding Agent Handoff

```xml
<agent_context>
  <objective>Add deterministic seeded puzzle generation to scenarios/sector8.js and wire dynamic seed-aware clue rendering through server.js, world.js, and puzzles.js.</objective>
  <architecture_rules>
    <rule>Never emit a solution without regenerating its matching clue text, signLines, and hint values from the same seed.</rule>
    <rule>Reuse validatePathGrid() to prove every generated power grid is solvable.</rule>
    <rule>Keep client and server deterministic: server sends only room.seed (never precomputed solutions unless already implicit in public client bundle).</rule>
  </architecture_rules>
  <target_files>
    <file path="scenarios/sector8.js" action="modify" />
    <file path="locales/en.json" action="modify" />
    <file path="server.js" action="modify" />
    <file path="public/world.js" action="modify" />
    <file path="public/puzzles.js" action="modify" />
    <file path="public/app.js" action="modify" />
    <file path="test/scenario.test.mjs" action="modify" />
    <file path="test/server-sync.test.mjs" action="modify" />
  </target_files>
</agent_context>
```

## 3. The Reality Check (Context)

| Constraint Type | Limit / Rule |
|---|---|
| Reliability | 100% of generated seeds (checked across 200+ seeds in `test/scenario.test.mjs`) must produce solvable puzzles and matching clue text. |
| Security | Seeded scenarios must still never break server-side wing/room authority or leak hints to other players. |

## Existing Surfaces

- **Surface:** `scenarios/sector8.js:136` (`getScenario`), `scenarios/sector8.js:581` (`validatePathGrid`), `server.js:62` (`createScenarioProgress`), `server.js:129` (`serializeRoomFor`), `public/world.js:105` (`createWorld`), `public/puzzles.js:36` (`createPuzzleUI`)
- **Coverage of this epic's scope:** ≥80% extension — existing scenario factory and dynamic signage builder already isolate puzzle definitions from rendering.

## Prior work

- [[EPIC-001]] — initial fixed M1 Sector 8 puzzles
- [[EPIC-002]] — parallel Core M2 scope

## Why not simpler?

- **Smallest existing surface that could carry this epic:** `scenarios/sector8.js:136` (`getScenario`).
- **Why isn't extension / parameterization / config sufficient?** Hardcoded presets require hand-authoring dozens of static variants that still leak answers after a few games and risk clue-to-solution drift. A small deterministic PRNG generator inside `getScenario(difficulty, seed)` produces unlimited, verified rounds with zero maintenance.

## 4. Technical Grounding (The "Shadow Spec")

**Affected Files:**
- `scenarios/sector8.js` — add deterministic PRNG and `seed` parameter to `getScenario(difficulty, seed)`.
- `locales/en.json` — convert static clue/hint answer strings to template placeholders (`{pin}`, `{freq}`, `{amp}`, `{phase}`, etc.).
- `server.js` — generate `room.seed`, rotate on `play_again` / `back_to_lobby`, include `seed` in `serializeRoomFor`.
- `public/world.js` — rebuild `<canvas>` clue signage whenever `state.seed` changes.
- `public/puzzles.js` & `public/app.js` — interpolate dynamic clue/hint templates and display `seed` in Debrief.
- `test/scenario.test.mjs` & `test/server-sync.test.mjs` — add 200-seed property tests and Play Again rotation assertions.

**Data Changes:**
- `Room.seed`: short alphanumeric seed string regenerated on room creation and `play_again`.

## Testing Strategy

- **What "working" means:** Playing two rounds back-to-back in a browser yields different PINs, switch patterns, grids, waveforms, and seal orders, and every generated clue board matches the accepted answer.
- **Oracle:** Automated 200-seed solver test deriving answers purely from the generated clue data and submitting them via `validatePuzzleAnswer` / `validatePathGrid`.
- **Known-positive case:** Two calls with identical seed match identically; Play Again rotates seed and changes solutions.
- **Known-negative case:** Submitting the old round's PIN after Play Again is rejected.
- **Baseline:** Fixed solutions in `scenarios/sector8.js` (`421985` / `851942`).
- **Release gate:** `npm test` (including 200-seed sweep) + live browser check confirming dynamic signage updates after Play Again.
- **Regression guard:** `test/scenario.test.mjs` seed sweep runs on every `npm test`.

| Level | What it proves | Where the tests live | Who runs them, when |
|---|---|---|---|
| Unit | Determinism, clue-solution parity, grid solvability across 200 seeds | `test/scenario.test.mjs` | `npm test` |
| Integration | Seed rotation on Play Again, old PIN rejected, dynamic state sync | `test/server-sync.test.mjs` | `npm test` |
| Real-host end-to-end | Browser displays generated sign boards matching solved round | Live browser check | Before closing EPIC-004 |

### User journeys

| Journey | Actor | Path (trigger → steps → end) | Observable end state | Walked by |
|---|---|---|---|---|
| Fresh Replay Round | Alice & Bob | Finish Round 1 → click Play Again → inspect Intake boards → solve new PIN | New seed shown, new board values match new solution, old PIN fails | Browser E2E + `server-sync.test.mjs` |

---

## ClearGate Ambiguity Gate (🟢 / 🟡 / 🔴)
**Current Status: 🟢 Low Ambiguity**

- [x] `approved: true` is set in the YAML frontmatter.
- [x] The `<agent_context>` block is complete and validated.
- [x] §4 Technical Grounding contains 100% real, verified file paths.
- [x] §6 AI Interrogation Loop is resolved.
- [x] 0 "TBDs" exist in the document.
- [x] Existing Surfaces cites real source-tree paths with line numbers.
- [x] Why not simpler? has both sub-bullets answered.
- [x] Testing Strategy includes user journeys and real-host proof.
