---
epic_id: EPIC-006
parent_ref: null
parent_cleargate_id: null
sprint_cleargate_id: null
carry_over: false
status: Draft
approved: false
ambiguity: 🟡 Medium
context_source: User-approved roadmap + verified Sector 8 codebase
owner: sandrinio
target_date: 2027-01-13
created_at: 2026-12-28T20:53:00+04:00
updated_at: 2026-12-28T20:53:00+04:00
source: local-authored
stamp_error: no ledger rows for work_item_id EPIC-006
draft_tokens:
  input: null
  output: null
  cache_creation: null
  cache_read: null
  model: null
  last_stamp: 2026-12-28T16:54:09Z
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
  last_gate_check: 2026-12-28T16:54:09Z
  transition: ready-for-decomposition
---

# EPIC-006: Avatar Emotes & Live Station Presence

## Summary

On a busy 10–18 person call, players love reacting visually without talking over each other, and they need to see at a glance who is already looking at a terminal. This epic adds floating 3D reaction bubbles (`👋 👍 🎉 🤔 ⚡`) above avatars, a subtle walking bob animation, and live "at terminal" presence indicators on both 3D nameplates and the right-hand station dock.

## 1. Problem & Value

**Why are we doing this?**
Boost team personality and silent coordination so muted colleagues can celebrate, ask for help, or signal what station they are working on without speaking.

**Success Metrics (North Star):**
- Metric 1: Pressing `1–5` or clicking an emote button spawns a floating bubble above the player's avatar visible to all peers (including across the glass wall).
- Metric 2: Opening any puzzle modal broadcasts live station presence to the roster, station dock, and 3D nameplate, clearing automatically when closed or disconnected.

## 2. Scope Boundaries

**IN-SCOPE (Build This)**
- [ ] Rate-limited `emote` WebSocket message (`wave`, `thumbs_up`, `celebrate`, `thinking`, `hurry`) mapped to keys `1–5` and compact HUD bar
- [ ] Floating 3D sprite bubble (`depthTest: false`, fades smoothly after 3 seconds) visible through the glass wall
- [ ] Subtle vertical walking-bob animation on moving remote avatars
- [ ] Rate-limited `focus_station` WebSocket event sent when opening/closing a puzzle or clue modal
- [ ] Live presence badges showing active viewers on `#station-list` buttons and a tiny icon on 3D avatar nameplates

**OUT-OF-SCOPE (Do NOT Build This)**
- Freeform chat/text inside 3D speech bubbles (use existing Note system in Clue Drawer)
- Custom avatar skins or persistent profile cosmetics

## 5. Acceptance Criteria

```gherkin
Feature: Avatar Emotes & Live Station Presence
  Scenario: Trigger emote visible across the glass wall
    Given Alice is in Lab A and Bob is in Lab B
    When Alice triggers the wave emote (key 1 or HUD button)
    Then Bob sees a floating 👋 bubble above Alice's avatar for 3 seconds

  Scenario: Live station presence updates when opening and closing a puzzle
    Given Alice and Bob are in the Server Core
    When Alice opens the Power Grid modal
    Then Bob sees Alice's symbol/name badge on the Power Grid dock button and her avatar shows an active terminal indicator
    And when Alice closes the modal or disconnects, the indicator clears

  Scenario: Error — emote spam is rate-limited
    Given a player sends 5 emotes within 300ms
    When the server checks the per-player emote cooldown
    Then excess emotes are throttled cleanly without flooding peers
```

## 6. AI Interrogation Loop (Human Input Required)
- **AI Question:** "Which emote set and shortcut binding do you prefer: number keys `1–5` while no modal is open (`👋 👍 🎉 🤔 ⚡`), or a single radial/popover menu?"
- **Human Answer:** Unresolved — confirm preferred trigger and exact 5-emote set.

## Stories

Not decomposed yet.

---

## For the agents

## 0. AI Coding Agent Handoff

