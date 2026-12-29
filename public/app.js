import {
  ROOMS,
  DIFFICULTIES,
  AIRLOCK_HOLD_MS,
  formatTemplate,
  getScenario,
  getRoomObjectiveKey,
  getRoomInteractables
} from '/scenarios/sector8.js?v=ux15';
import { createNetClient, getSavedToken, clearToken, getSavedNickname, saveNickname } from '/net.js?v=ux15';
import { createWorld } from '/world.js?v=ux15';
import { createPuzzleUI, installDialogFallbacks } from '/puzzles.js?v=ux15';
import { sfx, toggleMute } from '/audio.js?v=ux15';

const localesRes = await fetch('/locales/en.json');
const LOCALES = await localesRes.json();
const t = (key, vars) => formatTemplate(LOCALES[key] ?? key, vars);

installDialogFallbacks();
for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('close', () => setTimeout(syncPointerUi, 0));
}

const lobbyDialog = document.getElementById('lobby-dialog');
const lobbyEntry = document.getElementById('lobby-entry');
const lobbyWaiting = document.getElementById('lobby-waiting');
const inviteEntry = document.getElementById('invite-entry');
const inviteCodeDisplay = document.getElementById('invite-code-display');
const inviteJoinBtn = document.getElementById('invite-join-btn');
const switchStandardBtn = document.getElementById('switch-standard-btn');
const standardEntry = document.getElementById('standard-entry');
const nicknameInput = document.getElementById('nickname-input');
const createRoomBtn = document.getElementById('create-room-btn');
const soloPracticeBtn = document.getElementById('solo-practice-btn');
const joinForm = document.getElementById('join-form');
const roomCodeInput = document.getElementById('room-code-input');
const lobbyError = document.getElementById('lobby-error');
const lobbyRoomCode = document.getElementById('lobby-room-code');
const lobbyCopyBtn = document.getElementById('lobby-copy-btn');
const leaveRoomBtn = document.getElementById('leave-room-btn');
const lobbyPlayerList = document.getElementById('lobby-player-list');
const readyBtn = document.getElementById('ready-btn');
const readyStatus = document.getElementById('ready-status');
const diffBtns = [...document.querySelectorAll('.diff-btn')];
const diffSummary = document.getElementById('diff-summary');
const seedInput = document.getElementById('seed-input');
const applySeedBtn = document.getElementById('apply-seed-btn');
const randomSeedBtn = document.getElementById('random-seed-btn');

const hudTop = document.getElementById('hud-top');
const roomBadge = document.getElementById('room-badge');
const diffBadge = document.getElementById('diff-badge');
const roomCodeBadge = document.getElementById('room-code-badge');
const copyLinkBtn = document.getElementById('copy-link-btn');
const timerEl = document.getElementById('timer');
const drawerBtn = document.getElementById('drawer-btn');
const drawerUnreadBadge = document.getElementById('drawer-unread-badge');
const lookModeBtn = document.getElementById('look-mode-btn');
const wuLookText = document.getElementById('wu-look-text');
const controlsBtn = document.getElementById('controls-btn');
const unstuckBtn = document.getElementById('unstuck-btn');
const muteBtn = document.getElementById('mute-btn');
const controlsOverlay = document.getElementById('controls-overlay');

const objectiveBar = document.getElementById('objective-bar');
const objectiveText = document.getElementById('objective-text');
const stageBanner = document.getElementById('stage-banner');
const stageBannerEyebrow = document.getElementById('stage-banner-eyebrow');
const stageBannerTitle = document.getElementById('stage-banner-title');
const stageBannerSub = document.getElementById('stage-banner-sub');
const leverBanner = document.getElementById('lever-banner');
const leverBannerText = document.getElementById('lever-banner-text');
const leverProgressFill = document.getElementById('lever-progress-fill');
const airlockBanner = document.getElementById('airlock-banner');
const airlockBannerText = document.getElementById('airlock-banner-text');
const airlockReadyBtn = document.getElementById('airlock-ready-btn');
const airlockProgressFill = document.getElementById('airlock-progress-fill');
const rosterEl = document.getElementById('roster');
const soloBar = document.getElementById('solo-bar');
const soloHopBtn = document.getElementById('solo-hop-btn');
const soloJumpSelect = document.getElementById('solo-jump-select');
const warmupCard = document.getElementById('warmup-card');
const warmupDismissBtn = document.getElementById('warmup-dismiss-btn');
const minimapWrap = document.getElementById('minimap-wrap');
const minimapCanvas = document.getElementById('minimap');
const minimapCtx = minimapCanvas.getContext('2d');
const minimapLabel = document.getElementById('minimap-label');
const stationDock = document.getElementById('station-dock');
const stationList = document.getElementById('station-list');
const interactPrompt = document.getElementById('interact-prompt');
const interactBtn = document.getElementById('interact-btn');
const interactLabel = document.getElementById('interact-label');
const pingBtn = document.getElementById('ping-btn');
const toastStack = document.getElementById('toast-stack');
const connBanner = document.getElementById('conn-banner');
const crosshairEl = document.getElementById('crosshair');
const lockHintEl = document.getElementById('lock-hint');
let pointerLocked = false;

function syncPointerUi() {
  crosshairEl.classList.toggle('hidden', !pointerLocked);
  const showHint =
    !pointerLocked &&
    roomState?.phase === 'playing' &&
    world.getLookMode() === 'follow' &&
    !document.querySelector('dialog[open]');
  lockHintEl.classList.toggle('hidden', !showHint);
}

