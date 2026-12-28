---
type: epic
id: "EPIC-003"
parent: ""
children: []
cites: []
cited_by: 
  - "[[EPIC-008]]"
  - "[[EPIC-009]]"
status: "Draft"
remote_id: ""
raw_path: ".cleargate/delivery/pending-sync/EPIC-003_airlock_finale_release_m3.md"
last_ingest: "2026-12-28T16:19:54.446Z"
last_ingest_commit: ""
repo: "planning"
---

# EPIC-003: Airlock Finale, Hints & Release (M3)

**Status:** Draft · **Sprint:** none · **Gate:** fail: parent-approved, interrogation-resolved, existing-surfaces-verified, testing-strategy-complete

## Objective
Add Room 4 Airlock finale, per-player progressive hints, AFK fallback, debrief polish, and Dockerfile deployment.

## Problem & Value
**Why are we doing this?**
Close the 40–50 minute team adventure cleanly, prevent stalls when teammates get distracted, and ship a self-hostable container image.

**Success Metrics (North Star):**
- Metric 1: Full 4-room adventure finishes in 40–50 minutes on live mixed-experience Meet/Zoom playtests.
- Metric 2: Maintains 30–60 FPS on integrated-GPU laptops with 18 avatars present.

## Scope
**In:**
- [ ] Room 4 (Escape Airlock): 4-room symbol recall (all guaranteed in merged Clue Drawer, including for late joiners)
- [ ] Personal browser ready control requiring all active players ready for 2 seconds to open the airlock
- [ ] AFK fallback prompt temporarily marking unresponsive players away (with one-click return)
- [ ] 3-tier progressive on-demand hints revealed **per player**, deduplicated by `(puzzleId, hintTier)` in debrief
- [ ] Full Debrief screen with total time, all room splits, hints, discoveries, and non-destructive Play Again
- [ ] 18-player GPU/FPS optimization check + minimal single-port `Dockerfile`
**Out:**
- Multiple adventures beyond *Sector 8: Lockdown*, accounts, or built-in voice/video

## Architecture rules
- Hint reveals must be per-player; deduplicate team hint totals by (puzzleId, hintTier).
- Switching tabs or muting must never count as AFK.

## Open questions
- "What AFK timeout duration (e.g., 30s vs. 60s), license, and public hosting plan should be used for release?"

<!-- BEGIN relations -->
## Relations
- Parent: none
- Cited by (2): [[EPIC-008]], [[EPIC-009]]
<!-- END relations -->