```xml
<agent_context>
  <objective>Add rate-limited 3D avatar emotes, walking bob animation, and live terminal-presence badges across server.js, world.js, puzzles.js, and app.js.</objective>
  <architecture_rules>
    <rule>Keep emote sprites lightweight (cached canvas textures per emote ID, zero external assets).</rule>
    <rule>Reuse existing rate-limit pattern from ping_3d in server.js.</rule>
    <rule>Clear focus_station presence automatically on modal close, room transition, and socket disconnect.</rule>
  </architecture_rules>
  <target_files>
    <file path="server.js" action="modify" />
    <file path="public/world.js" action="modify" />
    <file path="public/puzzles.js" action="modify" />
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
| Performance | Cache one `CanvasTexture` per emote ID so 18 concurrent emotes add minimal GPU memory/draw overhead. |
| Security | Allowlist emote IDs server-side; throttle to 1 emote per 750ms per player. |

## Existing Surfaces

- **Surface:** `server.js:129` (`serializeRoomFor`), `public/world.js:105` (`createWorld`), `public/puzzles.js:36` (`createPuzzleUI`), `public/app.js:221` (`renderStationDock`)
- **Coverage of this epic's scope:** ≥80% extension — avatar groups, depth-free sprites (used for nameplates/pings), and station dock already exist.

## Prior work

- [[EPIC-001]] — pass-through avatars and 3D pings

## Why not simpler?

- **Smallest existing surface that could carry this epic:** `public/world.js` avatar + sprite pipeline and `server.js` room broadcast.
- **Why isn't extension / parameterization / config sufficient?** Current avatars are static capsules with no reaction channel or indicator of who is viewing which station, forcing teammates to ask out loud on calls.

## 4. Technical Grounding (The "Shadow Spec")

**Affected Files:**
- `server.js` — handle `emote` (rate-limited, broadcast) and `focus_station` (stored per player, cleared on disconnect/room move).
- `public/world.js` — cached emote textures, floating bubble animation, walking bob when pose deltas exceed threshold, nameplate terminal dot.
- `public/puzzles.js` — emit `focus_station` on modal open/close.
- `public/app.js`, `public/index.html`, `public/style.css` — compact emote bar + dock presence avatars.
- `test/server-sync.test.mjs` — emote allowlist/cooldown + focus_station clearing tests.

**Data Changes:**
- `Player.focusedStation`: `string | null`.
- Transient `emote` broadcast payload `{ playerId, emoteId, expiresAt }`.

## Testing Strategy

- **What "working" means:** Triggering an emote in Tab 1 floats the emoji above that avatar in Tab 2; opening a station modal displays the player's badge on that station button in Tab 2.
- **Oracle:** Automated WS tests + visual inspection in two browser tabs.
- **Known-positive case:** Valid `emote` broadcasts to peers; `focus_station` updates and clears cleanly.
- **Known-negative case:** Unknown `emoteId` ignored; rapid burst throttled.
- **Baseline:** No emotes or focus indicators exist currently.
- **Release gate:** `npm test` + live two-tab browser verification.
- **Regression guard:** `test/server-sync.test.mjs`.

| Level | What it proves | Where the tests live | Who runs them, when |
|---|---|---|---|
| Unit | Emote allowlist constant matches UI bar | `test/scenario.test.mjs` | `npm test` |
| Integration | Cooldown enforcement, focus_station broadcast & disconnect clear | `test/server-sync.test.mjs` | `npm test` |
| Real-host end-to-end | Floating bubble visible through glass & dock badge updates | Live browser E2E | Before closing EPIC-006 |

### User journeys

| Journey | Actor | Path (trigger → steps → end) | Observable end state | Walked by |
|---|---|---|---|---|
| Silent Reaction & Presence | Alice & Bob | Alice opens Power Grid → Bob sees badge → Alice presses `1` | Bob sees badge clear on close and 👋 float above Alice | Browser E2E |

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
