---
type: epic
id: "EPIC-001"
parent: ""
children: []
cites: []
cited_by: 
  - "[[EPIC-004]]"
  - "[[EPIC-005]]"
  - "[[EPIC-006]]"
  - "[[EPIC-007]]"
  - "[[EPIC-008]]"
  - "[[EPIC-009]]"
status: "Active"
remote_id: ""
raw_path: ".cleargate/delivery/pending-sync/EPIC-001_playable_core_m1.md"
last_ingest: "2026-12-28T16:22:52.302Z"
last_ingest_commit: ""
repo: "planning"
---

# EPIC-001: Playable Core & First Playtest (M1)

**Status:** Active · **Sprint:** none · **Gate:** fail: testing-strategy-complete

## Objective
Build and E2E-test the M1 zero-build Node.js + Three.js r170 vertical slice for Exit on Three (Lobby, Intake, Split Labs across glass, Debrief).

## Problem & Value
**Why are we doing this?**
Validate the signature "across the glass" cooperative loop, trackpad ergonomics, and real-time browser synchronization as quickly as possible before investing in Rooms 3–4.

**Success Metrics (North Star):**
- Metric 1: 2–18 simulated clients stay synchronized with `ceil(N/2)` / `floor(N/2)` lab splits and 0 cross-wing authority leaks.
- Metric 2: A live 2-browser end-to-end session completes Lobby → Intake → Split Labs → Debrief with zero console errors and zero failed asset loads.

## Scope
**In:**
- [ ] Zero-build Node.js ESM server (`express` + `ws`) with `/r/<code>` room routes, `/health`, idle room TTL, and protocol-level `ws.ping()`/`pong` heartbeat
- [ ] Vendored Three.js r170 (`three.module.js`, self-contained) procedural 3D world with `<canvas>` signage and translucent glass bulkhead
- [ ] Data-driven `scenarios/sector8.js` + `locales/en.json` shared between server and client (2D AABB
**Out:**
- Room 3 (The Server Core: 4 stations + Central Core Console) — deferred to `EPIC-002`
- Room 4 (Escape Airlock recall + 2s personal ready + AFK timeout) — deferred to `EPIC-003`
- Progressive 3-tier hints, `Dockerfile`, and 18-player GPU profiling — deferred to `EPIC-003`
- Built-in voice/video, accounts, database persistence, external CDNs, or bundler/build step

[+1,019 bytes not shown — read .cleargate/delivery/pending-sync/EPIC-001_playable_core_m1.md]

## Architecture rules
- Zero frontend bundler or external CDN; vendor both three.module.js and three.core.js (r170).
- Server owns game state, room/wing authority, AABB bounds clamping, and puzzle validation.
- All player-facing copy lives in locales/en.json, referenced by key from scenarios/sector8.js.
- Use native HTML &lt;dialog&gt; modals with showModal(), overscroll-behavior: contain, and closedby fallback.

## Decisions
- "Should the first fast build cover EPIC-001 (Intake → Split Labs → Debrief) or a thin 4-room skeleton?" → Resolved — proceed with Option A (EPIC-001 vertical slice) without heavyweight sprints or story decomposition.
- "How should Room 2 levers work on trackpads and across latency?" → Resolved — 8-second latched arming window with visible countdown across the glass (PRD v1.2).

<!-- BEGIN relations -->
## Relations
- Parent: none
- Cited by (6): [[EPIC-004]], [[EPIC-005]], [[EPIC-006]], [[EPIC-007]], [[EPIC-008]], [[EPIC-009]]
<!-- END relations -->
