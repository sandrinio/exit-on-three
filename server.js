import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  SCENARIO_ID,
  SEED_ALPHABET,
  MAX_PLAYERS,
  MIN_PLAYERS_TO_START,
  PING_DURATION_MS,
  AIRLOCK_HOLD_MS,
  DIFFICULTY_IDS,
  AVATAR_PALETTE,
  ROOMS,
  getScenario,
  createInitialPuzzleDraft,
  validatePathGrid,
  clampToRoom
} from './scenarios/sector8.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const MAX_BUFFERED_BYTES = 65536;
const PING_RATE_LIMIT_MS = 500;
const NOTE_RATE_LIMIT_MS = 1000;
const NOTE_MAX_LEN = 180;
const NICKNAME_MAX_LEN = 24;

function generateRoomCode(existing) {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (!existing.has(code)) return code;
  }
  throw new Error('Failed to generate unique room code');
}

function generateSeed(exclude = null) {
  for (let attempt = 0; attempt < 30; attempt++) {
    let seed = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) seed += SEED_ALPHABET[bytes[i] % SEED_ALPHABET.length];
    if (!exclude || seed !== exclude) return seed;
  }
  return 'SEED' + Date.now().toString(36).toUpperCase().slice(-4);
}

function sanitizeSeed(input) {
  if (typeof input !== 'string') return '';
  return input.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12);
}

function sanitizeText(input, maxLen) {
  if (typeof input !== 'string') return '';
  return input.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function pickAvatarSlot(playersMap) {
  const used = new Set();
  for (const p of playersMap.values()) used.add(p.avatarIndex);
  for (let i = 0; i < AVATAR_PALETTE.length; i++) {
    if (!used.has(i)) return i;
  }
  return playersMap.size % AVATAR_PALETTE.length;
}

function cloneDraft(draft) {
  if (Array.isArray(draft)) return [...draft];
  if (draft && typeof draft === 'object') return { ...draft };
  return draft;
}

function createScenarioProgress(difficulty, seed) {
  const scenario = getScenario(difficulty, seed);
  const clues = {};
  for (const c of Object.values(scenario.clues)) {
    clues[c.id] = {
      discovered: false,
      discoveredBy: null,
      visibleTo: c.initialVisibility === 'all' ? ['intake', 'lab_a', 'lab_b', 'core', 'airlock'] : [c.initialVisibility],
      shared: c.initialVisibility === 'all'
    };
  }

  const puzzles = {};
  for (const p of Object.values(scenario.puzzles)) {
    puzzles[p.id] = {
      solved: false,
      solvedAt: null,
      solvedBy: null,
      draft: createInitialPuzzleDraft(p),
      lastEditedBy: null
    };
  }

  const levers = {};
  for (const l of Object.values(scenario.levers)) {
    levers[l.id] = {
      unlocked: false,
      armedUntil: 0,
      armedBy: null
    };
  }

  return { scenario, clues, puzzles, levers };
}

function createInitialRoomState(code, difficulty = 'medium', soloMode = false, seed = null, now = Date.now()) {
  const diffId = DIFFICULTY_IDS.includes(difficulty) ? difficulty : 'medium';
  const roomSeed = sanitizeSeed(seed) || generateSeed();
  const progress = createScenarioProgress(diffId, roomSeed);

  return {
    code,
    scenarioId: SCENARIO_ID,
    difficulty: diffId,
    seed: roomSeed,
    soloMode: Boolean(soloMode),
    scenario: progress.scenario,
    phase: 'lobby', // lobby | playing | escaped
    createdAt: now,
    lastActivityAt: now,
    startedAt: null,
    escapedAt: null,
    splits: { intakeMs: null, labsMs: null, coreMs: null, airlockMs: null },
    doors: { door_intake: false, door_bulkhead: false, door_core: false, door_airlock: false },
    clues: progress.clues,
    puzzles: progress.puzzles,
    levers: progress.levers,
    airlock: { unlocked: false, launchAt: 0 },
    airlockTimer: null,
    notes: [],
    pings: [],
    hintsUsed: new Set(), // deduplicated `${puzzleId}:${tier}`
    playerHints: new Map(), // playerId -> { [puzzleId]: maxTier }
    stats: { cluesDiscovered: 0, cluesShared: 0, pingsSent: 0, notesPosted: 0, wrongAttempts: 0, hintsUsed: 0 },
    players: new Map(),
    tokens: new Map(),
    leverTimers: new Map()
  };
}

function serializeRoomFor(room, viewer) {
  const now = Date.now();
  const activePings = room.pings.filter((p) => p.expiresAt > now);
  room.pings = activePings;

  const visibleClues = {};
  for (const [id, st] of Object.entries(room.clues)) {
    const canSee =
      room.phase === 'escaped' ||
      st.shared ||
      !viewer ||
      st.visibleTo.includes(viewer.wing);
    if (canSee) {
      visibleClues[id] = {
        discovered: st.discovered,
        discoveredBy: st.discoveredBy,
        shared: st.shared,
        visibleTo: [...st.visibleTo]
      };
    }
  }

  const players = [];
  for (const p of room.players.values()) {
    players.push({
      id: p.id,
      nickname: p.nickname,
      color: p.color,
      symbol: p.symbol,
      ready: p.ready,
      airlockReady: p.airlockReady,
      replayVote: p.replayVote || null,
      wing: p.wing,
      connected: p.connected,
      pose: p.pose
    });
  }

  const levers = {};
  for (const [id, l] of Object.entries(room.levers)) {
    levers[id] = {
      unlocked: l.unlocked,
      armedUntil: l.armedUntil > now ? l.armedUntil : 0,
      armedBy: l.armedUntil > now ? l.armedBy : null
    };
  }

  const puzzles = {};
  for (const [id, pz] of Object.entries(room.puzzles)) {
    puzzles[id] = {
      solved: pz.solved,
      solvedAt: pz.solvedAt,
      solvedBy: pz.solvedBy,
      draft: cloneDraft(pz.draft),
      lastEditedBy: pz.lastEditedBy
    };
  }

  const myHints = viewer ? { ...(room.playerHints.get(viewer.id) || {}) } : {};

  return {
    code: room.code,
    scenarioId: room.scenarioId,
    difficulty: room.difficulty,
    seed: room.seed,
    soloMode: Boolean(room.soloMode),
    roomsOrder: [...room.scenario.roomsOrder],
    leverWindowMs: room.scenario.leverWindowMs,
    phase: room.phase,
    serverTime: now,
    startedAt: room.startedAt,
    escapedAt: room.escapedAt,
    splits: { ...room.splits },
    doors: { ...room.doors },
    airlock: {
      unlocked: room.airlock.unlocked,
      launchAt: room.airlock.launchAt > now ? room.airlock.launchAt : 0
    },
    clues: visibleClues,
    puzzles,
    levers,
    myHints,
    notes: room.notes.slice(-30),
    pings: activePings,
    stats: { ...room.stats },
    players
  };
}

function sendJson(ws, payload, allowDrop = false) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  if (allowDrop && ws.bufferedAmount > MAX_BUFFERED_BYTES) return;
  ws.send(JSON.stringify(payload));
}

