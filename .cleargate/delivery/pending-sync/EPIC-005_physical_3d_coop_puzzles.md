---
epic_id: EPIC-005
parent_ref: null
parent_cleargate_id: null
sprint_cleargate_id: null
carry_over: false
status: Draft
approved: false
ambiguity: 🟡 Medium
context_source: User-approved roadmap + PRD_3D_Team_Escape.md v1.2 + verified Sector 8 codebase
owner: sandrinio
target_date: 2027-01-12
created_at: 2026-12-28T20:53:00+04:00
updated_at: 2026-12-28T20:53:00+04:00
source: local-authored
stamp_error: no ledger rows for work_item_id EPIC-005
draft_tokens:
  input: null
  output: null
  cache_creation: null
  cache_read: null
  model: null
  last_stamp: 2026-12-28T16:54:06Z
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
  last_gate_check: 2026-12-28T16:54:06Z
  transition: ready-for-decomposition
---

# EPIC-005: Physical 3D Co-op Puzzles

## Summary

Right now, players walk around in 3D to reach terminals, but solving happens mostly inside 2D popup modals. This epic adds two physical in-world co-op puzzles where moving your avatar and watching the 3D environment directly matter: a glowing latching floor-tile grid in the Server Core that players step on together, and a flashing color/symbol light-sequence monitor across the glass wall in Observation Labs. Teams get a stronger feeling of physically inhabiting the same escape room.

## 1. Problem & Value

**Why are we doing this?**
Make avatar movement and visual sightlines across the 3D room genuinely fun and essential to solving, not just a lobby before clicking UI cards.

**Success Metrics (North Star):**
- Metric 1: Stepping on floor tiles in `core` latches them server-side and updates every player's 3D view within 150ms.
- Metric 2: A player in Lab A can decode Lab B's flashing sequence monitor purely by looking through the glass wall (paired with text/symbol labels for colorblind accessibility).

## 2. Scope Boundaries

**IN-SCOPE (Build This)**
- [ ] In-world **Latching Floor-Tile Grid** (`3×3` / `4×4` glowing pads in Room 3 `core`) driven by server-validated avatar poses
- [ ] Symbol + color indicator on every floor tile (accessibility pairing) + audio chime on latch/unlatch
- [ ] Optional reset button beside the tile grid (and auto-complete into Core Console or bonus Core lock)
- [ ] In-world **Glass-Wall Light-Sequence Relay** in Observation Labs (`lab_a` triggers a looping 4-step symbol/color beacon visible through the glass; `lab_b` decodes & enters it, and vice versa)
- [ ] Replay trigger button so teams can watch the light sequence again at any time

**OUT-OF-SCOPE (Do NOT Build This)**
- Physics pushing/ragdolls or platforming jumps
- Color-only cues without matching symbol shapes/labels

## 5. Acceptance Criteria

```gherkin
Feature: Physical 3D Co-op Puzzles
  Scenario: Players step on latching floor tiles in the Server Core
    Given the team is in Room 3 (The Server Core)
    When players walk onto the required pattern of floor tiles
    Then each tile latches lit on the server, broadcasts to all clients, and solves the floor-grid lock

  Scenario: Observation Lab triggers light-sequence relay visible across glass
    Given players are split between Lab A and Lab B
    When a Lab A player triggers the sequence emitter
    Then the glowing symbol monitor facing Lab B plays a 4-step sequence visible through the glass wall

  Scenario: Error — wrong floor tile or cross-wing pose cannot trigger locked tiles
    Given a player stands outside the Core or steps on a non-target hazard tile
    When the server evaluates pose-to-tile overlap
    Then invalid wing poses are ignored and wrong tiles reset only that tile (or trigger clear error cue)
```

