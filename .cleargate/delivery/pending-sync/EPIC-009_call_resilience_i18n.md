---
epic_id: EPIC-009
parent_ref: null
parent_cleargate_id: null
sprint_cleargate_id: null
carry_over: false
status: Draft
approved: false
ambiguity: 🟡 Medium
context_source: User-approved roadmap + PRD_3D_Team_Escape.md v1.2 §7 & §9
owner: sandrinio
target_date: 2027-01-17
created_at: 2026-12-28T20:53:00+04:00
updated_at: 2026-12-28T20:53:00+04:00
source: local-authored
cached_gate_result:
  pass: false
  failing_criteria:
    - id: parent-approved
      detail: "OR-group failed — all alternatives failed: parent-approved-proposal / parent-approved-initiative: parent_ref is unset and no parent-approval waiver is recorded. Either set parent_ref to the parent work-item id (e.g. \"INITIATIVE-002\") or to a path relative to this file, or record the waiver as proposal_gate_waiver with approved_by + approved_at (top-level approved_by + approved_at also count)"
    - id: interrogation-resolved
      detail: 1 occurrence at §6
    - id: testing-strategy-complete
      detail: "testing-strategy-complete: level row \"Contract\" is missing"
  last_gate_check: 2026-12-28T16:54:16Z
  transition: ready-for-decomposition
stamp_error: no ledger rows for work_item_id EPIC-009
draft_tokens:
  input: null
  output: null
  cache_creation: null
  cache_read: null
  model: null
  last_stamp: 2026-12-28T17:05:43Z
  sessions: []
---

# EPIC-009: 10–18 Person Call Resilience & Multi-Language Switcher

## Summary

On real 10–18 person company calls, someone will always step away for a delivery, lose Wi-Fi mid-lab, or prefer playing in Russian instead of English. This epic adds one-click **Step Away / I'm Back** controls, a non-punitive AFK prompt fallback for stalled ready checks and Airlock launches (never triggered by switching tabs or muting), an automatic **Cross to Lab A/B** rescue button whenever one observation lab empties out, and a live **Language Switcher** limited strictly to **English (`en`) and Russian (`ru`)**.

## 1. Problem & Value

**Why are we doing this?**
Prevent one distracted or disconnected colleague from soft-locking 17 teammates, and unlock international remote teams with zero puzzle rewrites.

**Success Metrics (North Star):**
- Metric 1: Emptying Lab A or Lab B surfaces a **Cross to Lab** button within 1 second of grace-period expiry so the remaining players can finish both sides.
- Metric 2: Switching language updates 100% of HUD, lobby, clues, puzzles, and hints without changing any puzzle code or solution.

## 2. Scope Boundaries

**IN-SCOPE (Build This)**
- [ ] One-click **Step Away / I'm Back** HUD button excluding `away` players from Lobby ready checks and Airlock launch requirements
- [ ] Stalled-check AFK prompt + configurable timeout that temporarily marks unanswered players `away` (with one-click return; tab switching/muting never triggers it)
- [ ] Automatic **Cross to Lab A/B** HUD button when one wing in Room 2 has 0 active (connected & non-away) players
- [ ] Pause banner when active players drop below 2 (in non-solo rooms) with clear Return / Wait status
- [ ] Live **Language Switcher** supporting **English (`locales/en.json`) and Russian (`locales/ru.json`) only**, changing UI/clue copy without altering puzzle solutions

**OUT-OF-SCOPE (Do NOT Build This)**
- Any languages other than English (`en`) and Russian (`ru`)
- Machine-translation API calls at runtime
- Removing or kicking players permanently for inactivity

## 5. Acceptance Criteria

```gherkin
Feature: Call Resilience & Multi-Language Switcher
  Scenario: Empty lab surfaces Cross to Lab rescue button
    Given Alice is in Lab A and Bob disconnects from Lab B
    When the disconnect grace period expires and Lab B has 0 active players
    Then Alice sees a "Cross to Lab B" HUD button, can cross over, and complete both labs

  Scenario: Step Away unblocks Airlock launch countdown
    Given Alice, Bob, and Carol are in the Airlock and Carol clicks Step Away
    When Alice and Bob click Ready for Launch
    Then the 2-second launch countdown starts immediately and opens the exit

  Scenario: Switching language preserves puzzle solutions
    Given a player selects the secondary locale in Lobby or HUD
    When UI labels, clue boards, and puzzle prompts reload
    Then all displayed text switches to the chosen locale while accepted solutions stay identical

  Scenario: Error — Cross to Lab is blocked while target lab is occupied
    Given Lab B still has at least 1 connected active player
    When a Lab A player sends cross_lab directly
    Then the server rejects the request and keeps the player in Lab A
```

## 6. AI Interrogation Loop (Human Input Required)
- **AI Question:** "Which languages should ship?"
- **Human Answer:** Resolved — **English (`en`) and Russian (`ru`) only**.
- **AI Question:** "What AFK prompt timeout duration do you want (`30s` vs. `45s` vs. `60s`)?"
- **Human Answer:** Unresolved — confirm default AFK timeout duration.

## Stories

Not decomposed yet.

---

## For the agents

