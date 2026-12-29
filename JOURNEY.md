# Exit on Three — End-to-End UX Journey & Gap Closure

> **Role of this document:** Canonical UX source of truth for *Exit on Three — Sector 8: Lockdown* (live at **`https://eot.chyro.net`**, baseline commit `22a755e`). It walks through every player journey from link click to replay/recovery, documents the **real current UX as built**, logs verified friction points (`UX-01`–`UX-15`), and assigns each gap to a concrete fix or epic.

Related docs: [PRD_3D_Team_Escape.md](PRD_3D_Team_Escape.md) (Draft v1.2) · [deliver.md](deliver.md) (epic sequence) · [README.md](README.md)

---

## 1. Player Personas & Call Context

All journeys assume a **laptop browser in a half-screen window** beside a live **Google Meet or Zoom** call — no downloads, no accounts, no camera/microphone permissions.

| Persona | Primary Goal | Biggest UX Risk |
| :--- | :--- | :--- |
| **Host / Facilitator** | Create a room, pick difficulty, paste one invite link, kick off within 60 seconds | Accidentally confusing invitees or struggling to demo alone beforehand |
| **Invited Teammate** | Click `/r/<code>`, enter nickname, join the right room instantly | Hitting *Create New Room* instead of *Join* on the invite page (`UX-01`) |
| **Non-Gamer First-Timer** | Understand movement/looking/interacting within 30 seconds without a spoken tutorial | Disorientation in 3D, cursor confusion, or HUD clutter in a narrow window (`UX-05`) |
| **Muted / Quiet Participant** | Read clues, share discoveries, edit puzzles, and signal readiness without speaking | Missing unread clue/note shares (`UX-06`) or feeling invisible (`UX-11`) |
| **Disrupted / Late Player** | Refresh or recover from brief Wi-Fi drops without losing their spot or stalling the group | Manual re-entry on refresh (`UX-02`), expired-room dead end (`UX-03`), empty lab (`UX-09`), AFK stall (`UX-10`) |
| **Solo Host Previewer** | Walk all 4 rooms in 1 tab to rehearse or test puzzles | Already well served by **Solo Practice** (`EPIC-008`) |

---

## 2. End-to-End Journey Map

```mermaid
flowchart TD
    Landing["Stage 0: Landing / Invite Link<br/>(https://eot.chyro.net or /r/CODE)"] --> Create["Create New Room"]
    Landing --> Join["Join Existing Room (/r/CODE)"]
    Landing --> Solo["Solo Practice (1 Player)"]

    Create --> Lobby["Stage 1: Lobby Waiting<br/>(Code, Difficulty, Seed, Ready Check)"]
    Join --> Lobby
    Solo --> Lobby

    Lobby --> R1["Stage 2-3: Room 1 — Intake<br/>(Warm-Up, Clues, Keypad, Audit Quiz)"]
    R1 -- "All Intake puzzles solved" --> Split{"Blast Door 1 Opens:<br/>ceil(N/2) / floor(N/2) Split"}

    Split --> R2A["Stage 4: Lab A<br/>(Holds Lab B Schematic)"]
    Split --> R2B["Stage 4: Lab B<br/>(Holds Lab A Schematic)"]
    R2A -- "Share Clues, Notes, 3D Pings +<br/>Panels + Dual Latched Levers" --> Gate2{"Difficulty?"}
    R2B -- "Share Clues, Notes, 3D Pings +<br/>Panels + Dual Latched Levers" --> Gate2

    Gate2 -- "Easy (2 Rooms)" --> Debrief["Stage 7: Debrief<br/>(Time, Splits, Hints, Seed, Replay)"]
    Gate2 -- "Medium / Hard (4 Rooms)" --> R3["Stage 5: Room 3 — Server Core<br/>(Power, Timeline, Waveform, Logic Quiz -> Core Console)"]
    R3 -- "Core Console Unlocked" --> R4["Stage 6: Room 4 — Escape Airlock<br/>(4-Room Seal Recall -> 2s All-Ready Launch)"]
    R4 -- "2s Hold Complete" --> Debrief

    Debrief -- "Play Again (new seed)" --> R1
    Debrief -- "Back to Lobby (new seed)" --> Lobby

    R1 -. "Refresh / Wi-Fi Drop" .-> Reconnect["Stage 9: Recovery<br/>(Token Auto-Rejoin / Room Expired)"]
    R2A -. "Disconnect / Empty Wing / AFK" .-> Reconnect
    R4 -. "Unready / Disconnect" .-> R4
    Reconnect -. "Token valid" .-> R1
    Reconnect -. "Room gone" .-> Landing
```

