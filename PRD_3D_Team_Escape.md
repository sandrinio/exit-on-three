# Exit on Three — Product requirements

| Field | Value |
| :--- | :--- |
| **Status** | Draft v1.2 |
| **Repository** | [sandrinio/exit-on-three](https://github.com/sandrinio/exit-on-three) |
| **First adventure** | *Sector 8: Lockdown* |
| **Audience** | Remote teams in any field, with mixed gaming experience |
| **Team size** | 2–18 players in one shared game (designed for 3–18, tested down to 2) |
| **Communication** | Usually Google Meet or Zoom, compatible with other calls |
| **Target session** | 40–50 minutes including joining and the debrief |

## 1. Product vision

**One team. One way out.**

A team meets on its usual call. Someone pastes a link into the chat. Everyone opens the game in their own browser, explores the same 3D space and contributes to a shared escape. A colleague who has never played a 3D game should be able to find a clue, point it out and help open the first door within minutes.

The first adventure takes place in a sealed research facility. Every answer follows from evidence inside the game. A team of teachers, designers or accountants should have the same chance of escaping as a team of engineers.

## 2. Product principles and scope

1. **One link.** Join from a laptop browser with a nickname and an optional room code. No accounts, downloads or meeting integrations are required.
2. **Everyone plays.** Everyone has the same controls and permissions, including whoever created the link. The game explains rules, provides hints and tracks progress.
3. **One shared call.** Design for a single conversation even at 18 players. Use visible progress, pings and short notes for local coordination. Save whole-team discussion for discoveries and decisions. Never require breakout rooms, screen sharing or a microphone.
4. **Flexible participation.** Small teams can work through tasks in sequence. Larger teams can investigate different pieces of evidence at once. Players can switch tasks freely within the spaces they can reach.
5. **Accessible clues.** Teach each puzzle through a worked example or an observable rule. Avoid professional knowledge, culture-specific trivia, idioms and wordplay that depends on one language. Pair colors with symbols or labels and sounds with visible cues.
6. **Reusable adventures.** Keep room geometry, clues, locks and hints in a scenario file. Separate player-facing text from puzzle logic so future translations can preserve solutions.

### Outside the first release
- Built-in voice or video, calendar integration and meeting-platform permissions.
- Combat, elimination, individual performance rankings and assigned responsibilities.
- Native apps, mobile-first controls, accounts and persistent progress.
- A 3D modeling pipeline. Use procedural Three.js geometry and canvas signage.

## 3. Player experience

- **Join.** Open the link alongside the call, create a room or join via `/r/<code>` (6-character Crockford base32 code), choose a nickname and enter a shared lobby. Nameplates and pings use a name, symbol and color so 18 players can distinguish one another.
- **Learn.** Try moving, inspecting and pinging in the lobby at your own pace. Show the controls again on demand. Keep the game usable in a window beside the call.
- **Start.** Anyone can suggest starting via a shared ready check. Start automatically when everyone present is ready and at least two people have joined. Others can join during play. If a ready check stalls, show a prompt and temporarily mark unresponsive players away (with a one-click return) so one distracted teammate cannot stall the group.
- **Explore.** Walk the rooms, inspect clues, share observations and work on any available puzzle. Show who is already at a station and what remains unresolved.
- **Get help.** Anyone can request three progressive hints for a puzzle, from a subtle nudge to an explicit walkthrough. Reveal hints **per player** on demand so teammates can keep solving independently. Debrief deduplicates hint counts by `(puzzleId, hintTier)`.
- **Finish.** The game opens the exit and shows the shared result. Anyone can invite the team to a new round (creating a fresh round or lobby ready check without erasing another player's active debrief view).

## 4. Core gameplay and controls

### Movement & Camera
| Action | Default (Trackpad-Friendly) | Optional FPS Mode |
| :--- | :--- | :--- |
| **Move** | `W A S D` or Arrow keys | `W A S D` or Arrow keys |
| **Look** | **Mouse-Follow** on hover (with gentle edge-turn near left/right 10% edges, pitch clamped); HUD button **`Look: Mouse` / `Look: Drag`** switches to Click + Drag (`>= 6px` threshold) | Toggle Pointer Lock with `[L]` |
| **Interact** | `[E]` or Left-Click (`< 6px` movement in Drag mode) within range (`<= 3.6m`) | `[E]` or Left-Click at crosshair |
| **3D Ping** | `[Q]` or Right-Click (`contextmenu` suppressed) | `[Q]` or Right-Click |
| **Shared Clue Drawer** | `[Tab]` | `[Tab]` |
| **Unstuck Snap-Back** | `[U]` *(returns to current room spawn)* | `[U]` |
| **Mute SFX** | `[M]` or top-bar icon | `[M]` or top-bar icon |

### Core Interactive Systems
1. **Interactive objects**
   - **Terminals and keypads** open native `<dialog>` modals for entering language-neutral 4–6 digit PINs, symbol sequences, or toggle-switch matrices. When multiple players open the same station, draft inputs **live-sync collaboratively** with color/symbol attribution so teammates never silently overwrite each other.
   - **Levers and switches** animate and display a labeled on/off indicator with sound. Synchronized levers use an **8-second latched arming window** with a visible countdown so trackpad users and distributed teams do not need to hold a key continuously.
   - **Floor plates** detect avatars and show the activation state with a lit ring and a sound cue.
   - **Whiteboards, logs and documents** open a high-contrast, scalable HTML view. Save discoveries to the Clue Drawer using the room's visibility rules.
   - **Blast doors** open when the server confirms all prerequisites. Show each remaining lock with a symbol and text.
2. **3D pings** highlight an object for six seconds and display who marked it. Group repeated pings on the same object. Nearby players see the marker through glass. Every sound cue also has a visual equivalent.
3. **Clue Drawer and notes** organize discoveries by room and station. In the split labs, each wing initially sees its own evidence. Players can point across the glass, share a selected clue or post a note to the other side. Merge both collections when the divider opens.
4. **Shared progress** shows which stations need attention, which are occupied and which are solved. Keep station notes beside the puzzle and make results visible to the whole team. A muted teammate can communicate an answer or signal readiness without competing for airtime.
5. **Scaling** uses the number of active players `N`. At the initial split, place `ceil(N / 2)` in one lab and `floor(N / 2)` in the other. Count actual occupants on each side after changes. Never require more simultaneous actions than available people or controls. Preserve completed work when attendance changes.

---

## 5. The 4-Room Journey (Default MVP Scenario: *Sector 8: Lockdown*)

**Premise:** An automated containment incident has sealed Research Facility *Sector 8*. The team moves through four connected wings, overrides the security bulkheads and triggers the escape airlock. Allow 35–43 minutes for the puzzles and 5–7 minutes for joining and the debrief. A soft countdown allows overtime.

```mermaid
flowchart TD
    Lobby["Lobby (Join via Link + Nickname + Color)"] --> R1["Room 1: Intake / Reception (5-8 min, Whole Team)"]
    R1 -- "Badge Code Unlocks Blast Door 1" --> Split{"Security Bulkhead Divides Team Between Labs"}
    Split --> R2A["Room 2A: Observation Lab A"]
    Split --> R2B["Room 2B: Observation Lab B"]
    R2A -- "Share Clues + Pull Both Levers" --> Reunite["Bulkheads Open: Team Reunites"]
    R2B -- "Share Clues + Pull Both Levers" --> Reunite
    Reunite --> R3["Room 3: The Server Core (15 min, 4 Independent Stations)"]
    R3 --> S1["Station 1: Power Routing"]
    R3 --> S2["Station 2: Timeline"]
    R3 --> S3["Station 3: Waveform Matching"]
    R3 --> S4["Station 4: Plate Logic Grid"]
    S1 --> Console["Central Core Console (Combine 4 Outputs)"]
    S2 --> Console
    S3 --> Console
    S4 --> Console
    Console -- "Core Door Opens" --> R4["Room 4: Escape Airlock (5-8 min, Team Finale)"]
    R4 -- "Rule Callback + Synced Activation" --> Debrief["Post-Game Debrief Screen (Time, Splits, Stats)"]
```

### Room design

| Room | Target | What the team does | How participation scales |
| :--- | :--- | :--- | :--- |
| **1. Intake** | 5–8 min | Match badges to a visitor board, order them using a clock and enter the resulting code. An illustrated example teaches the rule. | Room geometry stays static with parallel-accessible evidence desks so several people can search, compare and verify at once regardless of team size. |
| **2. Observation labs** | 10–12 min | Each side of a glass wall sees the pattern needed by the other side. Exchange observations, solve each wing's override panel, then arm both glass-side levers within the **8-second latched window** to reunite. | Three players split 2+1, five split 3+2 and eighteen split 9+9. A single person can complete either side. Static geometry supports parallel inspection panels for larger wings. |
| **3. The core** | 15 min | Connect a continuous path, sequence illustrated events, match a waveform to a visual example and reproduce a symbol pattern on latching floor tiles, then combine all four outputs at the **Central Core Console** (4-slot unlock + final confirm). Each station contributes one part of the exit key. | Each station can be solved independently. Tiles latch when stepped on. Small teams can move together from station to station. For larger teams, stations offer independently usable parallel sections with live-synced progress. |
| **4. Airlock** | 5–8 min | Recall a symbol from each room (all guaranteed visible in the merged Clue Drawer, including for late joiners), then activate the exit together. A visible countdown lets the team coordinate silently. | Each active player gets a personal ready control in the browser; when all active players are ready for 2 seconds the exit opens (no queue for physical switches). Unresponsive players trigger an AFK fallback prompt so they are temporarily marked away with one-click return. |

### Playtest examples

- **3 players** — a solo player in one lab can send the missing pattern to the other two. No station requires four simultaneous inputs.
- **4–5 players** — players can separate, regroup and revisit clues without having to maintain fixed pairs.
- **18 players** — in the core, four stations can offer 5, 5, 4 and 4 simultaneous interactions. For example, several people can each reconstruct one section of a timeline before linking the sections. Check whether people can follow their own task while others talk on the call.

### Debrief

Show total time, room splits, hints used and collective discoveries. Offer **Play again** and **Back to lobby**. Keep the focus on what the group accomplished together.

---

## 6. Technical architecture

Use a self-hosted Node.js and Three.js application with a zero-build frontend. The game runs independently with zero external runtime dependencies.

- **Runtime:** Node.js (ES Modules, `"type": "module"`).
- **Backend Dependencies:** `express` (`^4.21.x`), `ws` (`^8.18.x`).
- **Frontend Dependencies:** Vendored Three.js r170 (`public/vendor/three.module.js`, self-contained in r170) — **zero bundler, zero npm frontend build, zero external CDNs**. Do not duplicate `three` as a runtime dependency in `package.json`.
- **UI Layer:** Native HTML `<dialog>` modals for Lobby, Clues, Keypads, Toggle Matrices, Clue Drawer, and Debrief; clean dark-mode CSS.
- **Audio:** Zero-asset procedural WebAudio synthesizer (footstep taps, chime on new clue, lock click/error buzz, door hydraulic slide, ping blip, lever latch tick, airlock finale chord).
- **Deployment:** Single process, single port (`PORT`, default `3000`); runs via `node server.js` or a minimal `Dockerfile`, placed behind Nginx/Caddy for `HTTPS` / `WSS` (`wss://`) when hosted publicly.

### Networking & State Ownership
The server owns game progression and validates puzzle actions, room boundaries, and wing ownership.
- **Server-Owned State (`room.state`):** Active phase (`lobby | playing | escaped`), ready checks, active attendance, start/pause timestamps, per-room splits, clue IDs and wing visibility, live-synced collaborative puzzle drafts, puzzle solved flags, door states, lever arming timers, latching-tile states, station notes, deduplicated hints used `(puzzleId, hintTier)`, and team totals.
- **Player Transform Relay (15–20 Hz):** Clients send `{ type: 'pose', x, y, z, yaw }`; server clamps coordinates to the player's current room/wing AABB bounds and relays batched snapshots to peers with backpressure dropping (`ws.bufferedAmount` guard). Clients linearly interpolate remote avatars (pass-through, no player-on-player collision).
- **Reconnect Token:** Server issues a random UUID token stored in `localStorage` (with a `?session=<id>` `sessionStorage` override for multi-tab local testing). On refresh or brief Wi-Fi drop, reconnecting with that token restores the player's nickname, symbol, color, wing and last safe position without duplicating attendance.
- **Application Heartbeat & Room Hygiene:** WebSocket protocol-level `ws.ping()` / `pong` frames (background-tab safe; 10s interval / 15s timeout) trigger a 5-second reconnect grace period before pruning dead sockets and recalculating ready-check/airlock attendance. Rate-limit pings and notes per player, and evict idle rooms via TTL cleanup.
- **No Database:** Entire state lives in memory (`Map<roomCode, Room>`). Restarting the server resets cleanly.

### Proposed Repository Layout
```text
exit-on-three/
├── package.json              # express, ws (ESM, zero build step)
├── Dockerfile                # Minimal single-port deploy image
├── server.js                 # Express static server + /r/<code> route + WS hub + authoritative puzzle engine
├── locales/
│   └── en.json               # Player-facing copy referenced by key from scenario files
├── scenarios/
│   └── sector8.js            # Data-driven room layout, AABBs, clues, locks, hints, and validation rules
├── public/
│   ├── index.html            # Three.js canvas stage, HUD, native <dialog> modals
│   ├── style.css             # Dark-mode Mission Control UI, HUD, clue cards
│   ├── app.js                # Entrypoint, Lobby, HUD, controls (trackpad-drag + optional pointer lock)
│   ├── world.js              # Procedural Three.js room builder, glass walls, <canvas> textures, avatars, pings
│   ├── puzzles.js            # Reusable modal renderers for PINs, toggles, clues, notes
│   ├── net.js                # WebSocket client, reconnect token, pose interpolation
│   ├── audio.js              # Procedural WebAudio SFX synthesizer
│   └── vendor/
│       └── three.module.js   # Vendored Three.js r170 ES module (self-contained)
└── test/
    ├── scenario.test.mjs     # Locale key coverage, solvability, reachability, and AABB checks
    └── server-sync.test.mjs  # State machine, N=2..18 splits, wing authority, levers, disconnect/reconnect tests
```

---

## 7. Non-Functional Requirements & Edge Cases

| Category | Requirement / Mitigation |
| :--- | :--- |
| **Performance** | Target **30–60 FPS** on integrated-GPU work laptops (MacBook Air/Pro, corporate Windows laptops). Cap `devicePixelRatio` at `1.5`, use simple matte/emissive materials (`MeshStandardMaterial` / `MeshLambertMaterial`), bake signage onto small `<canvas>` textures (`256×256`–`1024×512`), avoid expensive real-time shadow maps across many point lights. |
| **Collision & Stuck Prevention** | Simple server-and-client-shared 2D AABB collision list generated from the same `scenarios/sector8.js` geometry definitions. Provide `[U]` Unstuck snap-back to the current room's safe spawn point. |
| **Attendance** | Allow up to 18 players. Admit late arrivals to the smaller lab. After a 5-second disconnect grace period (after protocol ping timeout), recalculate attendance. Offer a visible step-away control and a return action. If a lab empties, provide a temporary HUD button to cross to the empty lab. If fewer than two remain, pause until someone returns. |
| **Recovery** | Restore solved puzzles and notes after reconnect. Reassign a returning player only if their former wing exceeds the balance threshold (`ceil(N/2)`). Mark a reconnecting player as present only once. Cancel a pending synchronized activation when its participants change and show who is ready. |
| **Call compatibility** | Test on a work laptop with a live Meet or Zoom call running. Verify windowed controls, legibility, frame rate, muted play and recovery after switching tabs. The game must never request camera or microphone access. |
| **Automated verification** | Run `node --test test/*.test.mjs` for solutions, reachable clues, visibility, idempotent submissions and scaling at every size from 2 through 18. Test a 19th join, odd splits, an empty wing, late arrivals, step-away and reconnect during the finale. |
| **Privacy** | Use a room invite or code. Keep nicknames and notes in session memory and the reconnect token in the browser. The game does not collect meeting audio, video or participant lists. |

---

## 8. Proposed delivery milestones

| Milestone | Scope | Exit criteria |
| :--- | :--- | :--- |
| **M1 — First playtest** | Lobby, browser controls, synced avatars, pings, clue sharing, station notes, basic token reconnect, Intake and the split-lab puzzle (with 8s latched levers) + M1 Debrief. | Simulate 2–18 clients. Run small and large group playtests on one call (and 2-player browser E2E). Verify that a first-time player can contribute without a spoken tutorial, a muted player can relay a clue across the glass, and a browser refresh restores the player cleanly. |
| **M2 — Parallel play** | Room 2 parallel panels, complete Room 3 (The Core: 4 stations + Central Core Console), live-synced station progress board, attendance changes (late arrivals, step-away, empty-wing cross button). | Verify Rooms 1–3 at every supported size. Observe whether 3, 4, 5 and 18 players can stay involved without private calls or specialist knowledge. |
| **M3 — Full adventure** | Room 4 (Airlock recall + 2s personal ready + AFK fallback), per-player progressive hints, full debrief + Play Again without clobbering active views, audio polish, deployment (`Dockerfile`) and 18-player performance tuning. | Run complete sessions with mixed gaming backgrounds on Meet and Zoom, including an 18-person session on one call. Check the 40–50 minute target, laptop performance, participation and recovery from interruptions. |

Automated clients can verify synchronization and puzzle reachability. Real teams must assess whether everyone can follow the conversation and make meaningful contributions.

## 9. Open decisions

- **License.** Choose a license for the project.
- **Hosting.** Decide whether to provide a public playable instance alongside self-hosting.
- **Localization.** Choose launch languages and test translated puzzles with native speakers.
- **AFK timeout duration.** Tune the exact timeout duration (e.g., 30s vs. 60s) for automatically marking unresponsive players away during stalled ready checks and the Airlock finale, based on live playtests. Switching tabs or muting alone must never count as leaving.