function validatePuzzleAnswer(puzzleDef, answer, room) {
  switch (puzzleDef.type) {
    case 'keypad': {
      const cleaned = typeof answer === 'string' ? answer.replace(/\D/g, '') : '';
      return { valid: cleaned === puzzleDef.solution, normalized: cleaned.slice(0, puzzleDef.length) };
    }
    case 'toggle_matrix': {
      if (!Array.isArray(answer)) return { valid: false, normalized: null };
      const norm = answer.map(Boolean);
      const valid = norm.length === puzzleDef.solution.length && puzzleDef.solution.every((v, i) => norm[i] === v);
      return { valid, normalized: norm };
    }
    case 'path_grid': {
      if (!Array.isArray(answer)) return { valid: false, normalized: null };
      const norm = answer.map(Boolean);
      return { valid: validatePathGrid(puzzleDef, norm), normalized: norm };
    }
    case 'sequence_order': {
      if (!Array.isArray(answer)) return { valid: false, normalized: null };
      const valid =
        answer.length === puzzleDef.solution.length &&
        puzzleDef.solution.every((id, i) => answer[i] === id);
      return { valid, normalized: [...answer] };
    }
    case 'waveform_match': {
      if (!answer || typeof answer !== 'object') return { valid: false, normalized: null };
      const norm = {
        freq: Number(answer.freq),
        amp: Number(answer.amp),
        phase: Number(answer.phase)
      };
      const t = puzzleDef.target;
      const valid = norm.freq === t.freq && norm.amp === t.amp && norm.phase === t.phase;
      return { valid, normalized: norm };
    }
    case 'logic_quiz': {
      if (!Array.isArray(answer)) return { valid: false, normalized: null };
      const norm = puzzleDef.questions.map((_, i) => (Number.isInteger(answer[i]) ? answer[i] : -1));
      const valid = puzzleDef.questions.every((q, i) => norm[i] === q.answerIndex);
      return { valid, normalized: norm };
    }
    case 'symbol_recall': {
      if (!Array.isArray(answer)) return { valid: false, normalized: null };
      const norm = answer.slice(0, puzzleDef.solution.length);
      const valid =
        norm.length === puzzleDef.solution.length &&
        puzzleDef.solution.every((s, i) => norm[i] === s);
      return { valid, normalized: norm };
    }
    case 'core_console': {
      const valid = puzzleDef.requires.every((id) => room.puzzles[id]?.solved);
      return { valid, normalized: { confirm: true } };
    }
    default:
      return { valid: false, normalized: null };
  }
}

