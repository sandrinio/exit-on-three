---
epic_id: EPIC-001
parent_ref: null
parent_cleargate_id: null
sprint_cleargate_id: null
carry_over: false
status: Active
approved: true
approved_by: user
approved_at: 2026-12-28T20:16:50+04:00
ambiguity: 🟢 Low
context_source: PRD_3D_Team_Escape.md (Draft v1.2) + direct user approval (Option A)
owner: sandrinio
target_date: 2026-12-29
created_at: 2026-12-28T20:19:00+04:00
updated_at: 2026-12-28T20:19:00+04:00
source: local-authored
cached_gate_result:
  pass: false
  failing_criteria:
    - id: testing-strategy-complete
      detail: "testing-strategy-complete: level row \"Contract\" is missing"
  last_gate_check: 2026-12-28T16:19:50Z
  transition: ready-for-decomposition
stamp_error: no ledger rows for work_item_id EPIC-001
draft_tokens:
  input: null
  output: null
  cache_creation: null
  cache_read: null
  model: null
  last_stamp: 2026-12-28T16:22:51Z
  sessions: []
---

# EPIC-001: Playable Core & First Playtest (M1)

## Summary

Remote teams need a fast, zero-install way to test whether Exit on Three's core loop is fun on a single shared call. This epic delivers the playable M1 vertical slice: joining via link, exploring a shared 3D facility with trackpad-friendly controls, solving the Intake room together, splitting across a glass wall into Observation Labs A and B, exchanging clues and pings across the glass, and escaping with dual 8-second synchronized levers to reach a team debrief screen.

## 1. Problem & Value

**Why are we doing this?**
Validate the signature "across the glass" cooperative loop, trackpad ergonomics, and real-time browser synchronization as quickly as possible before investing in Rooms 3–4.

**Success Metrics (North Star):**
- Metric 1: 2–18 simulated clients stay synchronized with `ceil(N/2)` / `floor(N/2)` lab splits and 0 cross-wing authority leaks.
- Metric 2: A live 2-browser end-to-end session completes Lobby → Intake → Split Labs → Debrief with zero console errors and zero failed asset loads.

## 2. Scope Boundaries

**IN-SCOPE (Build This)**
- [ ] Zero-build Node.js ESM server (`express` + `ws`) with `/r/<code>` room routes, `/health`, idle room TTL, and protocol-level `ws.ping()`/`pong` heartbeat
- [ ] Vendored Three.js r170 (`three.module.js`, self-contained) procedural 3D world with `<canvas>` signage and translucent glass bulkhead
- [ ] Data-driven `scenarios/sector8.js` + `locales/en.json` shared between server and client (2D AABB walls, clues, puzzles, levers)
- [ ] Trackpad-friendly controls (WASD/Arrows, Click+Drag look with `>= 6px` threshold, `[L]` optional Pointer Lock, `[E]`/click interact, `[Q]`/Right-Click 3D ping, `[Tab]` Clue Drawer, `[U]` unstuck, `[M]` mute)
- [ ] Synced pass-through avatars (color + symbol + nameplate fading near camera), 6s 3D pings visible through glass, Clue Drawer with cross-glass sharing and rate-limited station notes
- [ ] Basic token-based reconnect (`localStorage` + `?session=<id>` `sessionStorage` override for multi-tab local testing)
- [ ] Live-synced collaborative puzzle modals (`keypad` and `toggle_matrix`) using native `<dialog>`
- [ ] Room 1 (Intake: Visitor Board, Badge Tray, Shift Clock → PIN `421985` → Blast Door 1 & split)
- [ ] Room 2 (Observation Labs A & B: cross-glass clues, opposite-wing 4-symbol toggle panels, 8s latched sync levers → M1 Debrief)
- [ ] Procedural WebAudio SFX (`public/audio.js`)
- [ ] Automated `node --test` suite + live 2-player browser E2E walkthrough

**OUT-OF-SCOPE (Do NOT Build This)**
- Room 3 (The Server Core: 4 stations + Central Core Console) — deferred to `EPIC-002`
- Room 4 (Escape Airlock recall + 2s personal ready + AFK timeout) — deferred to `EPIC-003`
- Progressive 3-tier hints, `Dockerfile`, and 18-player GPU profiling — deferred to `EPIC-003`
- Built-in voice/video, accounts, database persistence, external CDNs, or bundler/build step

