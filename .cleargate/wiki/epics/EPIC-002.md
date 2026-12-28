---
type: epic
id: "EPIC-002"
parent: ""
children: []
cites: []
cited_by: 
  - "[[EPIC-004]]"
  - "[[EPIC-005]]"
  - "[[EPIC-009]]"
status: "Draft"
remote_id: ""
raw_path: ".cleargate/delivery/pending-sync/EPIC-002_parallel_core_m2.md"
last_ingest: "2026-12-28T16:19:52.549Z"
last_ingest_commit: ""
repo: "planning"
---

# EPIC-002: Parallel Core & Resilient Attendance (M2)

**Status:** Draft · **Sprint:** none · **Gate:** fail: parent-approved, interrogation-resolved, testing-strategy-complete

## Objective
Extend M1 server and Three.js world with Room 3 parallel stations, Central Core Console, and resilient attendance handling.

## Problem & Value
**Why are we doing this?**
Scale the experience cleanly from 2–5 players up to 18 players on one call while handling real-world meetings (late arrivals, brief disconnects, people stepping away).

**Success Metrics (North Star):**
- Metric 1: All four Room 3 stations support simultaneous collaborative input without silent overwrites.
- Metric 2: Automated tests pass for `N = 2..18`, late arrivals, step-away/return, and empty-wing transfer.

## Scope
**In:**
- [ ] Room 2 parallel inspection panels using static geometry so larger wings stay engaged
- [ ] Room 3 (The Server Core): Station 1 (Power Routing), Station 2 (Timeline), Station 3 (Waveform Matching), Station 4 (Latching Plate Logic Grid)
- [ ] Central Core Console (4-slot unlock + final confirm) opening the door to Room 4
- [ ] Live station occupancy & progress board (shows who is at each station and what remains)
- [ ] Late-joiner balancing (admit to smaller lab during Room 2), step-away / return button, pause if `< 2` connected players
- [ ] Temporary HUD "Cross to Lab A/B" button if one observation lab becomes empty
**Out:**
- Room 4 Airlock finale, progressive hints, and deployment hardening — deferred to `EPIC-003`

## Architecture rules
- Keep room geometry static regardless of N; achieve scaling via parallel sub-tasks.
- All station drafts must live-sync collaboratively across viewers.

## Open questions
- "Should Room 3 floor-plate grid tiles stay permanently latched once correctly stepped on, or allow toggling off?"

<!-- BEGIN relations -->
## Relations
- Parent: none
- Cited by (3): [[EPIC-004]], [[EPIC-005]], [[EPIC-009]]
<!-- END relations -->
