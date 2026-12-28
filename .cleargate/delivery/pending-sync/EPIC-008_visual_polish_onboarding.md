---
epic_id: EPIC-008
parent_ref: null
parent_cleargate_id: null
sprint_cleargate_id: null
carry_over: false
status: Completed
approved: true
approved_by: user
approved_at: 2026-12-28T21:08:43+04:00
ambiguity: 🟢 Low
context_source: User-approved roadmap + PRD_3D_Team_Escape.md v1.2 + verified Sector 8 screenshots
owner: sandrinio
target_date: 2027-01-14
created_at: 2026-12-28T20:53:00+04:00
updated_at: 2026-12-28T20:53:00+04:00
source: local-authored
cached_gate_result:
  pass: false
  failing_criteria:
    - id: testing-strategy-complete
      detail: "testing-strategy-complete: level row \"Unit\" is missing"
  last_gate_check: 2026-12-28T17:11:15Z
  transition: ready-for-decomposition
stamp_error: no ledger rows for work_item_id EPIC-008
draft_tokens:
  input: null
  output: null
  cache_creation: null
  cache_read: null
  model: null
  last_stamp: 2026-12-28T17:13:11Z
  sessions: []
---

# EPIC-008: Visual Polish, Minimap & First-Timer Onboarding

## Summary

The current 3D rooms are readable but visually dark and spare, and a single person cannot try the game alone without opening two browser tabs. This epic brightens the facility with baked `<canvas>` floor tiles, directional wayfinding arrows, blinking server racks in the Core, a corner 2D minimap showing teammates, a 30-second interactive Lobby warm-up, and a one-click **Solo Practice** mode (with a button to hop between Lab A and Lab B).

## 1. Problem & Value

**Why are we doing this?**
Make first impressions memorable on corporate laptops, eliminate disorientation for non-gamers, and let hosts demo or preview the game solo in seconds.

**Success Metrics (North Star):**
- Metric 1: Sustains 30–60 FPS on integrated-GPU laptops with zero external textures/models (`devicePixelRatio <= 1.5`).
- Metric 2: A solo user can click **Solo Practice**, walk all 4 rooms, hop between Lab A and Lab B, and practice look/ping controls without a second tab.

## 2. Scope Boundaries

**IN-SCOPE (Build This)**
- [ ] Procedural `<canvas>` floor tile textures, subtle wall paneling, and painted floor directional wayfinding arrows in all 4 rooms
- [ ] Blinking server rack columns & indicator LEDs inside Room 3 (`core`)
- [ ] Brighter, better-balanced ambient + rim lighting and softer fog so dark laptop screens read clearly
- [ ] Compact corner 2D `<canvas>` minimap showing current room bounds, obstacles, stations, and colored teammate dots
- [ ] Interactive 30-second Lobby warm-up checklist (*"Drag to look"*, *"Move with WASD"*, *"Press Q to ping"*)
- [ ] **Solo Practice** mode in Lobby allowing 1 player to start immediately and toggle a HUD **Hop Lab A ↔ Lab B** button in Room 2

**OUT-OF-SCOPE (Do NOT Build This)**
- External 3D models (`.glb`/`.gltf`), HDR environment maps, or real-time shadow maps
- Changing competitive multiplayer start requirement (`>= 2` players stays default for normal rooms)

## 5. Acceptance Criteria

```gherkin
Feature: Visual Polish, Minimap & First-Timer Onboarding
  Scenario: Solo Practice allows 1 player to test all 4 rooms
    Given a user opens the Lobby
    When they click "Solo Practice"
    Then the game starts immediately with 1 player and shows a Hop Lab A ↔ Lab B button while in Room 2

  Scenario: 2D minimap tracks local player and teammates accurately
    Given two players move inside Intake or the Server Core
    When rendering the corner minimap
    Then both players' colored dots update smoothly inside the room bounds

  Scenario: Error — normal lobby room still requires 2+ players
    Given a standard room has only 1 connected player who clicks I'm Ready
    When Solo Practice is not enabled
    Then the game remains in Lobby waiting for a second player
```

## 6. AI Interrogation Loop (Human Input Required)
- **AI Question:** "Should the **Solo Practice** button also allow skipping ahead to any room (`Intake` / `Labs` / `Core` / `Airlock`) for quick host demos, or require playing through in order?"
- **Human Answer:** Resolved — include both **Hop Lab A ↔ Lab B** and solo-only **Jump to room** demo shortcuts (strictly rejected on normal multiplayer rooms).