export function createServer(options = {}) {
  const {
    heartbeatMs = 10000,
    disconnectGraceMs = 5000,
    poseBroadcastMs = 66,
    idleRoomTtlMs = 2 * 60 * 60 * 1000,
    airlockHoldMs = AIRLOCK_HOLD_MS
  } = options;

  const app = express();
  const publicDir = path.join(__dirname, 'public');
  const scenariosDir = path.join(__dirname, 'scenarios');
  const localesDir = path.join(__dirname, 'locales');

  const setStaticHeaders = (res, filePath) => {
    if (filePath.includes(`${path.sep}vendor${path.sep}`)) {
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }
  };

  app.use(express.static(publicDir, { setHeaders: setStaticHeaders }));
  app.use('/scenarios', express.static(scenariosDir, { setHeaders: setStaticHeaders }));
  app.use('/locales', express.static(localesDir, { setHeaders: setStaticHeaders }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size, scenarioId: SCENARIO_ID });
  });

  app.get('/r/:code', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const rooms = new Map();
  const socketMeta = new WeakMap();

  function broadcastRoomState(room, event = null) {
    room.lastActivityAt = Date.now();
    for (const p of room.players.values()) {
      if (!p.ws || p.ws.readyState !== WebSocket.OPEN) continue;
      sendJson(p.ws, {
        type: 'state',
        state: serializeRoomFor(room, p),
        event
      });
    }
  }

  function broadcastPoses(room) {
    if (!room.dirtyPoses) return;
    room.dirtyPoses = false;
    const snapshot = [];
    for (const p of room.players.values()) {
      if (!p.connected) continue;
      snapshot.push({ id: p.id, wing: p.wing, pose: p.pose });
    }
    const payload = { type: 'poses', poses: snapshot };
    for (const p of room.players.values()) {
      if (p.connected && p.ws) sendJson(p.ws, payload, true);
    }
  }

  function clearLeverTimer(room, leverId) {
    const existing = room.leverTimers.get(leverId);
    if (existing) {
      clearTimeout(existing);
      room.leverTimers.delete(leverId);
    }
  }

  function clearAirlockTimer(room) {
    if (room.airlockTimer) {
      clearTimeout(room.airlockTimer);
      room.airlockTimer = null;
    }
    room.airlock.launchAt = 0;
  }

  function maybeStartGame(room) {
    if (room.phase !== 'lobby') return;
    const connectedPlayers = [...room.players.values()].filter((p) => p.connected);
    const minPlayers = room.soloMode ? 1 : MIN_PLAYERS_TO_START;
    if (connectedPlayers.length < minPlayers) return;
    if (!connectedPlayers.every((p) => p.ready)) return;

    room.phase = 'playing';
    room.startedAt = Date.now();
    broadcastRoomState(room, { kind: 'toast', key: 'toast.game_started' });
  }

  function destroyRoom(code) {
    const room = rooms.get(code);
    if (!room) return;
    for (const t of room.leverTimers.values()) clearTimeout(t);
    room.leverTimers.clear();
    clearAirlockTimer(room);
    for (const p of room.players.values()) {
      if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
    }
    rooms.delete(code);
  }

  function resetRoomToRound(room, startInPlaying = false) {
    for (const t of room.leverTimers.values()) clearTimeout(t);
    room.leverTimers.clear();
    clearAirlockTimer(room);

    const nextSeed = generateSeed(room.seed);
    const fresh = createInitialRoomState(room.code, room.difficulty, room.soloMode, nextSeed);
    room.seed = fresh.seed;
    room.scenario = fresh.scenario;
    room.phase = startInPlaying ? 'playing' : 'lobby';
    room.startedAt = startInPlaying ? Date.now() : null;
    room.escapedAt = null;
    room.splits = fresh.splits;
    room.doors = fresh.doors;
    room.clues = fresh.clues;
    room.puzzles = fresh.puzzles;
    room.levers = fresh.levers;
    room.airlock = fresh.airlock;
    room.notes = [];
    room.pings = [];
    room.hintsUsed = new Set();
    room.playerHints = new Map();
    room.stats = fresh.stats;

    const intake = ROOMS.intake;
    for (const p of room.players.values()) {
      p.ready = startInPlaying;
      p.airlockReady = false;
      p.replayVote = null;
      p.wing = 'intake';
      p.pose = { x: intake.spawn.x, y: 0, z: intake.spawn.z, yaw: intake.spawn.yaw };
    }
    broadcastRoomState(room, startInPlaying ? { kind: 'toast', key: 'toast.game_started' } : null);
  }

  function getRoomPuzzleProgress(room, roomId) {
    let ids;
    if (roomId === 'lab_a' || roomId === 'lab_b') {
      ids = ['puzzle_lab_a_panel', 'puzzle_lab_b_panel'].filter((id) => room.scenario.puzzles[id]);
    } else if (roomId === 'core') {
      ids = ['puzzle_core_power', 'puzzle_core_timeline', 'puzzle_core_waveform', 'puzzle_core_quiz'].filter(
        (id) => room.scenario.puzzles[id]
      );
    } else {
      ids = Object.values(room.scenario.puzzles)
        .filter((p) => p.roomId === roomId)
        .map((p) => p.id);
    }
    const solvedCount = ids.filter((id) => room.puzzles[id]?.solved).length;
    return { solvedCount, totalCount: ids.length };
  }

  function maybeAdvanceReplay(room) {
    if (room.phase !== 'escaped') return false;
    const connected = [...room.players.values()].filter((p) => p.connected);
    if (connected.length === 0) return false;
    if (!connected.every((p) => p.replayVote)) return false;
    const anyLobby = connected.some((p) => p.replayVote === 'back_to_lobby');
    resetRoomToRound(room, !anyLobby);
    return true;
  }

  function moveTeamToRoom(room, targetRoomId) {
    const r = ROOMS[targetRoomId];
    let idx = 0;
    for (const p of room.players.values()) {
      p.wing = targetRoomId;
      const spreadX = ((idx % 5) - 2) * 0.9;
      const spreadZ = Math.floor(idx / 5) * 0.85;
      const pos = clampToRoom(targetRoomId, r.spawn.x + spreadX, r.spawn.z - spreadZ);
      p.pose = { x: pos.x, y: 0, z: pos.z, yaw: r.spawn.yaw };
      idx++;
    }
  }

  function splitTeamIntoLabs(room) {
    const list = [...room.players.values()];
    list.sort((a, b) => Number(b.connected) - Number(a.connected));
    const connectedCount = list.filter((p) => p.connected).length;
    const labACount = Math.ceil(connectedCount / 2);

    let assignedConnected = 0;
    let labAIdx = 0;
    let labBIdx = 0;
    for (const p of list) {
      let wing;
      if (p.connected) {
        wing = assignedConnected < labACount ? 'lab_a' : 'lab_b';
        assignedConnected++;
      } else {
        wing = labAIdx <= labBIdx ? 'lab_a' : 'lab_b';
      }
      p.wing = wing;
      const r = ROOMS[wing];
      const slot = wing === 'lab_a' ? labAIdx++ : labBIdx++;
      const spreadX = ((slot % 3) - 1) * 0.9;
      const spreadZ = Math.floor(slot / 3) * 0.9;
      const pos = clampToRoom(wing, r.spawn.x + spreadX, r.spawn.z - spreadZ);
      p.pose = { x: pos.x, y: 0, z: pos.z, yaw: r.spawn.yaw };
    }
  }

  function pickCurrentTeamWing(room) {
    if (room.doors.door_core) return 'airlock';
    if (room.doors.door_bulkhead && room.scenario.roomsOrder.includes('core')) return 'core';
    if (room.doors.door_intake) {
      let countA = 0;
      let countB = 0;
      for (const p of room.players.values()) {
        if (!p.connected) continue;
        if (p.wing === 'lab_a') countA++;
        else if (p.wing === 'lab_b') countB++;
      }
      return countA <= countB ? 'lab_a' : 'lab_b';
    }
    return 'intake';
  }

  function evaluateAirlockLaunch(room) {
    if (room.phase !== 'playing' || !room.airlock.unlocked) return;
    const connected = [...room.players.values()].filter((p) => p.connected);
    const allReady = connected.length > 0 && connected.every((p) => p.airlockReady);

    if (!allReady) {
      if (room.airlockTimer) {
        clearAirlockTimer(room);
        broadcastRoomState(room, { kind: 'airlock_cancelled', key: 'toast.airlock_cancelled' });
      }
      return;
    }

    if (room.airlockTimer) return;
    const now = Date.now();
    room.airlock.launchAt = now + airlockHoldMs;
    room.airlockTimer = setTimeout(() => {
      room.airlockTimer = null;
      if (!rooms.has(room.code) || room.phase !== 'playing') return;
      const currentConnected = [...room.players.values()].filter((p) => p.connected);
      if (!currentConnected.every((p) => p.airlockReady)) {
        room.airlock.launchAt = 0;
        broadcastRoomState(room, { kind: 'airlock_cancelled', key: 'toast.airlock_cancelled' });
        return;
      }
      const doneAt = Date.now();
      room.doors.door_airlock = true;
      room.phase = 'escaped';
      room.escapedAt = doneAt;
      room.airlock.launchAt = 0;
      const prevMs = (room.splits.intakeMs || 0) + (room.splits.labsMs || 0) + (room.splits.coreMs || 0);
      room.splits.airlockMs = Math.max(0, doneAt - (room.startedAt || doneAt) - prevMs);
      broadcastRoomState(room, { kind: 'escaped', key: 'toast.escaped', difficulty: room.difficulty, by: null });
    }, airlockHoldMs);
    room.airlockTimer.unref?.();
    broadcastRoomState(room, { kind: 'airlock_countdown', launchAt: room.airlock.launchAt });
  }

  function attachPlayer(ws, room, player) {
    if (player.disconnectTimer) {
      clearTimeout(player.disconnectTimer);
      player.disconnectTimer = null;
    }
    if (player.ws && player.ws !== ws && player.ws.readyState === WebSocket.OPEN) {
      try {
        player.ws.close(4000, 'Replaced by reconnect');
      } catch {
        // ignore
      }
    }
    player.ws = ws;
    player.connected = true;
    socketMeta.set(ws, { roomCode: room.code, playerId: player.id, isAlive: true });
  }

  function handleJoin(ws, msg, isCreate) {
    const nickname = sanitizeText(msg.nickname, NICKNAME_MAX_LEN) || 'Explorer';
    let room;

    if (isCreate) {
      const code = generateRoomCode(rooms);
      room = createInitialRoomState(code, msg.difficulty, Boolean(msg.soloMode), msg.seed);
      rooms.set(code, room);
    } else {
      const code = sanitizeText(msg.roomCode, 12).toUpperCase();
      room = rooms.get(code);
      if (!room) {
        sendJson(ws, { type: 'error', key: 'error.room_not_found', message: 'Room code not found.' });
        return;
      }
    }

    const providedToken = typeof msg.token === 'string' ? msg.token : '';
    if (providedToken && room.tokens.has(providedToken)) {
      const existingId = room.tokens.get(providedToken);
      const existing = room.players.get(existingId);
      if (existing) {
        if (nickname) existing.nickname = nickname;
        attachPlayer(ws, room, existing);
        sendJson(ws, {
          type: 'welcome',
          playerId: existing.id,
          token: existing.token,
          roomCode: room.code,
          reconnected: true,
          state: serializeRoomFor(room, existing)
        });
        broadcastRoomState(room, { kind: 'player_reconnected', playerId: existing.id, nickname: existing.nickname });
        return;
      }
    }

    if (room.players.size >= MAX_PLAYERS) {
      sendJson(ws, { type: 'error', key: 'error.room_full', message: 'Room is full (max 18 players).' });
      return;
    }

    const playerId = crypto.randomUUID();
    const token = crypto.randomUUID();
    const avatarIndex = pickAvatarSlot(room.players);
    const slot = AVATAR_PALETTE[avatarIndex];

    const wing = room.phase === 'playing' ? pickCurrentTeamWing(room) : 'intake';
    const spawn = ROOMS[wing].spawn;
    const offset = ((room.players.size % 5) - 2) * 0.6;
    const pos = clampToRoom(wing, spawn.x + offset, spawn.z);

    const player = {
      id: playerId,
      token,
      nickname,
      avatarIndex,
      color: slot.color,
      symbol: slot.symbol,
      ready: false,
      airlockReady: false,
      replayVote: null,
      wing,
      connected: true,
      ws,
      pose: { x: pos.x, y: 0, z: pos.z, yaw: spawn.yaw },
      lastPingAt: 0,
      lastNoteAt: 0,
      disconnectTimer: null
    };

    room.players.set(playerId, player);
    room.tokens.set(token, playerId);
    attachPlayer(ws, room, player);

    sendJson(ws, {
      type: 'welcome',
      playerId,
      token,
      roomCode: room.code,
      reconnected: false,
      state: serializeRoomFor(room, player)
    });
    broadcastRoomState(room, { kind: 'player_joined', playerId, nickname: player.nickname });
  }

  wss.on('connection', (ws) => {
    socketMeta.set(ws, { roomCode: null, playerId: null, isAlive: true });

    ws.on('pong', () => {
      const meta = socketMeta.get(ws);
      if (meta) meta.isAlive = true;
    });

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'create_room') {
        handleJoin(ws, msg, true);
        return;
      }
      if (msg.type === 'join_room') {
        handleJoin(ws, msg, false);
        return;
      }

      const meta = socketMeta.get(ws);
      if (!meta || !meta.roomCode || !meta.playerId) return;
      const room = rooms.get(meta.roomCode);
      if (!room) return;
      const player = room.players.get(meta.playerId);
      if (!player) return;

      room.lastActivityAt = Date.now();

      switch (msg.type) {
        case 'set_difficulty': {
          if (room.phase !== 'lobby') return;
          if (!DIFFICULTY_IDS.includes(msg.difficulty)) return;
          if (room.difficulty === msg.difficulty) return;
          room.difficulty = msg.difficulty;
          const progress = createScenarioProgress(msg.difficulty, room.seed);
          room.scenario = progress.scenario;
          room.clues = progress.clues;
          room.puzzles = progress.puzzles;
          room.levers = progress.levers;
          room.playerHints.clear();
          room.hintsUsed.clear();
          broadcastRoomState(room, { kind: 'difficulty_changed', difficulty: msg.difficulty });
          break;
        }

        case 'set_seed': {
          if (room.phase !== 'lobby') return;
          const nextSeed = sanitizeSeed(msg.seed) || generateSeed(room.seed);
          if (room.seed === nextSeed) return;
          room.seed = nextSeed;
          const progress = createScenarioProgress(room.difficulty, room.seed);
          room.scenario = progress.scenario;
          room.clues = progress.clues;
          room.puzzles = progress.puzzles;
          room.levers = progress.levers;
          room.playerHints.clear();
          room.hintsUsed.clear();
          broadcastRoomState(room, { kind: 'seed_changed', seed: room.seed, key: 'toast.seed_changed' });
          break;
        }

        case 'set_ready': {
          if (room.phase !== 'lobby') return;
          player.ready = Boolean(msg.ready);
          broadcastRoomState(room);
          maybeStartGame(room);
          break;
        }

        case 'pose': {
          const clamped = clampToRoom(player.wing, Number(msg.x), Number(msg.z));
          const yaw = Number.isFinite(Number(msg.yaw)) ? Number(msg.yaw) : player.pose.yaw;
          player.pose = { x: clamped.x, y: 0, z: clamped.z, yaw: Number(yaw.toFixed(3)) };
          room.dirtyPoses = true;
          break;
        }

        case 'inspect_clue': {
          if (room.phase === 'lobby') return;
          const clue = room.scenario.clues[msg.clueId];
          if (!clue) return;
          if (room.phase === 'playing' && player.wing !== clue.roomId) {
            sendJson(ws, { type: 'error', key: 'error.wrong_wing', message: 'Not in this clue room.' });
            return;
          }
          const st = room.clues[clue.id];
          if (!st.discovered) {
            st.discovered = true;
            st.discoveredBy = player.nickname;
            room.stats.cluesDiscovered++;
          }
          broadcastRoomState(room, { kind: 'clue_discovered', clueId: clue.id, by: player.nickname });
          break;
        }

        case 'share_clue': {
          if (room.phase === 'lobby') return;
          const clue = room.scenario.clues[msg.clueId];
          if (!clue) return;
          const st = room.clues[clue.id];
          if (!st.visibleTo.includes(player.wing) && !st.shared) {
            sendJson(ws, { type: 'error', key: 'error.wrong_wing', message: 'Cannot share a clue you cannot see.' });
            return;
          }
          if (!st.shared) {
            st.discovered = true;
            st.discoveredBy = st.discoveredBy || player.nickname;
            st.shared = true;
            st.visibleTo = ['intake', 'lab_a', 'lab_b', 'core', 'airlock'];
            room.stats.cluesShared++;
            broadcastRoomState(room, { kind: 'clue_shared', clueId: clue.id, by: player.nickname, symbol: player.symbol, color: player.color });
          } else {
            broadcastRoomState(room);
          }
          break;
        }

        case 'post_note': {
          if (room.phase === 'lobby') return;
          const now = Date.now();
          if (now - player.lastNoteAt < NOTE_RATE_LIMIT_MS) {
            sendJson(ws, { type: 'error', key: 'error.rate_limit', message: 'Wait a moment before posting another note.' });
            return;
          }
          const text = sanitizeText(msg.text, NOTE_MAX_LEN);
          if (!text) return;
          player.lastNoteAt = now;
          const note = {
            id: crypto.randomUUID(),
            text,
            wing: player.wing,
            author: player.nickname,
            symbol: player.symbol,
            color: player.color,
            createdAt: now
          };
          room.notes.push(note);
          if (room.notes.length > 50) room.notes.shift();
          room.stats.notesPosted++;
          broadcastRoomState(room, { kind: 'note_posted', note });
          break;
        }

        case 'ping_3d': {
          if (room.phase === 'lobby') return;
          const now = Date.now();
          if (now - player.lastPingAt < PING_RATE_LIMIT_MS) {
            sendJson(ws, { type: 'error', key: 'error.rate_limit', message: 'Ping cooldown active.' });
            return;
          }
          player.lastPingAt = now;
          const x = Number(msg.x);
          const y = Number(msg.y);
          const z = Number(msg.z);
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
          const ping = {
            id: crypto.randomUUID(),
            playerId: player.id,
            author: player.nickname,
            symbol: player.symbol,
            color: player.color,
            targetId: typeof msg.targetId === 'string' ? sanitizeText(msg.targetId, 48) : null,
            x: Math.max(-13, Math.min(13, Number(x.toFixed(2)))),
            y: Math.max(0.2, Math.min(4.0, Number(y.toFixed(2)))),
            z: Math.max(-43, Math.min(13, Number(z.toFixed(2)))),
            wing: player.wing,
            createdAt: now,
            expiresAt: now + PING_DURATION_MS
          };
          room.pings = room.pings.filter((p) => p.expiresAt > now && !(ping.targetId && p.targetId === ping.targetId));
          room.pings.push(ping);
          room.stats.pingsSent++;
          broadcastRoomState(room, { kind: 'ping', ping });
          break;
        }

        case 'request_hint': {
          if (room.phase !== 'playing') return;
          const puzzle = room.scenario.puzzles[msg.puzzleId];
          if (!puzzle || !Array.isArray(puzzle.hintKeys)) return;
          if (player.wing !== puzzle.roomId) {
            sendJson(ws, { type: 'error', key: 'error.wrong_wing', message: 'Not in this puzzle room.' });
            return;
          }
          let pMap = room.playerHints.get(player.id);
          if (!pMap) {
            pMap = {};
            room.playerHints.set(player.id, pMap);
          }
          const currentTier = pMap[puzzle.id] || 0;
          const nextTier = Math.min(puzzle.hintKeys.length, currentTier + 1);
          if (nextTier > currentTier) {
            pMap[puzzle.id] = nextTier;
            room.hintsUsed.add(`${puzzle.id}:${nextTier}`);
            room.stats.hintsUsed = room.hintsUsed.size;
          }
          // Send updated state — only this player sees their revealed hint tier!
          sendJson(ws, { type: 'state', state: serializeRoomFor(room, player), event: null });
          break;
        }

        case 'puzzle_update': {
          if (room.phase !== 'playing') return;
          const puzzle = room.scenario.puzzles[msg.puzzleId];
          if (!puzzle) return;
          if (player.wing !== puzzle.roomId) {
            sendJson(ws, { type: 'error', key: 'error.wrong_wing', message: 'Not in this puzzle wing.' });
            return;
          }
          const st = room.puzzles[puzzle.id];
          if (st.solved) return;

          if (puzzle.type === 'keypad' && typeof msg.draft === 'string') {
            st.draft = msg.draft.replace(/\D/g, '').slice(0, puzzle.length);
          } else if (puzzle.type === 'toggle_matrix' && Array.isArray(msg.draft) && msg.draft.length === 4) {
            st.draft = msg.draft.map(Boolean);
          } else if (puzzle.type === 'path_grid' && Array.isArray(msg.draft) && msg.draft.length === puzzle.size * puzzle.size) {
            const next = msg.draft.map(Boolean);
            next[puzzle.start[0] * puzzle.size + puzzle.start[1]] = true;
            next[puzzle.end[0] * puzzle.size + puzzle.end[1]] = true;
            for (const [br, bc] of puzzle.blocked || []) next[br * puzzle.size + bc] = false;
            st.draft = next;
          } else if (puzzle.type === 'sequence_order' && Array.isArray(msg.draft) && msg.draft.length === puzzle.solution.length) {
            const allowed = new Set(puzzle.solution);
            if (new Set(msg.draft).size === allowed.size && msg.draft.every((id) => allowed.has(id))) {
              st.draft = [...msg.draft];
            } else {
              return;
            }
          } else if (puzzle.type === 'waveform_match' && msg.draft && typeof msg.draft === 'object') {
            const freq = Math.max(1, Math.min(4, Math.round(Number(msg.draft.freq) || 1)));
            const amp = Math.max(1, Math.min(3, Math.round(Number(msg.draft.amp) || 1)));
            const validPhases = [0, 90, 180, 270];
            const phase = validPhases.includes(Number(msg.draft.phase)) ? Number(msg.draft.phase) : 0;
            st.draft = { freq, amp, phase };
          } else if (puzzle.type === 'logic_quiz' && Array.isArray(msg.draft) && msg.draft.length === puzzle.questions.length) {
            st.draft = msg.draft.map((v) => (Number.isInteger(v) ? v : -1));
          } else if (puzzle.type === 'symbol_recall' && Array.isArray(msg.draft) && msg.draft.length === puzzle.solution.length) {
            const allowed = new Set(['circle', 'triangle', 'diamond', 'square', null]);
            if (msg.draft.every((v) => allowed.has(v))) {
              st.draft = [...msg.draft];
            } else {
              return;
            }
          } else {
            return;
          }

          st.lastEditedBy = { nickname: player.nickname, symbol: player.symbol, color: player.color };
          broadcastRoomState(room);
          break;
        }

        case 'puzzle_submit': {
          if (room.phase !== 'playing') return;
          const puzzle = room.scenario.puzzles[msg.puzzleId];
          if (!puzzle) return;
          if (player.wing !== puzzle.roomId) {
            sendJson(ws, { type: 'error', key: 'error.wrong_wing', message: 'Not in this puzzle wing.' });
            return;
          }
          const st = room.puzzles[puzzle.id];
          if (st.solved) {
            sendJson(ws, { type: 'puzzle_result', puzzleId: puzzle.id, ok: true, alreadySolved: true });
            return;
          }

          const candidate = msg.answer !== undefined ? msg.answer : st.draft;
          const { valid, normalized } = validatePuzzleAnswer(puzzle, candidate, room);
          if (normalized !== null) st.draft = normalized;

          if (!valid) {
            room.stats.wrongAttempts++;
            sendJson(ws, { type: 'puzzle_result', puzzleId: puzzle.id, ok: false, errorKey: puzzle.errorKey });
            broadcastRoomState(room);
            return;
          }

          st.solved = true;
          st.solvedAt = Date.now();
          st.solvedBy = player.nickname;

          const baseSolvedMeta = {
            puzzleId: puzzle.id,
            puzzleShortKey: puzzle.shortKey,
            by: player.nickname,
            symbol: player.symbol,
            color: player.color
          };

          // Check room progression triggers
          if (puzzle.roomId === 'intake') {
            const intakePuzzles = Object.values(room.scenario.puzzles).filter((p) => p.roomId === 'intake');
            const allIntakeSolved = intakePuzzles.every((p) => room.puzzles[p.id]?.solved);
            const prog = getRoomPuzzleProgress(room, 'intake');
            sendJson(ws, { type: 'puzzle_result', puzzleId: puzzle.id, ok: true, solvedKey: puzzle.solvedKey });
            if (allIntakeSolved) {
              room.doors.door_intake = true;
              room.splits.intakeMs = st.solvedAt - (room.startedAt || st.solvedAt);
              splitTeamIntoLabs(room);
              broadcastRoomState(room, { kind: 'split_labs', ...baseSolvedMeta, ...prog });
            } else {
              broadcastRoomState(room, { kind: 'puzzle_solved', ...baseSolvedMeta, ...prog, key: puzzle.solvedKey });
            }
          } else if (puzzle.id === 'puzzle_core_console') {
            room.doors.door_core = true;
            room.splits.coreMs = Math.max(
              0,
              st.solvedAt - (room.startedAt || st.solvedAt) - (room.splits.intakeMs || 0) - (room.splits.labsMs || 0)
            );
            const prog = getRoomPuzzleProgress(room, 'core');
            moveTeamToRoom(room, 'airlock');
            sendJson(ws, { type: 'puzzle_result', puzzleId: puzzle.id, ok: true, solvedKey: puzzle.solvedKey });
            broadcastRoomState(room, { kind: 'enter_airlock', ...baseSolvedMeta, ...prog, key: 'toast.enter_airlock' });
          } else if (puzzle.id === 'puzzle_airlock_recall') {
            room.airlock.unlocked = true;
            const prog = getRoomPuzzleProgress(room, 'airlock');
            sendJson(ws, { type: 'puzzle_result', puzzleId: puzzle.id, ok: true, solvedKey: puzzle.solvedKey });
            broadcastRoomState(room, { kind: 'airlock_unlocked', ...baseSolvedMeta, ...prog, key: 'toast.airlock_unlocked' });
          } else {
            if (puzzle.unlocksLever && room.levers[puzzle.unlocksLever]) {
              room.levers[puzzle.unlocksLever].unlocked = true;
            }
            const prog = getRoomPuzzleProgress(room, puzzle.roomId);
            sendJson(ws, { type: 'puzzle_result', puzzleId: puzzle.id, ok: true, solvedKey: puzzle.solvedKey });
            broadcastRoomState(room, { kind: 'puzzle_solved', ...baseSolvedMeta, ...prog, key: puzzle.solvedKey });
          }
          break;
        }

        case 'lever_arm': {
          if (room.phase !== 'playing') return;
          const leverDef = room.scenario.levers[msg.leverId];
          if (!leverDef) return;
          if (player.wing !== leverDef.roomId) {
            sendJson(ws, { type: 'error', key: 'error.wrong_wing', message: 'Not in this lever wing.' });
            return;
          }
          const st = room.levers[leverDef.id];
          if (!st.unlocked) {
            sendJson(ws, { type: 'error', key: 'error.lever_locked', message: 'Override Matrix must be solved first.' });
            return;
          }

          const now = Date.now();
          st.armedUntil = now + leverDef.armWindowMs;
          st.armedBy = player.nickname;
          clearLeverTimer(room, leverDef.id);

          const otherId = leverDef.id === 'lever_lab_a' ? 'lever_lab_b' : 'lever_lab_a';
          const other = room.levers[otherId];

          if (other && other.armedUntil > now) {
            clearLeverTimer(room, otherId);
            room.doors.door_bulkhead = true;
            if (room.startedAt != null && room.splits.intakeMs != null) {
              room.splits.labsMs = Math.max(0, now - room.startedAt - room.splits.intakeMs);
            }
            for (const c of Object.values(room.clues)) {
              c.shared = true;
              c.visibleTo = ['intake', 'lab_a', 'lab_b', 'core', 'airlock'];
            }

            if (room.scenario.roomsOrder.includes('core')) {
              moveTeamToRoom(room, 'core');
              broadcastRoomState(room, { kind: 'enter_core', by: player.nickname, symbol: player.symbol, color: player.color, key: 'toast.enter_core' });
            } else {
              room.phase = 'escaped';
              room.escapedAt = now;
              broadcastRoomState(room, { kind: 'escaped', by: player.nickname, difficulty: room.difficulty, key: 'toast.escaped' });
            }
          } else {
            const timer = setTimeout(() => {
              if (!rooms.has(room.code) || room.phase !== 'playing') return;
              if (room.levers[leverDef.id].armedUntil <= Date.now()) {
                room.levers[leverDef.id].armedUntil = 0;
                room.levers[leverDef.id].armedBy = null;
                broadcastRoomState(room, { kind: 'lever_expired', leverId: leverDef.id, key: 'toast.lever_expired' });
              }
            }, leverDef.armWindowMs + 25);
            timer.unref?.();
            room.leverTimers.set(leverDef.id, timer);
            broadcastRoomState(room, { kind: 'lever_armed', leverId: leverDef.id, by: player.nickname, armedUntil: st.armedUntil });
          }
          break;
        }

        case 'airlock_ready': {
          if (room.phase !== 'playing' || !room.airlock.unlocked) return;
          if (player.wing !== 'airlock') return;
          player.airlockReady = Boolean(msg.ready);
          evaluateAirlockLaunch(room);
          if (!room.airlockTimer && room.phase === 'playing') {
            broadcastRoomState(room);
          }
          break;
        }

        case 'solo_switch_lab': {
          if (!room.soloMode) {
            sendJson(ws, { type: 'error', key: 'error.solo_only', message: 'Solo Practice only.' });
            return;
          }
          if (room.phase !== 'playing') return;
          if (player.wing !== 'lab_a' && player.wing !== 'lab_b') return;
          const nextWing = player.wing === 'lab_a' ? 'lab_b' : 'lab_a';
          const sp = ROOMS[nextWing].spawn;
          const pos = clampToRoom(nextWing, sp.x, sp.z);
          player.wing = nextWing;
          player.pose = { x: pos.x, y: 0, z: pos.z, yaw: sp.yaw };
          broadcastRoomState(room, { kind: 'solo_hop', wing: nextWing, key: 'toast.solo_hop' });
          break;
        }

        case 'solo_jump_room': {
          if (!room.soloMode) {
            sendJson(ws, { type: 'error', key: 'error.solo_only', message: 'Solo Practice only.' });
            return;
          }
          if (room.phase !== 'playing') return;
          const target = msg.roomId;
          if (!ROOMS[target]) return;
          if (target === 'core' && !room.scenario.roomsOrder.includes('core')) return;
          if (target === 'airlock' && !room.scenario.roomsOrder.includes('airlock')) return;
          if (target === 'lab_a' || target === 'lab_b') {
            room.doors.door_intake = true;
          } else if (target === 'core') {
            room.doors.door_intake = true;
            room.doors.door_bulkhead = true;
            for (const c of Object.values(room.clues)) {
              c.shared = true;
              c.visibleTo = ['intake', 'lab_a', 'lab_b', 'core', 'airlock'];
            }
          } else if (target === 'airlock') {
            room.doors.door_intake = true;
            room.doors.door_bulkhead = true;
            room.doors.door_core = true;
            for (const c of Object.values(room.clues)) {
              c.shared = true;
              c.visibleTo = ['intake', 'lab_a', 'lab_b', 'core', 'airlock'];
            }
          }
          const sp = ROOMS[target].spawn;
          const pos = clampToRoom(target, sp.x, sp.z);
          player.wing = target;
          player.pose = { x: pos.x, y: 0, z: pos.z, yaw: sp.yaw };
          broadcastRoomState(room, { kind: 'solo_jump', wing: target });
          break;
        }

        case 'leave_room': {
          if (player.disconnectTimer) {
            clearTimeout(player.disconnectTimer);
            player.disconnectTimer = null;
          }
          socketMeta.set(ws, { roomCode: null, playerId: null, isAlive: true });
          if (room.phase === 'lobby') {
            room.players.delete(player.id);
            room.tokens.delete(player.token);
            if (room.players.size === 0) {
              destroyRoom(room.code);
            } else {
              broadcastRoomState(room, { kind: 'player_left', playerId: player.id, nickname: player.nickname });
              maybeStartGame(room);
            }
          } else {
            player.ws = null;
            player.connected = false;
            player.airlockReady = false;
            player.replayVote = null;
            broadcastRoomState(room, { kind: 'player_left', playerId: player.id, nickname: player.nickname });
            evaluateAirlockLaunch(room);
            maybeAdvanceReplay(room);
          }
          break;
        }

        case 'play_again':
        case 'back_to_lobby': {
          if (room.phase !== 'escaped') return;
          player.replayVote = msg.cancel ? null : msg.type;
          if (!maybeAdvanceReplay(room)) {
            broadcastRoomState(room, { kind: 'replay_vote', by: player.nickname, vote: player.replayVote });
          }
          break;
        }

        default:
          break;
      }
    });

    ws.on('close', () => {
      const meta = socketMeta.get(ws);
      if (!meta || !meta.roomCode || !meta.playerId) return;
      const room = rooms.get(meta.roomCode);
      if (!room) return;
      const player = room.players.get(meta.playerId);
      if (!player || player.ws !== ws) return;

      player.ws = null;
      if (player.disconnectTimer) clearTimeout(player.disconnectTimer);
      player.disconnectTimer = setTimeout(() => {
        player.disconnectTimer = null;
        if (!player.ws && rooms.has(room.code)) {
          player.connected = false;
          player.airlockReady = false;
          player.replayVote = null;
          broadcastRoomState(room, { kind: 'player_left', playerId: player.id, nickname: player.nickname });
          maybeStartGame(room);
          evaluateAirlockLaunch(room);
          maybeAdvanceReplay(room);
        }
      }, disconnectGraceMs);
      player.disconnectTimer.unref?.();
    });
  });

  const heartbeatInterval = setInterval(() => {
    for (const ws of wss.clients) {
      const meta = socketMeta.get(ws);
      if (!meta) continue;
      if (!meta.isAlive) {
        ws.terminate();
        continue;
      }
      meta.isAlive = false;
      try {
        ws.ping();
      } catch {
        // ignore
      }
    }
  }, heartbeatMs);
  heartbeatInterval.unref?.();

  const poseInterval = setInterval(() => {
    for (const room of rooms.values()) {
      broadcastPoses(room);
    }
  }, poseBroadcastMs);
  poseInterval.unref?.();

  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      if (now - room.lastActivityAt > idleRoomTtlMs) {
        destroyRoom(code);
      }
    }
  }, Math.min(idleRoomTtlMs, 60000));
  cleanupInterval.unref?.();

  function close() {
    clearInterval(heartbeatInterval);
    clearInterval(poseInterval);
    clearInterval(cleanupInterval);
    for (const code of [...rooms.keys()]) destroyRoom(code);
    for (const ws of wss.clients) ws.terminate();
    return new Promise((resolve) => {
      wss.close(() => {
        server.close(() => resolve());
      });
    });
  }

  return { app, server, wss, rooms, close };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const port = Number(process.env.PORT || 3000);
  const instance = createServer();
  instance.server.listen(port, () => {
    console.log(`Exit on Three listening on http://localhost:${port}`);
  });
}