const debriefDialog = document.getElementById('debrief-dialog');
const debriefEyebrow = document.getElementById('debrief-eyebrow');
const debriefStats = document.getElementById('debrief-stats');
const debriefVoteStatus = document.getElementById('debrief-vote-status');
const playAgainBtn = document.getElementById('play-again-btn');
const backLobbyBtn = document.getElementById('back-lobby-btn');
const newRoomBtn = document.getElementById('new-room-btn');
const expiredDialog = document.getElementById('expired-dialog');
const expiredHomeBtn = document.getElementById('expired-home-btn');
const expiredCreateBtn = document.getElementById('expired-create-btn');

const pathMatch = window.location.pathname.match(/^\/r\/([A-Za-z0-9]+)/);
let inviteCode = pathMatch ? pathMatch[1].toUpperCase() : null;
if (inviteCode) roomCodeInput.value = inviteCode;

const savedNick = getSavedNickname();
if (savedNick) nicknameInput.value = savedNick;

let myPlayerId = null;
let roomState = null;
let focusedTarget = null;
let serverOffsetMs = 0;
let warmupDismissed = false;
let autoRejoinCode = null;
let unreadDrawerCount = 0;
let rosterCollapsed = false;
let stageBannerTimer = null;
let missionCelebrateTimer = null;
let pendingMissionCelebration = false;
const warmupDone = { look: false, move: false, ping: false };

function setUnreadDrawer(count) {
  unreadDrawerCount = Math.max(0, count);
  drawerUnreadBadge.textContent = unreadDrawerCount > 9 ? '9+' : String(unreadDrawerCount);
  drawerUnreadBadge.classList.toggle('hidden', unreadDrawerCount === 0);
  drawerBtn.classList.toggle('has-unread', unreadDrawerCount > 0);
}

function hideStageBanner() {
  clearTimeout(stageBannerTimer);
  stageBannerTimer = null;
  stageBanner.classList.add('hidden');
}

function showStageBanner({ variant = 'station', eyebrow = '', title = '', sub = '', durationMs = 2800 }) {
  clearTimeout(stageBannerTimer);
  stageBanner.dataset.variant = variant;
  stageBannerEyebrow.textContent = eyebrow;
  stageBannerTitle.textContent = title;
  stageBannerSub.textContent = sub;
  stageBannerSub.classList.toggle('hidden', !sub);
  // Restart animation cleanly
  stageBanner.classList.add('hidden');
  void stageBanner.offsetWidth;
  stageBanner.classList.remove('hidden');
  stageBannerTimer = setTimeout(() => {
    stageBanner.classList.add('hidden');
    stageBannerTimer = null;
  }, durationMs);
}

function renderLobbyEntryMode() {
  lobbyError.className = 'form-error';
  if (inviteCode) {
    inviteCodeDisplay.textContent = inviteCode;
    inviteJoinBtn.textContent = `Join Room ${inviteCode}`;
    inviteEntry.classList.remove('hidden');
    standardEntry.classList.add('hidden');
  } else {
    inviteEntry.classList.add('hidden');
    standardEntry.classList.remove('hidden');
  }
}

function getEffectiveNickname(fallback = 'Explorer') {
  const nick = nicknameInput.value.trim() || getSavedNickname() || fallback;
  saveNickname(nick);
  nicknameInput.value = nick;
  return nick;
}

function resetToEntryScreen(clearUrl = true) {
  clearTimeout(missionCelebrateTimer);
  missionCelebrateTimer = null;
  pendingMissionCelebration = false;
  hideStageBanner();
  puzzleUI.closeAll();
  if (debriefDialog.open) debriefDialog.close();
  if (expiredDialog.open) expiredDialog.close();
  world.setActive(false);
  hudTop.classList.add('hidden');
  objectiveBar.classList.add('hidden');
  rosterEl.classList.add('hidden');
  soloBar.classList.add('hidden');
  warmupCard.classList.add('hidden');
  minimapWrap.classList.add('hidden');
  stationDock.classList.add('hidden');
  interactPrompt.classList.add('hidden');
  leverBanner.classList.add('hidden');
  airlockBanner.classList.add('hidden');
  controlsOverlay.classList.add('hidden');
  document.body.classList.remove('solo-mode');
  roomState = null;
  myPlayerId = null;
  autoRejoinCode = null;
  setUnreadDrawer(0);
  if (clearUrl) {
    inviteCode = null;
    roomCodeInput.value = '';
    history.replaceState(null, '', `/${window.location.search}`);
  }
  lobbyWaiting.classList.add('hidden');
  lobbyEntry.classList.remove('hidden');
  lobbyError.textContent = '';
  renderLobbyEntryMode();
  if (!lobbyDialog.open) lobbyDialog.showModal();
  nicknameInput.focus();
  syncPointerUi();
}

function openRoomExpiredModal(code) {
  if (code) clearToken(code);
  net.cancelReconnect();
  clearTimeout(missionCelebrateTimer);
  missionCelebrateTimer = null;
  pendingMissionCelebration = false;
  hideStageBanner();
  puzzleUI.closeAll();
  if (debriefDialog.open) debriefDialog.close();
  if (lobbyDialog.open) lobbyDialog.close();
  world.setActive(false);
  hudTop.classList.add('hidden');
  objectiveBar.classList.add('hidden');
  rosterEl.classList.add('hidden');
  soloBar.classList.add('hidden');
  warmupCard.classList.add('hidden');
  minimapWrap.classList.add('hidden');
  stationDock.classList.add('hidden');
  interactPrompt.classList.add('hidden');
  leverBanner.classList.add('hidden');
  airlockBanner.classList.add('hidden');
  document.body.classList.remove('solo-mode');
  roomState = null;
  myPlayerId = null;
  autoRejoinCode = null;
  setUnreadDrawer(0);
  if (!expiredDialog.open) expiredDialog.showModal();
  syncPointerUi();
}