## 5. Acceptance Criteria

```gherkin
Feature: Playable Core & First Playtest (M1)
  Scenario: Create room, join via invite link, and start with ready check
    Given Player A creates a room and receives a 6-character code
    When Player B joins via /r/<code> and both toggle ready
    Then the game transitions to playing in Room 1 (Intake)

  Scenario: Solve Room 1 and split across the glass wall
    Given two or more players are in Room 1 (Intake)
    When a player submits PIN "421985" on the Intake keypad
    Then Blast Door 1 opens and ceil(N/2) players move to Lab A and floor(N/2) move to Lab B

  Scenario: Relay clue across glass and escape via 8s synchronized levers
    Given players are split between Lab A and Lab B
    When each wing shares its clue, solves its opposite-wing override panel, and arms both levers within 8 seconds
    Then the glass bulkhead opens, clues merge, and the game enters escaped debrief with room splits

  Scenario: Error — wrong PIN and cross-wing actions are rejected
    Given a player is in Room 1 or Lab A
    When they submit PIN "000000" or attempt to submit Lab B's panel or lever
    Then the server rejects the action with an explicit error and does not alter state

  Scenario: Error — 19th player is rejected and reconnect restores identity
    Given a room has 18 connected players
    When a 19th client attempts to join, it is rejected
    And when an existing player reconnects with their token, their identity and wing are restored without duplicating attendance
```

## 6. AI Interrogation Loop (Human Input Required)
- **AI Question:** "Should the first fast build cover EPIC-001 (Intake → Split Labs → Debrief) or a thin 4-room skeleton?"
- **Human Answer:** Resolved — proceed with Option A (EPIC-001 vertical slice) without heavyweight sprints or story decomposition.
- **AI Question:** "How should Room 2 levers work on trackpads and across latency?"
- **Human Answer:** Resolved — 8-second latched arming window with visible countdown across the glass (PRD v1.2).

## Stories

Not decomposed — built directly per user instruction ("no sprints, epics only").

---

## For the agents

## 0. AI Coding Agent Handoff

```xml
<agent_context>
  <objective>Build and E2E-test the M1 zero-build Node.js + Three.js r170 vertical slice for Exit on Three (Lobby, Intake, Split Labs across glass, Debrief).</objective>
  <architecture_rules>
    <rule>Zero frontend bundler or external CDN; vendor both three.module.js and three.core.js (r170).</rule>
    <rule>Server owns game state, room/wing authority, AABB bounds clamping, and puzzle validation.</rule>
    <rule>All player-facing copy lives in locales/en.json, referenced by key from scenarios/sector8.js.</rule>
    <rule>Use native HTML &lt;dialog&gt; modals with showModal(), overscroll-behavior: contain, and closedby fallback.</rule>
  </architecture_rules>
  <target_files>
    <file path="package.json" action="create" />
    <file path="locales/en.json" action="create" />
    <file path="scenarios/sector8.js" action="create" />
    <file path="server.js" action="create" />
    <file path="public/index.html" action="create" />
    <file path="public/style.css" action="create" />
    <file path="public/audio.js" action="create" />
    <file path="public/net.js" action="create" />
    <file path="public/world.js" action="create" />
    <file path="public/puzzles.js" action="create" />
    <file path="public/app.js" action="create" />
    <file path="public/vendor/three.module.js" action="create" />
    <file path="public/vendor/three.core.js" action="create" />
    <file path="test/scenario.test.mjs" action="create" />
    <file path="test/server-sync.test.mjs" action="create" />
  </target_files>
</agent_context>
```

## 3. The Reality Check (Context)

| Constraint Type | Limit / Rule |
|---|---|
| Compatibility | Zero-build ESM (`node >= 22`, tested on `v25.9.0`), vendored Three.js r170 (no external network requests). |
| Security & Authority | Server clamps poses to current room/wing AABB, enforces wing ownership on Room 2 panels/levers, rate-limits pings/notes, and caps room occupancy at 18. |
| Browser Ergonomics | Trackpad Click+Drag `< 6px` = interact / `>= 6px` = look; WebSocket protocol ping/pong so background tabs do not disconnect. |