---

## 3. Stage-by-Stage UX Walkthrough

### Stage 0: Discovery & Entry (`/` vs `/r/<code>` vs Solo Practice)
- **Player goal:** Open the link, type a name, and land inside the team's room in under 10 seconds.
- **Current UX (as built in [public/index.html](public/index.html#L119-L130) & [public/app.js](public/app.js)):**
  - Opens straight into the **Lobby `<dialog>`** with `#nickname-input`, primary button **Create New Room**, secondary **Join** form (`ROOM CODE` pre-filled when URL is `/r/<code>`), and dashed **Solo Practice (1 Player)** button.
  - Rejects unknown room codes or a 19th join cleanly in `#lobby-error`.
- **Gaps found:**
  - **`UX-01` (P0):** On an invite URL (`/r/<code>`), **Create New Room** is *still* the large blue primary button above the secondary Join input. Distracted teammates can click Create and end up alone in a brand-new room.
  - **`UX-13` (P2):** Nickname isn't remembered in `localStorage`, pressing `Enter` in `#nickname-input` does not trigger Join/Create, and narrow mobile browsers see no "Best on a laptop" tip.
- **Target UX:** When `/r/<code>` is present, flip the entry screen into **Invite Join mode** (`"Join Room <code>"` as the single primary button, with a subtle `"Or create a new room"` link underneath). Auto-focus `#nickname-input`, submit on `Enter`, remember last nickname, and show a gentle non-blocking laptop note on touch/narrow viewports.

---

### Stage 1: Lobby Gathering & Setup
- **Player goal:** Share the invite link, agree on difficulty (and optional seed for races), and start together once ready.
- **Current UX:**
  - Displays 6-char room code, **Copy Invite Link** button, live-synced **Difficulty** selector (**Easy · 2 Rooms**, **Medium · 4 Rooms**, **Hard · Red Alert**), optional **Seed** box (**Apply** / **Randomize**), player chips with symbol+color+ready check, and **I'm Ready** (`Start Solo Practice` in Solo mode).
  - Auto-starts once `>= 2` connected players are ready (or `1` in Solo mode).
- **Gaps found:**
  - **`UX-08` (P1):** No **Leave Room / Back** button in `#lobby-waiting` — joining the wrong room code forces a manual URL edit or refresh.
  - **`UX-10` (P1):** One distracted teammate who never clicks **I'm Ready** stalls the entire room indefinitely.
- **Target UX:** Add a **Leave Room** button to return to entry, show an optional **Step Away** control (excluding away players from the ready check), and add a stalled ready-check prompt that temporarily marks unanswered players away with a one-click return.

---

### Stage 2: First 30 Seconds & Controls Onboarding
- **Player goal:** Look around, walk, and interact comfortably on a trackpad/mouse without fighting the cursor.
- **Current UX:**
  - Bright procedural 3D rooms (`canvas` tiles, wall panels, floor wayfinding arrows, lit slate ceiling, anchored pedestals).
  - **Look: Mouse** (default) uses true **Pointer Lock** — clicking the 3D scene hides the OS cursor and shows `#crosshair`; clicking an interactable or pressing `E` / `Tab` / `Esc` releases lock so the OS cursor returns cleanly.
  - **Look: Drag** toggle button persists in `localStorage` (`e3_look_mode`) for users who dislike pointer lock.
  - **Quick Warm-Up** card tracks 3 actions (*look*, *move*, *ping*), chimes on each, and auto-dismisses once mastered.
  - Corner **2D Minimap** shows bounds, obstacles, stations, and teammates; **Unstuck `[U]`** snaps back to spawn; **Keys** toggles reference overlay.
- **Gaps found:**
  - **`UX-05` (P1):** On narrow half-screen call windows (`~960px` wide or tall vertical panes), `#lock-hint` can touch/overlap `#warmup-card`, and with 18 players `.hud-roster` (no `max-height` / scroll in [public/style.css](public/style.css#L197-L206)) overflows downward into `#minimap-wrap`.
- **Target UX:** Give `.hud-roster` a compact scrollable cap (`max-height: calc(100vh - 280px); overflow-y: auto;`) or collapsed count pill (`"18 players ▾"`) in narrow viewports, and anchor `#lock-hint` neatly centered above the interact prompt with zero collision against `#warmup-card`.

---

### Stage 3: Room 1 — Intake & Reception (Whole Team Together)
- **Player goal:** Learn the core loop (explore clues → combine evidence → solve live-synced terminal) as one group.
- **Current UX:**
  - 3 clues spread around the room (**Sign-In Board**, **Badge Tray**, **Shift Clock**), **Seal #1** poster on the north wall, **Blast Door 1 Keypad** (+ **Intake Audit Quiz** on Medium/Hard).
  - Draft inputs **live-sync collaboratively** with `"Last edited by <symbol> <name>"` attribution.
  - Every puzzle has **3 private progressive hints** (`Show Hint (N/3)`) visible only to the player who clicks, deduplicated by `(puzzleId, tier)` in Debrief.
  - Accessible right-hand **Stations** dock lets non-gamers click any room clue/station directly if they don't want to walk up in 3D.
- **Gaps found:**
  - **`UX-15` (P0):** Solving a station gives the solver only a brief green `#puzzle-feedback` line before auto-closing after `550ms` ([public/puzzles.js](public/puzzles.js#L555-L561)), while teammates only see a small bottom toast (`4.5s`, [public/app.js](public/app.js#L380-L382)). Clearing all Intake stations cuts straight to Labs without a prominent shared **Room Cleared** banner.
  - **`UX-11` (P1):** Players cannot see *who is currently viewing* a station modal before opening it (`EPIC-006`).
- **Target UX:** Trigger a prominent shared green banner for every station clear (`✓ <Station> cleared by <Name> — X/Y complete`) and a 2s **ROOM CLEARED** celebration banner naming the cleared wing before advancing. Show active viewer symbol dots directly on `#station-list` buttons and above avatars (with floating reaction emotes for quick celebrations when Door 1 unlocks).

---

### Stage 4: Room 2 — Observation Labs A & B (Signature Glass-Wall Split)
- **Player goal:** Experience the *"I have YOUR clue!"* cooperative twist across the glass, then count down *"Exit on Three!"* on the dual latched levers.
- **Current UX:**
  - Blast Door 1 opens and splits `ceil(N/2)` into **Lab A** and `floor(N/2)` into **Lab B** with distinct cyan/pink accents and a translucent central glass wall.
  - Each side holds the **opposite wing's** schematic (with an **Inversion rule** on Hard).
  - **Share Across Glass**, **Team Notes**, and **3D Pings (`[Q]` / Right-Click)** work through the glass (`depthTest: false`).
  - Dual **Sync Levers** use a latched arming countdown (`12s` Easy / `8s` Medium / `6s` Hard) with `#lever-banner` progress bar.
  - Corner minimap shows **both labs** (`Lab A | Glass | Lab B`) so you see teammates on the other side.
  - Solo Practice provides **Hop to Lab A / B**.
- **Gaps found:**
  - **`UX-15` (P0):** When a wing panel solves or both dual levers complete, there is no prominent shared **Station Cleared** / **Room Cleared** banner visible to both sides of the glass simultaneously (only a small bottom toast).
  - **`UX-04` (P1):** The split from Intake into Lab A/B is an instant camera cut with only a small bottom toast — first-timers may momentarily wonder why the room turned cyan/pink and where half their team went.
  - **`UX-06` (P1):** When a teammate shares a clue across glass or posts a note, there is no unread badge on `Clues [Tab]` (only a transient toast that disappears after 4–5s).
  - **`UX-09` (P1):** If the sole player in Lab B disconnects after the grace period in a normal multiplayer room, Lab A has no rescue button to cross over and finish Lab B (`EPIC-009`).
  - **`UX-12` (P2):** Cross-glass interaction relies on clicking boards/modals rather than a live flashing in-world relay (`EPIC-005`).
- **Target UX:** Show a brief 1.8s translucent **Room Transition Card** (*"Bulkhead Engaged — You are in Lab A · Read the clue for Lab B across the glass!"*), broadcast prominent shared **Station Cleared** (`✓ <Station> cleared by <Name> — X/Y complete`) and 2s **ROOM CLEARED** banners across both wings, add an unread counter dot on `Clues [Tab]`, surface **Cross to Lab A/B** automatically when a wing empties (`EPIC-009`), and add the flashing glass-wall light relay (`EPIC-005`).

---

### Stage 5: Room 3 — The Server Core (Medium & Hard, Parallel Play)
- **Player goal:** Let 2–18 teammates work simultaneously across 4 distinct stations, then combine outputs at the **Central Core Console**.
- **Current UX:**
  - Central glowing emerald pillar surrounded by 8 blinking server racks and 4 corner stations:
    1. **Power Routing Grid** (`3×3` / `4×4` orthogonal path with hazards + Hard mandatory `RELAY`)
    2. **Incident Timeline** (timestamp-free reorder cards matched against the Telemetry Log wall board)
    3. **Signal Waveform Matcher** (live inline `<svg>` oscilloscope; dashed target overlay on Medium, hidden on Hard until Hint 2)
    4. **Reactor Logic Quiz** (3 multi-step deductive questions grounded in the Core Diagnostics Board)
  - **Central Core Console** shows 4 live completion badges and unlocks the Airlock door once all 4 are solved.
- **Gaps found:**
  - **`UX-15` (P0):** Solving any of the 4 parallel Core stations or unlocking the **Core Console** gives teammates only a small bottom toast (`4.5s`) — no prominent shared **Station Cleared** counter (`X/Y complete`) or 2s **ROOM CLEARED** banner celebrating the transition into Airlock.
  - **`UX-11` (P1):** At 10–18 players, station presence dots (`EPIC-006`) are essential so teammates naturally spread across open stations instead of piling into the same modal.
  - **`UX-12` (P2):** No physical step-on floor-tile puzzle yet (`EPIC-005`).
- **Target UX:** Broadcast prominent shared green **Station Cleared** banners (`✓ <Station> cleared by <Name> — X/Y complete`) and a 2s **ROOM CLEARED** banner introducing the Escape Airlock, alongside live viewer badges on every station (`EPIC-006`) and a physical latching 3D floor-tile grid (`EPIC-005`).

---

### Stage 6: Room 4 — Escape Airlock (Medium & Hard, Team Finale)
- **Player goal:** Recall the 4 Room Seals (randomized per seed; reversed on Hard), then trigger the escape together with a silent-friendly 2-second launch hold.
- **Current UX:**
  - Dramatic violet circular hatch bay with anchored **Seal Recall** pedestal and **Seal Manifesto** wall board (all Room Seals also live in the merged Clue Drawer).
  - Solving Recall arms `#airlock-banner`: every connected player clicks **Ready for Launch**; hitting 100% triggers a **2.0s launch bar** (cancelling immediately if anyone unreadies or disconnects).
- **Gaps found:**
  - **`UX-15` (P0):** Solving Seal Recall only flashes `#puzzle-feedback` (`550ms`) / a small toast, and completing the 2s launch hold jumps straight into `#debrief-dialog` ([public/app.js](public/app.js#L389-L393)) without a bold shared **MISSION CLEARED** celebration moment visible to everyone simultaneously.
  - **`UX-04` (P1):** Instant cut from Core → Airlock without a short transition card explaining the finale.
  - **`UX-10` (P1):** One AFK teammate who stepped away from their laptop can block **Ready for Launch** indefinitely (`EPIC-009`).
- **Target UX:** Brief arrival banner + shared **Station Cleared** feedback on Seal Recall + a bold **MISSION CLEARED** celebration beat (banner + victory chime + high-contrast green hero state visible to all players simultaneously) before/into Debrief + **Step Away / I'm Back** toggle and stalled-countdown AFK prompt (`EPIC-009`).

---

### Stage 7: Debrief & Replay
- **Player goal:** Celebrate the shared escape, review splits and seed, and start a fresh randomized round or return to lobby gracefully.
- **Current UX:**
  - `#debrief-dialog` displays difficulty, seed, total time, room splits (`Intake`, `Labs`, plus `Core` & `Airlock` on Medium/Hard), deduplicated hints used, clues found/shared, and pings/notes.
  - **Play Again** generates a **brand-new seed** (invalidating memorized answers) and starts directly in Intake; **Back to Lobby** returns with a new seed.
- **Gaps found:**
  - **`UX-15` (P0):** `#debrief-dialog` ([public/index.html](public/index.html#L241-L246)) opens abruptly with a subtle `Sector 8 Cleared` eyebrow line instead of an unmistakable **MISSION CLEARED** hero celebration state confirming to every player simultaneously that the mission succeeded.
  - **`UX-07` (P1):** Clicking **Play Again** or **Back to Lobby** immediately pulls *every* teammate out of Debrief even if others are still reading their stats.
- **Target UX:** Open Debrief with a high-contrast green **MISSION CLEARED** hero header/banner (following the victory chime + celebration beat shared by all players). For replay, show a subtle `"Play again vote (1/N)"` or `"New round link"` button so players can either opt into the next round together or spin up a fresh room without clobbering teammates still viewing Debrief.

---

### Stage 8: Muted, Accessible & Multilingual Participation
- **Player goal:** Complete the full adventure without a microphone, without relying solely on color or sound, and in either **English** or **Russian**.
- **Current UX:**
  - Every color is paired with a unique shape/glyph (`● ▲ ◆ ■`) and text label (`ON` / `OFF`).
  - Every sound cue has a visible HUD toast, glowing state change, or animated door/lever.
  - `[M]` mute toggle available in top bar; **zero** mic/camera permission prompts.
  - Clue Drawer + Notes + 3D Pings + live collaborative modals allow 100% silent play.
- **Gaps found:**
  - **`UX-14` (P2):** Only **English (`locales/en.json`)** is shipped today; **Russian (`locales/ru.json`)** switcher is pending in `EPIC-009`. *(Per [deliver.md](deliver.md), supported languages are **English and Russian only**.)*
- **Target UX:** Live **EN / RU** selector in Lobby and top bar with 100% key parity enforced by `npm test`, zero changes to puzzle solutions.

---

### Stage 9: Disruption, Error & Recovery Journeys
- **Current UX:**
  - WebSocket **auto-reconnect** retries every `1.5s` when dropped (`public/net.js:75`) and restores wing, pose, color, symbol, and progress via token (`localStorage`, or `sessionStorage` with `?session=<id>`).
  - Visible `#conn-banner` pill appears on disconnect, and open puzzle modals show *"Disconnected from server — please restart or refresh."* instead of silently ignoring clicks.
  - Protocol-level `ws.ping()` / `pong` avoids false disconnects from background-tab JS throttling.
- **Gaps found:**
  - **`UX-02` (P0):** Refreshing the browser tab on `/r/<code>` lands back on the blank Lobby Entry form even though a valid reconnect token is already saved in `localStorage` (`public/net.js:12`) — players must re-type their nickname and click Join manually.
  - **`UX-03` (P0):** If the server restarts or the room TTL expires while a player is mid-game, receiving `error.room_not_found` only flashes a transient toast and leaves them staring at a dead 3D room.
- **Target UX:**
  - On load of `/r/<code>`, if a saved token exists for `<code>` (and wasn't explicitly left), **auto-send `join_room`** with the saved token + nickname to drop the player right back into their room with a *"Welcome back"* toast.
  - If reconnect returns `error.room_not_found`, open a clean **Room Expired** modal with one-click **Create New Room** / **Back to Home** actions.

---

## 4. Master UX Gap Closure Matrix

| ID | Priority | Stage | Gap (Verified in Current Build) | Concrete Fix | Owner | Status |
| :--- | :---: | :--- | :--- | :--- | :--- | :---: |
| **`UX-01`** | **P0** | Entry (`/r/<code>`) | `Create New Room` stays primary even when opening an invite link (`public/index.html:123`) | Switch to **Join Room `<code>`** primary CTA on `/r/<code>` with secondary create link | UX Hardening Pass | **Done** |
| **`UX-02`** | **P0** | Recovery (Refresh) | Saved `e3_token:<code>` exists (`public/net.js:12`), but page refresh shows blank Lobby Entry | Auto-rejoin `/r/<code>` when saved token exists; clear on explicit **Leave Room** | UX Hardening Pass | **Done** |
| **`UX-03`** | **P0** | Recovery (Expired) | Server restart / expired room only flashes a toast while leaving dead 3D viewport | Show clean **Room Expired** dialog with **Create New Room** / **Home** | UX Hardening Pass | **Done** |
| **`UX-04`** | **P1** | Room Transitions | Hard-cut teleports (`Intake → Labs → Core → Airlock`) have only a small bottom toast | Add 1.8s translucent room-arrival banner explaining new wing & goal | UX Hardening Pass | **Done** |
| **`UX-05`** | **P1** | Narrow / 18p HUD | `#lock-hint` kisses `#warmup-card` on narrow panes; `.hud-roster` has no `max-height` (`public/style.css:197`) | Add scrollable/collapsible roster cap + clean `#lock-hint` vertical clearance | UX Hardening Pass | **Done** |
| **`UX-06`** | **P1** | Cross-Glass Comms | No unread badge on `Clues [Tab]` when teammates share a clue or post a note | Add unread counter badge on `#drawer-btn`, cleared when drawer opens | UX Hardening Pass | **Done** |
| **`UX-07`** | **P1** | Debrief / Replay | `Play Again` / `Back to Lobby` pulls all players out immediately (`server.js:1073-1080`) | Add non-destructive replay confirm / ready indicator (or "Start New Room" link) | UX Hardening Pass | **Done** |
| **`UX-08`** | **P1** | Lobby | No **Leave Room / Back** button in `#lobby-waiting` | Add Leave button clearing saved room state & returning to entry | UX Hardening Pass | **Done** |
| **`UX-09`** | **P1** | Lab Recovery | Empty Lab A/B soft-locks normal multiplayer rooms | Add guarded **Cross to Lab A/B** rescue button when wing has 0 active players | `EPIC-009` | Planned |
| **`UX-10`** | **P1** | Lobby / Airlock | AFK player stalls ready check & 2s Airlock launch indefinitely | Add **Step Away / I'm Back** toggle + stalled AFK prompt timeout | `EPIC-009` | Planned |
| **`UX-11`** | **P1** | Presence & Fun | No "at terminal" viewer indicator or quick reactions across glass | Add floating 3D emotes (`👋 👍 🎉 🤔 ⚡`), walking bob & dock presence dots | `EPIC-006` | Planned |
| **`UX-12`** | **P2** | 3D Co-op Depth | Puzzles mostly open 2D modals | Add Core latching 3D floor-tile grid + Labs glass-wall light relay | `EPIC-005` | Planned |
| **`UX-13`** | **P2** | Entry Ergonomics | No remembered nickname, no Enter submit in `#nickname-input`, no mobile tip | Persist nickname, bind `Enter`, add non-blocking laptop note on small screens | UX Hardening Pass | **Done** |
| **`UX-14`** | **P2** | Localization | English only today | Add **Russian (`locales/ru.json`)** + live **EN / RU** switcher *(EN & RU only)* | `EPIC-009` | Planned |
| **`UX-15`** | **P0** | Stages 3–7 (Success Feedback) | Solver only sees `#puzzle-feedback` for `550ms` ([public/puzzles.js](public/puzzles.js#L555-L561)), teammates only get a small toast ([public/app.js](public/app.js#L380-L382)), and escape jumps straight into `#debrief-dialog` with subtle eyebrow text ([public/index.html](public/index.html#L243)) | Add prominent shared green **Station Cleared** banner (`✓ <Station> cleared by <Name> — X/Y complete`), 2s **ROOM CLEARED** banner naming cleared wing & next room, and bold **MISSION CLEARED** hero celebration (banner + victory chime + high-contrast green header) visible to all players simultaneously | UX Hardening Pass | **Done** |

---

## 5. UX Acceptance Checklist (Release Gate)

Use this checklist before promoting any UX hardening pass or epic to **`https://eot.chyro.net`**:

- [x] **Invite clarity (`UX-01`):** Opening `/r/<code>` makes joining that room the single unmistakable primary action.
- [x] **Refresh resilience (`UX-02`, `UX-03`):** Refreshing mid-game drops the player straight back into their wing and progress; an expired room shows a clear recovery modal.
- [x] **Clean narrow-window layout (`UX-05`):** At `960×720` (half-screen beside Meet/Zoom) and with `18` players simulated, zero HUD elements overlap (`#roster`, `#minimap`, `#warmup-card`, `#lock-hint`, `#toast-stack`, `#station-dock`).
- [x] **Single-cursor clarity:** OS mouse cursor and `#crosshair` are **never** visible simultaneously in either `Look: Mouse` or `Look: Drag` mode.
- [x] **Shared success & celebration feedback (`UX-15`):** Every station clear, room clear, and final mission escape displays a prominent, unmistakable success banner/hero state (plus chime) visible to all players simultaneously.
- [x] **Transition legibility (`UX-04`, `UX-06`):** First-time players immediately understand room splits/advances and notice shared clues/notes without unmuting.
- [x] **Non-destructive debrief (`UX-07`):** One player clicking replay cannot abruptly wipe another player's debrief stats.
- [x] **Zero silent failures:** Disconnected sockets surface `#conn-banner` and inline modal feedback; `0` console/page errors and `0` failed HTTP requests.
- [x] **Automated + live check:** `npm test` passes 100% and a real browser E2E walkthrough passes against the updated build.

---

## 6. Recommended Execution Order

1. ~~**Quick UX Hardening Pass (`UX-01`–`UX-08`, `UX-13`, `UX-15`):**~~ **Done** — fast, high-trust polish closing every P0/P1 entry, refresh, shared success/celebration feedback, HUD-overlap, transition, unread-badge, and debrief gap directly on `https://eot.chyro.net`.
2. **Continue [deliver.md](deliver.md):** `EPIC-006` (`UX-11`) → `EPIC-005` (`UX-12`) → `EPIC-009` (`UX-09`, `UX-10`, `UX-14` EN/RU) → `EPIC-007` (*Abyssal-4*).