function markWarmup(action) {
  if (warmupDismissed || warmupDone[action]) return;
  warmupDone[action] = true;
  const el = document.getElementById(`wu-${action}`);
  if (el) {
    el.classList.add('done');
    const chk = el.querySelector('.wu-check');
    if (chk) chk.textContent = '✓';
  }
  sfx.click();
  if (warmupDone.look && warmupDone.move && warmupDone.ping) {
    showToast('Controls mastered! Explore and escape together.', 2600);
    setTimeout(() => {
      warmupDismissed = true;
      warmupCard.classList.add('hidden');
    }, 1800);
  }
}

function drawMinimap() {
  if (!roomState || roomState.phase !== 'playing') return;
  const pose = world.getCameraPose();
  const isLab = pose.wing === 'lab_a' || pose.wing === 'lab_b';
  const b = isLab
    ? { minX: -10, maxX: 10, minZ: -14, maxZ: 0 }
    : ROOMS[pose.wing]?.bounds || ROOMS.intake.bounds;

  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  const pad = 12;
  const spanX = b.maxX - b.minX;
  const spanZ = b.maxZ - b.minZ;
  const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
  const offX = (w - spanX * scale) / 2;
  const offZ = (h - spanZ * scale) / 2;
  const tx = (x) => offX + (x - b.minX) * scale;
  const tz = (z) => offZ + (z - b.minZ) * scale;

  minimapCtx.clearRect(0, 0, w, h);
  minimapCtx.fillStyle = '#0b1424';
  minimapCtx.fillRect(0, 0, w, h);

  // Room floor bounds
  minimapCtx.fillStyle = '#18253b';
  minimapCtx.strokeStyle = isLab ? '#38bdf8' : ROOMS[pose.wing]?.accent || '#38bdf8';
  minimapCtx.lineWidth = 2;
  minimapCtx.fillRect(tx(b.minX), tz(b.minZ), spanX * scale, spanZ * scale);
  minimapCtx.strokeRect(tx(b.minX), tz(b.minZ), spanX * scale, spanZ * scale);

  // Glass divider for Observation Labs
  if (isLab) {
    minimapCtx.strokeStyle = 'rgba(125, 211, 252, 0.85)';
    minimapCtx.lineWidth = 2;
    minimapCtx.setLineDash([4, 3]);
    minimapCtx.beginPath();
    minimapCtx.moveTo(tx(0), tz(-14));
    minimapCtx.lineTo(tx(0), tz(0));
    minimapCtx.stroke();
    minimapCtx.setLineDash([]);
  }

  // Obstacles
  const obsRooms = isLab ? [ROOMS.lab_a, ROOMS.lab_b] : [ROOMS[pose.wing]].filter(Boolean);
  minimapCtx.fillStyle = '#334155';
  for (const r of obsRooms) {
    for (const ob of r.obstacles) {
      minimapCtx.fillRect(
        tx(ob.minX),
        tz(ob.minZ),
        (ob.maxX - ob.minX) * scale,
        (ob.maxZ - ob.minZ) * scale
      );
    }
  }

  // Interactable station dots
  const sc = getScenario(roomState.difficulty, roomState.seed);
  const items = isLab
    ? [...getRoomInteractables('lab_a', roomState.difficulty, roomState.seed), ...getRoomInteractables('lab_b', roomState.difficulty, roomState.seed)]
    : getRoomInteractables(pose.wing, roomState.difficulty, roomState.seed);
  for (const it of items) {
    let color = it.accent || '#38bdf8';
    if (it.kind === 'puzzle' && roomState.puzzles[it.id]?.solved) color = '#34d399';
    else if (it.kind === 'clue' && sc.clues[it.id] && roomState.clues[it.id]?.discovered) color = '#94a3b8';
    minimapCtx.fillStyle = color;
    minimapCtx.beginPath();
    minimapCtx.arc(tx(it.position.x), tz(it.position.z), it.kind === 'clue' ? 2.6 : 3.5, 0, Math.PI * 2);
    minimapCtx.fill();
  }

  // Remote players in view
  for (const p of roomState.players) {
    if (p.id === myPlayerId || !p.connected) continue;
    const sameView = isLab ? (p.wing === 'lab_a' || p.wing === 'lab_b') : p.wing === pose.wing;
    if (!sameView) continue;
    minimapCtx.fillStyle = p.color;
    minimapCtx.beginPath();
    minimapCtx.arc(tx(p.pose.x), tz(p.pose.z), 3.8, 0, Math.PI * 2);
    minimapCtx.fill();
  }

  // Local player triangle facing yaw (forward = -sin(yaw), -cos(yaw))
  const lx = tx(pose.x);
  const lz = tz(pose.z);
  const fx = -Math.sin(pose.yaw);
  const fz = -Math.cos(pose.yaw);
  minimapCtx.fillStyle = '#ffffff';
  minimapCtx.beginPath();
  minimapCtx.moveTo(lx + fx * 7, lz + fz * 7);
  minimapCtx.lineTo(lx - fz * 4 - fx * 4, lz + fx * 4 - fz * 4);
  minimapCtx.lineTo(lx + fz * 4 - fx * 4, lz - fx * 4 - fz * 4);
  minimapCtx.closePath();
  minimapCtx.fill();

  minimapLabel.textContent = isLab ? 'Lab A | Glass | Lab B' : t(ROOMS[pose.wing]?.shortKey || pose.wing);
}