## Stories

Not decomposed yet.

---

## For the agents

## 0. AI Coding Agent Handoff

```xml
<agent_context>
  <objective>Upgrade visual fidelity (baked canvas textures, wayfinding arrows, blinking Core racks, brighter lighting), add a corner 2D minimap, Lobby control warm-up, and Solo Practice mode.</objective>
  <architecture_rules>
    <rule>Zero external image/model downloads; generate all textures on offscreen &lt;canvas&gt; elements.</rule>
    <rule>Keep devicePixelRatio capped at 1.5 and avoid real-time shadow maps.</rule>
    <rule>Solo Practice must be flagged explicitly on room creation (never relax normal 2-player start rule).</rule>
  </architecture_rules>
  <target_files>
    <file path="server.js" action="modify" />
    <file path="public/world.js" action="modify" />
    <file path="public/app.js" action="modify" />
    <file path="public/index.html" action="modify" />
    <file path="public/style.css" action="modify" />
    <file path="test/server-sync.test.mjs" action="modify" />
  </target_files>
</agent_context>
```

## 3. The Reality Check (Context)

| Constraint Type | Limit / Rule |
|---|---|
| Performance | Maintain 30–60 FPS on integrated-GPU laptops; reuse repeating `<canvas>` textures with `THREE.RepeatWrapping`. |
| Asset Policy | 0 KB external asset fetches — strictly procedural textures and geometry. |

## Existing Surfaces

- **Surface:** `public/world.js:105` (`createWorld`), `server.js:129` (`serializeRoomFor`), `public/app.js:263` (`renderAll`), `public/index.html`
- **Coverage of this epic's scope:** ≥80% extension — room shells, lighting, obstacles, and avatar coordinates are already defined cleanly in `ROOMS`.

## Prior work

- [[EPIC-001]] — initial procedural Three.js world and lighting
- [[EPIC-003]] — 18-player GPU tuning goal

## Why not simpler?

- **Smallest existing surface that could carry this epic:** `public/world.js` room shell builder and `public/app.js` lobby entry.
- **Why isn't extension / parameterization / config sufficient?** Untextured flat boxes and dark fog make depth hard to judge in a windowed call layout, and requiring 2 tabs prevents effortless self-demos.

## 4. Technical Grounding (The "Shadow Spec")

**Affected Files:**
- `server.js` — `soloMode` flag on `create_room` + `solo_switch_lab` message (rejected unless `room.soloMode === true`).
- `public/world.js` — tiled floor/wall `<canvas>` textures, wayfinding arrows, blinking Core racks, brighter lights.
- `public/app.js`, `public/index.html`, `public/style.css` — 2D `<canvas>` minimap, Lobby warm-up chips, Solo Practice button & Lab hop control.
- `test/server-sync.test.mjs` — Solo Practice start/hop tests + normal room still blocks 1-player start.

**Data Changes:**
- `Room.soloMode`: boolean (default `false`).

## Testing Strategy

- **What "working" means:** Rooms look markedly brighter with tiled floors, wayfinding arrows, and blinking Core racks; minimap updates live; Solo Practice plays through Room 2 using the Lab hop button.
- **Oracle:** Visual inspection via browser screenshots + `server-sync.test.mjs` assertions.
- **Known-positive case:** Solo room starts with 1 player and permits `solo_switch_lab`.
- **Known-negative case:** Normal room rejects `solo_switch_lab` and refuses to start with 1 player.
- **Baseline:** Flat untextured geometry and 2-player-only start.
- **Release gate:** `npm test` + live browser screenshots of Intake, Labs, Core, and Airlock.
- **Regression guard:** `test/server-sync.test.mjs`.

| Level | What it proves | Where the tests live | Who runs them, when |
|---|---|---|---|
| Integration | Solo mode lifecycle and authority guard | `test/server-sync.test.mjs` | `npm test` |
| Real-host end-to-end | Brightened textures, minimap, warm-up checklist, Solo Lab hop | Live browser E2E + screenshots | Before closing EPIC-008 |

### User journeys

| Journey | Actor | Path (trigger → steps → end) | Observable end state | Walked by |
|---|---|---|---|---|
| Solo Demo Walkthrough | Solo Host | Click Solo Practice → check warm-up → solve Intake → Hop Lab A↔B → Core | Cleanly reaches Core/Debrief in 1 tab with minimap & new visuals | Browser E2E |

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