## Existing Surfaces

- **Surface:** `none — net-new` (repository previously contained only `README.md` and `PRD_3D_Team_Escape.md`).

## Prior work

- none found

## Why not simpler?

- **Smallest existing surface that could carry this epic:** none — net-new application required.
- **Why isn't extension / parameterization / config sufficient?** No runtime code exists yet; `express` + `ws` + vendored Three.js is the minimal stack satisfying PRD v1.2 with zero build step.

## 4. Technical Grounding (The "Shadow Spec")

**Affected Files:**
- `PRD_3D_Team_Escape.md` — updated to Draft v1.2.
- `package.json` — ESM package with `express` and `ws`.
- `locales/en.json` — English string table.
- `scenarios/sector8.js` — shared room AABBs, clues, puzzles, levers.
- `server.js` — Express static server, `/r/:code`, WS hub, authoritative puzzle engine.
- `public/{index.html,style.css,audio.js,net.js,world.js,puzzles.js,app.js}` — zero-build client.
- `public/vendor/{three.module.js,three.core.js}` — vendored Three.js r170.
- `test/{scenario.test.mjs,server-sync.test.mjs}` — automated verification.

**Data Changes:**
- In-memory `Map<roomCode, Room>` holding players, poses, clues, notes, pings, live puzzle drafts, door states, lever timers, and room splits.

## Testing Strategy

- **What "working" means:** Two real browser tabs join the same room, render the 3D facility with zero errors, solve Room 1, split across the glass wall, share clues/notes/pings across glass, solve both panels, arm both levers within 8s, and reach the Debrief screen.
- **Oracle:** Scenario math and server authority rules verified independently by `node --test`, plus visual/DOM inspection in two live browser tabs.
- **Known-positive case:** PIN `421985`, Lab A switches `[false, true, true, false]`, Lab B switches `[true, false, true, true]`, both levers armed within 8s.
- **Known-negative case:** PIN `000000`, Lab A player submitting Lab B panel/lever, 19th player joining full room.
- **Baseline:** No runnable code prior to this epic.
- **Release gate:** `npm test` 100% pass AND live 2-browser E2E walkthrough pass with zero console errors or 404s.
- **Regression guard:** `npm test` runs scenario integrity and `N=2..18` server sync tests.

| Level | What it proves | Where the tests live | Who runs them, when |
|---|---|---|---|
| Unit | Locale keys, puzzle math, spawn/AABB geometry | `test/scenario.test.mjs` | Developer / CI via `npm test` |
| Integration | WS protocol, N=2..18 splits, wing authority, levers, reconnect | `test/server-sync.test.mjs` | Developer / CI via `npm test` |
| Real-host end-to-end | Full 2-tab browser session with WebGL canvas, dialogs, pings, sharing | Live browser subagent against `PORT=3180 node server.js` | Before closing EPIC-001 |

### User journeys

| Journey | Actor | Path (trigger → steps → end) | Observable end state | Walked by |
|---|---|---|---|---|
| M1 Full Escape | Alice & Bob (2 tabs) | Create room → join `/r/<code>` → both Ready → inspect Intake clues → wrong PIN → `421985` → split labs → ping + share clue + note → solve panels → dual 8s levers → Debrief | Both tabs show Escaped Debrief with Room 1 & Room 2 splits, 0 errors | Browser E2E subagent |

---

## ClearGate Ambiguity Gate (🟢 / 🟡 / 🔴)
**Current Status: 🟢 Low Ambiguity**

- [x] `approved: true` is set in the YAML frontmatter.
- [x] The `<agent_context>` block is complete and validated.
- [x] §4 Technical Grounding contains 100% real, verified file paths (net-new targets listed explicitly).
- [x] §6 AI Interrogation Loop is resolved.
- [x] 0 "TBDs" exist in the document.
- [x] Existing Surfaces explicitly states "none — net-new."
- [x] Why not simpler? has both sub-bullets answered.
- [x] Testing Strategy answers how we test this, including user journeys and real-host proof.