function formatMs(ms) {
  if (ms == null || !Number.isFinite(ms)) return '--:--';
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(totalSec / 60)).padStart(2, '0')}:${String(totalSec % 60).padStart(2, '0')}`;
}

function showToast(text, duration = 4200) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  toastStack.appendChild(el);
  setTimeout(() => el.remove(), duration);
}

function inviteUrl() {
  if (!roomState) return window.location.href;
  return `${window.location.origin}/r/${roomState.code}`;
}

async function copyInvite() {
  const url = inviteUrl();
  try {
    await navigator.clipboard.writeText(url);
    showToast(`Copied link: ${url}`, 2600);
  } catch {
    showToast(`Invite link: ${url}`, 4000);
  }
}

const net = createNetClient({
  onStatus(status) {
    if (status === 'closed') connBanner.classList.remove('hidden');
    else if (status === 'open') connBanner.classList.add('hidden');
  },
  onMessage(msg) {
    if (msg.type === 'welcome') {
      autoRejoinCode = null;
      inviteCode = msg.roomCode;
      myPlayerId = msg.playerId;
      roomState = msg.state;
      serverOffsetMs = (msg.state.serverTime || Date.now()) - Date.now();
      history.replaceState(null, '', `/r/${msg.roomCode}${window.location.search}`);
      lobbyError.textContent = '';
      lobbyError.className = 'form-error';
      if (expiredDialog.open) expiredDialog.close();
      renderAll(true);
      if (msg.reconnected) showToast('Welcome back — position and progress restored.', 3600);
    } else if (msg.type === 'state') {
      const prevPhase = roomState?.phase;
      roomState = msg.state;
      serverOffsetMs = (msg.state.serverTime || Date.now()) - Date.now();
      if (prevPhase && prevPhase !== 'playing' && roomState.phase === 'playing') {
        setUnreadDrawer(0);
        clearTimeout(missionCelebrateTimer);
        missionCelebrateTimer = null;
        pendingMissionCelebration = false;
      }
      renderAll(false);
      handleEvent(msg.event, prevPhase);
    } else if (msg.type === 'poses') {
      world.applyPoses(msg.poses);
    } else if (msg.type === 'puzzle_result') {
      puzzleUI.handlePuzzleResult(msg);
    } else if (msg.type === 'error') {
      const text = msg.key ? t(msg.key) : msg.message;
      if (msg.key === 'error.room_not_found' && (roomState || autoRejoinCode)) {
        openRoomExpiredModal(roomState?.code || autoRejoinCode);
      } else if (roomState) {
        showToast(text);
      } else {
        lobbyError.className = 'form-error';
        lobbyError.textContent = text;
      }
      sfx.error();
    }
  }
});

const puzzleUI = createPuzzleUI({
  t,
  send: (p) => {
    const ok = net.send(p);
    if (!ok) {
      const fb = document.getElementById('puzzle-feedback');
      if (fb) {
        fb.className = 'form-error';
        fb.textContent = 'Disconnected from server — please restart or refresh.';
      }
      showToast('Disconnected from server — reconnecting…', 3000);
    }
    return ok;
  },
  onFeedback: (kind) => (kind === 'ok' ? sfx.unlock() : sfx.error()),
  onDrawerOpen: () => setUnreadDrawer(0)
});

function interactWith(target) {
  if (!target || !roomState || roomState.phase !== 'playing') return;
  world.exitLock();
  sfx.click();
  if (target.kind === 'clue') puzzleUI.openClue(target.id);
  else if (target.kind === 'puzzle') puzzleUI.openPuzzle(target.id);
  else if (target.kind === 'lever') net.send({ type: 'lever_arm', leverId: target.id });
  syncPointerUi();
}

const world = createWorld(document.getElementById('scene'), {
  onInteract: interactWith,
  onPing: (pt) => { sfx.ping(); net.send({ type: 'ping_3d', ...pt }); },
  onPose: (pose) => net.sendPose(pose),
  onStep: () => sfx.step(),
  onWarmupAction: markWarmup,
  onPointerLockChange: (locked) => {
    pointerLocked = locked;
    syncPointerUi();
  },
  onTargetChange: (tgt) => {
    focusedTarget = tgt;
    if (tgt && roomState?.phase === 'playing') {
      interactLabel.textContent = t(tgt.shortKey || tgt.id);
      interactPrompt.classList.remove('hidden');
    } else {
      interactPrompt.classList.add('hidden');
    }
  }
});

function handleEvent(ev, prevPhase) {
  if (!ev) return;
  const sc = getScenario(roomState?.difficulty || 'medium', roomState?.seed);
  const me = roomState?.players?.find((p) => p.id === myPlayerId);
  const drawerOpen = document.getElementById('drawer-dialog')?.open;

  if (ev.kind === 'difficulty_changed') {
    showToast(`Difficulty set to ${t(DIFFICULTIES[ev.difficulty]?.labelKey || ev.difficulty)}`, 2400);
  } else if (ev.kind === 'seed_changed') {
    showToast(`Seed set to ${ev.seed} — fresh clues generated!`, 2600);
  } else if (ev.kind === 'toast' && ev.key) {
    showToast(t(ev.key));
  } else if (ev.kind === 'split_labs') {
    sfx.door();
    puzzleUI.closeAll();
    const myWing = me?.wing === 'lab_b' ? 'lab_b' : 'lab_a';
    showStageBanner({
      variant: 'room',
      eyebrow: 'ROOM 1 CLEARED · BULKHEAD ENGAGED',
      title: `Welcome to ${t(ROOMS[myWing]?.nameKey || myWing)}`,
      sub: 'You hold the opposite wing’s schematic — share it across the glass!',
      durationMs: 3200
    });
  } else if (ev.kind === 'enter_core') {
    sfx.door();
    puzzleUI.closeAll();
    showStageBanner({
      variant: 'room',
      eyebrow: 'ROOM 2 CLEARED · LABS COMPLETE',
      title: 'Room 3: The Server Core',
      sub: 'Solve all 4 stations in parallel, then unlock the Central Core Console.',
      durationMs: 3200
    });
  } else if (ev.kind === 'enter_airlock') {
    sfx.door();
    puzzleUI.closeAll();
    showStageBanner({
      variant: 'room',
      eyebrow: 'ROOM 3 CLEARED · CORE UNLOCKED',
      title: 'Room 4: Escape Airlock',
      sub: 'Recall all 4 Room Seals at the pedestal, then launch together!',
      durationMs: 3200
    });
  } else if (ev.kind === 'airlock_unlocked') {
    sfx.unlock();
    const solver = `${ev.symbol ? `${ev.symbol} ` : ''}${ev.by || 'Team'}`;
    showStageBanner({
      variant: 'station',
      eyebrow: 'AIRLOCK ARMED · READY FOR LAUNCH',
      title: `✓ ${t(ev.puzzleShortKey || 'puzzle.airlock_recall.short')} cleared by ${solver}`,
      sub: 'Everyone click Ready for Launch (2s hold)!',
      durationMs: 3400
    });
  } else if (ev.kind === 'airlock_cancelled') {
    sfx.error();
    showToast(t('toast.airlock_cancelled'), 3500);
  } else if (ev.kind === 'clue_discovered') {
    sfx.clue();
  } else if (ev.kind === 'clue_shared') {
    sfx.clue();
    const clue = sc.clues[ev.clueId];
    if (!drawerOpen && ev.by !== me?.nickname) setUnreadDrawer(unreadDrawerCount + 1);
    showToast(`${ev.symbol} ${ev.by} shared "${clue ? t(clue.shortKey) : ev.clueId}" across the glass!`, 5000);
  } else if (ev.kind === 'note_posted' && ev.note) {
    if (!drawerOpen && ev.note.author !== me?.nickname) setUnreadDrawer(unreadDrawerCount + 1);
    showToast(`${ev.note.symbol} ${ev.note.author}: ${ev.note.text}`, 4500);
  } else if (ev.kind === 'ping' && ev.ping) {
    sfx.ping();
    showToast(`${ev.ping.symbol} ${ev.ping.author} pinged ${ev.ping.targetId ? 'a station' : 'ahead'}`, 2600);
  } else if (ev.kind === 'puzzle_solved') {
    sfx.unlock();
    const solver = `${ev.symbol ? `${ev.symbol} ` : ''}${ev.by || 'Team'}`;
    const stationLabel = t(ev.puzzleShortKey || ev.puzzleId || 'Station');
    const progText = ev.totalCount ? ` · ${ev.solvedCount}/${ev.totalCount} COMPLETE` : '';
    showStageBanner({
      variant: 'station',
      eyebrow: `STATION CLEARED${progText}`,
      title: `✓ ${stationLabel} cleared by ${solver}`,
      sub: ev.key ? t(ev.key) : '',
      durationMs: 3200
    });
  } else if (ev.kind === 'lever_armed') {
    sfx.lever();
    const lv = sc.levers[ev.leverId];
    showToast(`${lv ? t(lv.shortKey) : ev.leverId} ${t('toast.lever_armed')}`, 4500);
  } else if (ev.kind === 'lever_expired') {
    sfx.error();
    showToast(t('toast.lever_expired'), 4000);
  } else if (ev.kind === 'escaped' && prevPhase !== 'escaped') {
    sfx.escape();
    puzzleUI.closeAll();
    world.exitLock();
    pendingMissionCelebration = true;
    const diffLabel = t(DIFFICULTIES[ev.difficulty || roomState?.difficulty]?.labelKey || 'Medium').toUpperCase();
    showStageBanner({
      variant: 'mission',
      eyebrow: `SECTOR 8 ESCAPED · ${diffLabel}`,
      title: '✓ MISSION CLEARED',
      sub: 'Bulkheads open — your whole team escaped together!',
      durationMs: 1700
    });
    clearTimeout(missionCelebrateTimer);
    missionCelebrateTimer = setTimeout(() => {
      missionCelebrateTimer = null;
      pendingMissionCelebration = false;
      hideStageBanner();
      if (roomState?.phase === 'escaped' && !debriefDialog.open) {
        debriefDialog.showModal();
        syncPointerUi();
      }
    }, 1550);
  } else if (ev.kind === 'replay_vote' && ev.vote) {
    const label = ev.vote === 'back_to_lobby' ? 'voted Back to Lobby' : 'voted Play Again';
    showToast(`${ev.by} ${label}`, 2400);
  }
}

function renderStationDock(me) {
  if (!me || roomState.phase !== 'playing') return;
  const sc = getScenario(roomState.difficulty, roomState.seed);
  const items = getRoomInteractables(me.wing, roomState.difficulty, roomState.seed);
  stationList.innerHTML = '';
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dock-btn';

    const label = document.createElement('span');
    label.textContent = t(item.shortKey);
    const status = document.createElement('span');
    status.className = 'dock-status';

    if (item.kind === 'clue') {
      const c = roomState.clues[item.id];
      if (c?.shared && sc.clues[item.id]?.initialVisibility !== 'all') {
        btn.classList.add('solved');
        status.textContent = 'Shared';
      } else if (c?.discovered) status.textContent = 'Seen';
      else status.textContent = 'Clue';
    } else if (item.kind === 'puzzle') {
      const p = roomState.puzzles[item.id];
      if (p?.solved) {
        btn.classList.add('solved');
        status.textContent = 'Solved';
      } else status.textContent = 'Open';
    } else if (item.kind === 'lever') {
      const lv = roomState.levers[item.id];
      const armed = lv?.armedUntil > Date.now() + serverOffsetMs;
      if (armed) { btn.classList.add('armed'); status.textContent = 'ARMED'; }
      else if (lv?.unlocked) status.textContent = 'PULL';
      else { btn.disabled = true; status.textContent = 'Locked'; }
    }

    btn.append(label, status);
    btn.addEventListener('click', () => interactWith(item));
    stationList.appendChild(btn);
  }
}

function renderAll(forceSnap = false) {
  if (!roomState) return;
  const me = roomState.players.find((p) => p.id === myPlayerId);
  const phase = roomState.phase;
  const diffDef = DIFFICULTIES[roomState.difficulty] || DIFFICULTIES.medium;

  world.applyState(roomState, myPlayerId, forceSnap);
  puzzleUI.updateState(roomState);

  if (phase === 'lobby') {
    world.setActive(false);
    hudTop.classList.add('hidden');
    objectiveBar.classList.add('hidden');
    rosterEl.classList.add('hidden');
    soloBar.classList.add('hidden');
    warmupCard.classList.add('hidden');
    minimapWrap.classList.add('hidden');
    stationDock.classList.add('hidden');
    interactPrompt.classList.add('hidden');
    leverBanner.classList.add('hidden');
    airlockBanner.classList.add('hidden');
    if (debriefDialog.open) debriefDialog.close();
    if (!lobbyDialog.open) lobbyDialog.showModal();

    lobbyEntry.classList.add('hidden');
    lobbyWaiting.classList.remove('hidden');
    lobbyRoomCode.textContent = roomState.code;

    diffBtns.forEach((b) => b.classList.toggle('active', b.dataset.diff === roomState.difficulty));
    diffSummary.textContent = t(diffDef.subKey);
    if (document.activeElement !== seedInput) {
      seedInput.value = roomState.seed || '';
    }

    lobbyPlayerList.innerHTML = '';
    for (const p of roomState.players) {
      const chip = document.createElement('div');
      chip.className = `lobby-player-chip${p.ready ? ' ready' : ''}`;
      chip.style.opacity = p.connected ? '1' : '0.45';
      chip.innerHTML = `<span style="color:${p.color}">${p.symbol}</span><span></span><span class="small muted">${p.ready ? '✓ Ready' : 'Waiting'}</span>`;
      chip.children[1].textContent = p.nickname + (p.id === myPlayerId ? ' (you)' : '');
      lobbyPlayerList.appendChild(chip);
    }

    const connected = roomState.players.filter((p) => p.connected);
    const readyCount = connected.filter((p) => p.ready).length;
    if (roomState.soloMode) {
      readyBtn.textContent = me?.ready ? 'Cancel Ready' : 'Start Solo Practice';
      readyStatus.textContent = 'Solo mode — starts immediately';
    } else {
      readyBtn.textContent = me?.ready ? 'Cancel Ready' : "I'm Ready";
      readyStatus.textContent = `${readyCount}/${connected.length} ready` + (connected.length < 2 ? ' (need 2+)' : '');
    }
  } else if (phase === 'playing') {
    if (lobbyDialog.open) lobbyDialog.close();
    if (debriefDialog.open) debriefDialog.close();
    world.setActive(true);
    hudTop.classList.remove('hidden');
    objectiveBar.classList.remove('hidden');
    rosterEl.classList.remove('hidden');
    minimapWrap.classList.remove('hidden');
    if (!warmupDismissed) warmupCard.classList.remove('hidden');
    stationDock.classList.remove('hidden');

    const wing = me?.wing || 'intake';
    document.body.classList.toggle('solo-mode', Boolean(roomState.soloMode));
    if (roomState.soloMode) {
      soloBar.classList.remove('hidden');
      const inLabs = wing === 'lab_a' || wing === 'lab_b';
      soloHopBtn.classList.toggle('hidden', !inLabs);
      soloHopBtn.textContent = wing === 'lab_a' ? 'Hop to Lab B' : 'Hop to Lab A';
      for (const opt of soloJumpSelect.options) {
        if (opt.value === 'core' || opt.value === 'airlock') {
          opt.disabled = !roomState.roomsOrder?.includes(opt.value);
        }
      }
    } else {
      soloBar.classList.add('hidden');
    }
    const roomDef = ROOMS[wing];
    roomBadge.textContent = t(roomDef.shortKey);
    roomBadge.style.borderColor = roomDef.accent;
    roomBadge.style.color = roomDef.accent;
    diffBadge.textContent = t(diffDef.labelKey);
    roomCodeBadge.textContent = roomState.code;
    objectiveText.textContent = t(getRoomObjectiveKey(wing, roomState.difficulty));

    rosterEl.innerHTML = '';
    const rosterHeader = document.createElement('button');
    rosterHeader.type = 'button';
    rosterHeader.className = 'roster-header';
    rosterHeader.setAttribute('aria-expanded', String(!rosterCollapsed));
    rosterHeader.innerHTML = `<span>Team (${roomState.players.length})</span><span>${rosterCollapsed ? '▸' : '▾'}</span>`;
    rosterHeader.addEventListener('click', () => {
      rosterCollapsed = !rosterCollapsed;
      rosterList.classList.toggle('collapsed', rosterCollapsed);
      rosterHeader.setAttribute('aria-expanded', String(!rosterCollapsed));
      rosterHeader.lastElementChild.textContent = rosterCollapsed ? '▸' : '▾';
    });
    const rosterList = document.createElement('div');
    rosterList.className = `roster-list${rosterCollapsed ? ' collapsed' : ''}`;
    for (const p of roomState.players) {
      const row = document.createElement('div');
      row.className = `roster-item${p.connected ? '' : ' disconnected'}`;
      const sym = document.createElement('span'); sym.style.color = p.color; sym.textContent = p.symbol;
      const name = document.createElement('span'); name.textContent = p.nickname;
      const w = document.createElement('span'); w.className = 'roster-wing';
      w.textContent = roomState.airlock?.unlocked && p.wing === 'airlock'
        ? (p.airlockReady ? 'READY' : 'WAIT')
        : t(ROOMS[p.wing]?.shortKey || p.wing);
      row.append(sym, name, w);
      rosterList.appendChild(row);
    }
    rosterEl.append(rosterHeader, rosterList);

    if (roomState.airlock?.unlocked && wing === 'airlock') {
      airlockBanner.classList.remove('hidden');
      const connectedAir = roomState.players.filter((p) => p.connected);
      const readyAir = connectedAir.filter((p) => p.airlockReady).length;
      airlockReadyBtn.textContent = me?.airlockReady ? 'Cancel Launch' : 'Ready for Launch';
      if (roomState.airlock.launchAt <= 0) {
        airlockBannerText.textContent = `Airlock armed! ${readyAir}/${connectedAir.length} ready for launch.`;
        airlockProgressFill.style.width = `${(readyAir / Math.max(1, connectedAir.length)) * 100}%`;
      }
    } else {
      airlockBanner.classList.add('hidden');
    }

    renderStationDock(me);
  } else if (phase === 'escaped') {
    world.setActive(false);
    puzzleUI.closeAll();
    if (lobbyDialog.open) lobbyDialog.close();
    leverBanner.classList.add('hidden');
    airlockBanner.classList.add('hidden');
    soloBar.classList.add('hidden');
    warmupCard.classList.add('hidden');
    minimapWrap.classList.add('hidden');
    interactPrompt.classList.add('hidden');
    document.body.classList.remove('solo-mode');
    if (!debriefDialog.open && !pendingMissionCelebration) debriefDialog.showModal();

    const totalMs = roomState.escapedAt && roomState.startedAt ? roomState.escapedAt - roomState.startedAt : 0;
    debriefEyebrow.textContent = `Sector 8 Cleared · ${t(diffDef.labelKey)} · Seed ${roomState.seed}`;
    const stats = [
      { label: 'Total Time', value: formatMs(totalMs) },
      { label: 'Room 1: Intake', value: formatMs(roomState.splits?.intakeMs) },
      { label: 'Room 2: Labs', value: formatMs(roomState.splits?.labsMs) }
    ];
    if (roomState.roomsOrder?.includes('core')) {
      stats.push({ label: 'Room 3: Core', value: formatMs(roomState.splits?.coreMs) });
      stats.push({ label: 'Room 4: Airlock', value: formatMs(roomState.splits?.airlockMs) });
    }
    stats.push({ label: 'Hints Used', value: String(roomState.stats?.hintsUsed ?? 0) });
    stats.push({ label: 'Clues Found', value: String(roomState.stats?.cluesDiscovered ?? 0) });
    stats.push({ label: 'Clues Shared', value: String(roomState.stats?.cluesShared ?? 0) });
    stats.push({ label: 'Pings & Notes', value: `${roomState.stats?.pingsSent ?? 0} / ${roomState.stats?.notesPosted ?? 0}` });
    stats.push({ label: 'Seed', value: String(roomState.seed || '') });

    debriefStats.innerHTML = '';
    for (const s of stats) {
      const card = document.createElement('div');
      card.className = 'stat-card';
      card.innerHTML = `<div class="stat-value">${s.value}</div><div class="stat-label">${s.label}</div>`;
      debriefStats.appendChild(card);
    }

    const connected = roomState.players.filter((p) => p.connected);
    const voted = connected.filter((p) => p.replayVote);
    const lobbyVotes = voted.filter((p) => p.replayVote === 'back_to_lobby').length;
    const myVote = me?.replayVote || null;
    playAgainBtn.classList.toggle('btn-voted', myVote === 'play_again');
    backLobbyBtn.classList.toggle('btn-voted', myVote === 'back_to_lobby');
    playAgainBtn.textContent = myVote === 'play_again' ? '✓ Voted: Play Again' : 'Play Again';
    backLobbyBtn.textContent = myVote === 'back_to_lobby' ? '✓ Voted: Lobby' : 'Back to Lobby';
    if (connected.length <= 1) {
      debriefVoteStatus.textContent = '';
    } else if (voted.length === 0) {
      debriefVoteStatus.textContent = 'Take your time — the next round starts once everyone votes.';
    } else {
      const note = lobbyVotes > 0 ? ' (heading to Lobby)' : '';
      debriefVoteStatus.textContent = `${voted.length}/${connected.length} teammates ready for next round${note} — waiting for others.`;
    }
  }
  syncPointerUi();
}

setInterval(() => {
  if (!roomState || roomState.phase !== 'playing') return;
  const now = Date.now() + serverOffsetMs;
  if (roomState.startedAt) timerEl.textContent = formatMs(now - roomState.startedAt);

  const leverWin = roomState.leverWindowMs || 8000;
  const activeLever = Object.entries(roomState.levers || {}).find(([, lv]) => lv.armedUntil > now);
  if (activeLever) {
    const [id, lv] = activeLever;
    const sc = getScenario(roomState.difficulty, roomState.seed);
    const remainingMs = Math.max(0, lv.armedUntil - now);
    leverBanner.classList.remove('hidden');
    leverBannerText.textContent = `${t(sc.levers[id]?.shortKey || id)} ARMED by ${lv.armedBy} — ${(remainingMs / 1000).toFixed(1)}s left!`;
    leverProgressFill.style.width = `${Math.min(100, (remainingMs / leverWin) * 100)}%`;
  } else {
    leverBanner.classList.add('hidden');
  }

  if (roomState.airlock?.launchAt > now) {
    const rem = Math.max(0, roomState.airlock.launchAt - now);
    airlockBannerText.textContent = `LAUNCHING IN ${(rem / 1000).toFixed(1)}s…`;
    airlockProgressFill.style.width = `${Math.min(100, ((AIRLOCK_HOLD_MS - rem) / AIRLOCK_HOLD_MS) * 100)}%`;
  }

  drawMinimap();
}, 100);

createRoomBtn.addEventListener('click', () => {
  lobbyError.textContent = '';
  net.createRoom(getEffectiveNickname('Explorer'), false);
});

soloPracticeBtn.addEventListener('click', () => {
  lobbyError.textContent = '';
  net.createRoom(getEffectiveNickname('Host'), true);
});

inviteJoinBtn.addEventListener('click', () => {
  if (!inviteCode) return;
  lobbyError.textContent = '';
  net.joinRoom(inviteCode, getEffectiveNickname('Explorer'));
});

switchStandardBtn.addEventListener('click', () => {
  inviteCode = null;
  roomCodeInput.value = '';
  history.replaceState(null, '', `/${window.location.search}`);
  renderLobbyEntryMode();
});

nicknameInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  lobbyError.textContent = '';
  if (inviteCode) {
    net.joinRoom(inviteCode, getEffectiveNickname('Explorer'));
  } else if (roomCodeInput.value.trim()) {
    net.joinRoom(roomCodeInput.value.trim().toUpperCase(), getEffectiveNickname('Explorer'));
  } else {
    net.createRoom(getEffectiveNickname('Explorer'), false);
  }
});

leaveRoomBtn.addEventListener('click', () => {
  if (roomState?.code) clearToken(roomState.code);
  net.leaveRoom();
  resetToEntryScreen(true);
});

soloHopBtn.addEventListener('click', () => net.send({ type: 'solo_switch_lab' }));

soloJumpSelect.addEventListener('change', () => {
  const roomId = soloJumpSelect.value;
  if (!roomId) return;
  net.send({ type: 'solo_jump_room', roomId });
  soloJumpSelect.value = '';
});

warmupDismissBtn.addEventListener('click', () => {
  warmupDismissed = true;
  warmupCard.classList.add('hidden');
});

joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = roomCodeInput.value.trim().toUpperCase();
  if (!code) { lobbyError.textContent = 'Enter a room code to join.'; return; }
  lobbyError.textContent = '';
  net.joinRoom(code, getEffectiveNickname('Explorer'));
});

diffBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    net.send({ type: 'set_difficulty', difficulty: btn.dataset.diff });
  });
});

applySeedBtn.addEventListener('click', () => {
  const val = seedInput.value.trim().toUpperCase();
  if (!val) return;
  net.send({ type: 'set_seed', seed: val });
});

randomSeedBtn.addEventListener('click', () => {
  net.send({ type: 'set_seed', seed: '' });
});

readyBtn.addEventListener('click', () => {
  const me = roomState?.players.find((p) => p.id === myPlayerId);
  net.send({ type: 'set_ready', ready: !me?.ready });
});

airlockReadyBtn.addEventListener('click', () => {
  const me = roomState?.players.find((p) => p.id === myPlayerId);
  net.send({ type: 'airlock_ready', ready: !me?.airlockReady });
});

copyLinkBtn.addEventListener('click', copyInvite);
lobbyCopyBtn.addEventListener('click', copyInvite);
drawerBtn.addEventListener('click', () => { world.exitLock(); puzzleUI.toggleDrawer(); syncPointerUi(); });

function applyLookMode(mode, notify = false) {
  const next = mode === 'drag' ? 'drag' : 'follow';
  world.setLookMode(next);
  document.body.dataset.lookMode = next;
  try { localStorage.setItem('e3_look_mode', next); } catch {}
  lookModeBtn.dataset.mode = next;
  lookModeBtn.textContent = next === 'follow' ? 'Look: Mouse' : 'Look: Drag';
  if (wuLookText) {
    wuLookText.textContent = next === 'follow' ? 'Click 3D view & move mouse to look' : 'Drag canvas to look around';
  }
  syncPointerUi();
  if (notify) {
    showToast(next === 'follow' ? 'Camera: Mouse follow (click 3D view)' : 'Camera: Click & drag', 2200);
  }
}

let savedLookMode = 'follow';
try {
  if (localStorage.getItem('e3_look_mode') === 'drag') savedLookMode = 'drag';
} catch {}
applyLookMode(savedLookMode, false);

lookModeBtn.addEventListener('click', () => {
  applyLookMode(world.getLookMode() === 'follow' ? 'drag' : 'follow', true);
});

controlsBtn.addEventListener('click', () => controlsOverlay.classList.toggle('hidden'));
unstuckBtn.addEventListener('click', () => world.teleportToSpawn());
interactBtn.addEventListener('click', () => interactWith(focusedTarget));
pingBtn.addEventListener('click', () => world.triggerPing());
muteBtn.addEventListener('click', () => { muteBtn.setAttribute('aria-pressed', String(toggleMute())); });
playAgainBtn.addEventListener('click', () => {
  const me = roomState?.players?.find((p) => p.id === myPlayerId);
  net.send({ type: 'play_again', cancel: me?.replayVote === 'play_again' });
});
backLobbyBtn.addEventListener('click', () => {
  const me = roomState?.players?.find((p) => p.id === myPlayerId);
  net.send({ type: 'back_to_lobby', cancel: me?.replayVote === 'back_to_lobby' });
});
newRoomBtn.addEventListener('click', () => {
  if (roomState?.code) clearToken(roomState.code);
  net.leaveRoom();
  resetToEntryScreen(true);
  net.createRoom(getEffectiveNickname('Explorer'), false);
});
expiredHomeBtn.addEventListener('click', () => resetToEntryScreen(true));
expiredCreateBtn.addEventListener('click', () => {
  resetToEntryScreen(true);
  net.createRoom(getEffectiveNickname('Explorer'), false);
});

window.addEventListener('keydown', (e) => {
  if (!roomState || roomState.phase !== 'playing') return;
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.code === 'Tab') { e.preventDefault(); world.exitLock(); puzzleUI.toggleDrawer(); syncPointerUi(); }
  else if (e.code === 'KeyM') muteBtn.setAttribute('aria-pressed', String(toggleMute()));
});

renderLobbyEntryMode();
lobbyDialog.showModal();
if (inviteCode && getSavedToken(inviteCode)) {
  autoRejoinCode = inviteCode;
  lobbyError.className = 'form-error form-info';
  lobbyError.textContent = `Rejoining Room ${inviteCode}…`;
  net.joinRoom(inviteCode, getSavedNickname() || 'Explorer');
}