## 0. AI Coding Agent Handoff

```xml
<agent_context>
  <objective>Add Step Away/Return, AFK prompt fallback, empty-lab Cross to Lab transfer, and a live locale switcher backed by locales/&lt;lang&gt;.json.</objective>
  <architecture_rules>
    <rule>Never treat document visibilitychange or audio mute as AFK.</rule>
    <rule>Cross to Lab must be rejected server-side unless the target lab has 0 active (connected && !away) players.</rule>
    <rule>Support only English (locales/en.json) and Russian (locales/ru.json); enforce 100% key parity in test/scenario.test.mjs.</rule>
  </architecture_rules>
  <target_files>
    <file path="locales/en.json" action="modify" />
    <file path="locales/ru.json" action="create" />
    <file path="server.js" action="modify" />
    <file path="public/app.js" action="modify" />
    <file path="public/puzzles.js" action="modify" />
    <file path="public/index.html" action="modify" />
    <file path="public/style.css" action="modify" />
    <file path="test/scenario.test.mjs" action="modify" />
    <file path="test/server-sync.test.mjs" action="modify" />
  </target_files>
</agent_context>
```

## 3. The Reality Check (Context)

| Constraint Type | Limit / Rule |
|---|---|
| Reliability | Reconnect / Return from Step Away must restore player cleanly without duplicating attendance. |
| Localization | 100% key parity between `locales/en.json` and `locales/ru.json` (English and Russian only). |

## Existing Surfaces

- **Surface:** `server.js:129` (`serializeRoomFor`), `server.js` `maybeStartGame` / `evaluateAirlockLaunch` / `ws.on('close')`, `locales/en.json`, `public/app.js:263` (`renderAll`)
- **Coverage of this epic's scope:** ≥80% extension — protocol heartbeat, disconnect grace period, and key-based locale lookup are already implemented.

## Prior work

- [[EPIC-001]] — token reconnect and protocol-level WS heartbeat
- [[EPIC-002]] — original M2 empty-wing & step-away design
- [[EPIC-003]] — original M3 AFK fallback design

## Why not simpler?

- **Smallest existing surface that could carry this epic:** `server.js` attendance helpers + `public/app.js` locale loader.
- **Why isn't extension / parameterization / config sufficient?** Without `away` state and empty-lab crossing, a single distracted colleague on a large call stalls both Room 2 and Room 4 until they physically refresh or close their browser.

## 4. Technical Grounding (The "Shadow Spec")

**Affected Files:**
- `server.js` — `player.away`, `set_away` message, `cross_lab` message (server-guarded), AFK stall prompt timer on ready/airlock checks.
- `locales/ru.json` — complete Russian translation file matching `locales/en.json` keys (no other locales).
- `public/app.js` / `public/index.html` / `public/style.css` — Step Away button, Cross to Lab banner, AFK prompt dialog, Language switcher `<select>`.
- `test/scenario.test.mjs` — locale key-parity test across all `locales/*.json`.
- `test/server-sync.test.mjs` — Step Away unblocking, AFK timeout, and guarded `cross_lab` tests.

**Data Changes:**
- `Player.away`: boolean (default `false`).
- `Room.afkPrompt`: `{ active, triggeredAt, deadlineAt } | null`.

## Testing Strategy

- **What "working" means:** On a 3-player session, marking 1 player away allows the other 2 to start/launch; disconnecting the sole Lab B player surfaces **Cross to Lab B** so Lab A can finish; changing language updates all copy without breaking puzzle submission.
- **Oracle:** Automated WS integration tests + live browser check of all three controls.
- **Known-positive case:** Empty lab allows `cross_lab`; away player excluded from launch hold.
- **Known-negative case:** Occupied lab rejects `cross_lab`; missing locale keys fail `npm test`.
- **Baseline:** No `away` flag, no `cross_lab`, and single `en.json` locale.
- **Release gate:** `npm test` + live browser verification of language switch and Step Away / Cross to Lab.
- **Regression guard:** `test/scenario.test.mjs` locale parity sweep + `test/server-sync.test.mjs`.

| Level | What it proves | Where the tests live | Who runs them, when |
|---|---|---|---|
| Unit | 100% key parity across all `locales/*.json` files | `test/scenario.test.mjs` | `npm test` |
| Integration | `set_away`, `cross_lab` guard, AFK prompt timeout, return | `test/server-sync.test.mjs` | `npm test` |
| Real-host end-to-end | UI switches language cleanly; Step Away & Cross to Lab work live | Live browser E2E | Before closing EPIC-009 |

### User journeys

| Journey | Actor | Path (trigger → steps → end) | Observable end state | Walked by |
|---|---|---|---|---|
| Empty-Lab Rescue | Alice & Bob | Bob disconnects in Lab B → grace expires → Alice clicks Cross to Lab B | Alice finishes Lab B panel & lever smoothly | Browser E2E + `server-sync.test.mjs` |
| Step-Away Unblock | Alice, Bob & Carol | Carol clicks Step Away → Alice & Bob click Ready for Launch | Airlock launches after 2s hold; Carol can click I'm Back anytime | `server-sync.test.mjs` |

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