## 6. AI Interrogation Loop (Human Input Required)
- **AI Question:** "Should the Server Core floor-tile grid replace one of the existing 4 Core stations or become a 5th lock on the Central Core Console (requiring 5/5)?"
- **Human Answer:** Unresolved — confirm whether floor-tile grid is a 5th Core lock or replaces a station (also relates to EPIC-002's open question on latch-vs-toggle behavior).

## Stories

Not decomposed yet.

---

## For the agents

## 0. AI Coding Agent Handoff

```xml
<agent_context>
  <objective>Add server-authoritative latching 3D floor tiles in Room 3 (core) and a glass-wall light-sequence relay in Observation Labs (lab_a/lab_b).</objective>
  <architecture_rules>
    <rule>All floor-tile overlap detection runs on the server from clamped player poses (client visuals only reflect server state).</rule>
    <rule>Pair every color pulse with a distinct symbol glyph (● ▲ ◆ ■) for accessibility.</rule>
    <rule>Zero external assets; render glowing pads and flashing monitors with procedural Three.js + canvas textures.</rule>
  </architecture_rules>
  <target_files>
    <file path="scenarios/sector8.js" action="modify" />
    <file path="locales/en.json" action="modify" />
    <file path="server.js" action="modify" />
    <file path="public/world.js" action="modify" />
    <file path="public/audio.js" action="modify" />
    <file path="test/server-sync.test.mjs" action="modify" />
  </target_files>
</agent_context>
```

## 3. The Reality Check (Context)

| Constraint Type | Limit / Rule |
|---|---|
| Accessibility | Every light pulse and tile state must pair color with shape/symbol and visual feedback for muted/colorblind players. |
| Authority | Tile overlap is evaluated server-side during `pose` updates using `ROOMS.core` bounds. |

## Existing Surfaces

- **Surface:** `scenarios/sector8.js:136` (`getScenario`), `scenarios/sector8.js:619` (`clampToRoom`), `server.js:62` (`createScenarioProgress`), `public/world.js:105` (`createWorld`)
- **Coverage of this epic's scope:** Partial — pose relay, glass wall, and dynamic scenario objects already exist; new 3D pad meshes and timed sequence broadcasts are net-new additions.

## Prior work

- [[EPIC-001]] — glass bulkhead sightline and pose sync
- [[EPIC-002]] — original M2 floor-plate grid concept

## Why not simpler?

- **Smallest existing surface that could carry this epic:** `public/world.js:105` (`createWorld`) + `server.js` `pose` handler.
- **Why isn't extension / parameterization / config sufficient?** 2D `<dialog>` modals cannot deliver the physical sensation of watching coworkers walk across glowing tiles or flash signals across the glass wall. Extending `world.js` and `pose` evaluation keeps the change small and zero-build.

## 4. Technical Grounding (The "Shadow Spec")

**Affected Files:**
- `scenarios/sector8.js` — add `floor_tiles` coordinates/pattern and `light_relay` sequence specs.
- `locales/en.json` — add labels, prompts, and hint keys.
- `server.js` — evaluate pose overlap against `core` floor tiles; add `trigger_relay` WS handler and timed sequence broadcast.
- `public/world.js` — render glowing floor pads and glass-facing sequence monitors with crisp `<canvas>` symbol flashes.
- `public/audio.js` — subtle latch tone & relay pulse chimes.
- `test/server-sync.test.mjs` — pose-based tile latching and cross-glass relay tests.

**Data Changes:**
- `room.floorTiles`: `{ latched: boolean[], solved: boolean }`.
- `room.relays`: `{ lab_a: { playingUntil, step }, lab_b: { playingUntil, step } }`.

## Testing Strategy

- **What "working" means:** Two browser avatars walk onto floor pads in `core` and see them light up synchronously; triggering the glass-wall monitor flashes 4 readable symbol pulses visible through the glass.
- **Oracle:** Server unit/integration tests sending `pose` coordinates + live visual inspection in two browser tabs.
- **Known-positive case:** Walking onto all required tile coordinates latches them and solves the grid.
- **Known-negative case:** Pose outside `core` or on wrong wing cannot latch tiles.
- **Baseline:** Current `server.js` only relays poses without puzzle-triggering overlap.
- **Release gate:** `npm test` + live two-tab browser test verifying both 3D mechanics visually.
- **Regression guard:** `test/server-sync.test.mjs` pose-overlap assertions.

| Level | What it proves | Where the tests live | Who runs them, when |
|---|---|---|---|
| Unit | Tile bounds lie inside `core` and outside `core_pillar` | `test/scenario.test.mjs` | `npm test` |
| Integration | Server pose overlap latches tiles and triggers relay broadcast | `test/server-sync.test.mjs` | `npm test` |
| Real-host end-to-end | Tiles light up on walk; glass monitor readable across bulkhead | Live browser E2E | Before closing EPIC-005 |

### User journeys

| Journey | Actor | Path (trigger → steps → end) | Observable end state | Walked by |
|---|---|---|---|---|
| Step-On Tile Solve | Alice & Bob | Walk onto target Core pads → pads glow green → station solves | Both tabs show pads latched and Core station solved | Browser E2E + `server-sync.test.mjs` |
| Glass Light Relay | Alice (Lab A) & Bob (Lab B) | Alice triggers relay → Bob watches 4 flashes through glass → enters code | Lab B decodes sequence without opening Lab A clue modal | Browser E2E |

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
