// Data-driven, deterministically seeded scenario definition for Sector 8: Lockdown.
// Shared identically between server.js (authority + validation + AABB clamp) and public/*.js.

export const SCENARIO_ID = 'sector8-v3';
export const DEFAULT_SEED = 'SECTOR8';
export const SEED_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export const MAX_PLAYERS = 18;
export const MIN_PLAYERS_TO_START = 2;
export const PLAYER_RADIUS = 0.35;
export const EYE_HEIGHT = 1.65;
export const WALL_HEIGHT = 4.0;
export const INTERACT_RANGE = 3.6;
export const PING_DURATION_MS = 6000;
export const AIRLOCK_HOLD_MS = 2000;

export const DIFFICULTY_IDS = ['easy', 'medium', 'hard'];

export const DIFFICULTIES = {
  easy: {
    id: 'easy',
    labelKey: 'difficulty.easy.label',
    subKey: 'difficulty.easy.sub',
    roomsOrder: ['intake', 'labs'],
    leverWindowMs: 12000
  },
  medium: {
    id: 'medium',
    labelKey: 'difficulty.medium.label',
    subKey: 'difficulty.medium.sub',
    roomsOrder: ['intake', 'labs', 'core', 'airlock'],
    leverWindowMs: 8000
  },
  hard: {
    id: 'hard',
    labelKey: 'difficulty.hard.label',
    subKey: 'difficulty.hard.sub',
    roomsOrder: ['intake', 'labs', 'core', 'airlock'],
    leverWindowMs: 6000
  }
};

export const AVATAR_PALETTE = [
  { color: '#38bdf8', symbol: '●' },
  { color: '#f59e0b', symbol: '▲' },
  { color: '#34d399', symbol: '◆' },
  { color: '#f472b6', symbol: '■' },
  { color: '#a78bfa', symbol: '★' },
  { color: '#fb7185', symbol: '✚' },
  { color: '#2dd4bf', symbol: '⬟' },
  { color: '#facc15', symbol: '⬢' },
  { color: '#60a5fa', symbol: '◈' },
  { color: '#fb923c', symbol: '◉' },
  { color: '#4ade80', symbol: '⬣' },
  { color: '#e879f9', symbol: '✧' },
  { color: '#22d3ee', symbol: '▼' },
  { color: '#fda4af', symbol: '◐' },
  { color: '#a3e635', symbol: '◩' },
  { color: '#c084fc', symbol: '⬡' },
  { color: '#fcd34d', symbol: '✦' },
  { color: '#93c5fd', symbol: '⊕' }
];

export const TOGGLE_SYMBOLS = [
  { id: 'circle', glyph: '●', labelKey: 'symbol.circle', color: '#38bdf8' },
  { id: 'triangle', glyph: '▲', labelKey: 'symbol.triangle', color: '#f59e0b' },
  { id: 'diamond', glyph: '◆', labelKey: 'symbol.diamond', color: '#34d399' },
  { id: 'square', glyph: '■', labelKey: 'symbol.square', color: '#f472b6' }
];

const SYMBOL_BY_ID = Object.fromEntries(TOGGLE_SYMBOLS.map((s) => [s.id, s]));
const SYMBOL_SHORT = { circle: 'Circle', triangle: 'Triangle', diamond: 'Diamond', square: 'Square' };

export const ROOMS = {
  intake: {
    id: 'intake',
    nameKey: 'room.intake.name',
    shortKey: 'room.intake.short',
    accent: '#f59e0b',
    bounds: { minX: -8, maxX: 8, minZ: 0, maxZ: 12 },
    spawn: { x: 0, z: 9.6, yaw: 0 },
    obstacles: [{ id: 'desk_center', minX: -1.6, maxX: 1.6, minZ: 5.4, maxZ: 6.6, height: 0.9 }]
  },
  lab_a: {
    id: 'lab_a',
    nameKey: 'room.lab_a.name',
    shortKey: 'room.lab_a.short',
    accent: '#22d3ee',
    bounds: { minX: -10, maxX: 0, minZ: -14, maxZ: 0 },
    spawn: { x: -5.0, z: -2.4, yaw: -0.65 },
    obstacles: [{ id: 'lab_a_bench', minX: -7.8, maxX: -6.8, minZ: -9.0, maxZ: -5.0, height: 0.9 }]
  },
  lab_b: {
    id: 'lab_b',
    nameKey: 'room.lab_b.name',
    shortKey: 'room.lab_b.short',
    accent: '#f472b6',
    bounds: { minX: 0, maxX: 10, minZ: -14, maxZ: 0 },
    spawn: { x: 5.0, z: -2.4, yaw: 0.65 },
    obstacles: [{ id: 'lab_b_bench', minX: 6.8, maxX: 7.8, minZ: -9.0, maxZ: -5.0, height: 0.9 }]
  },
  core: {
    id: 'core',
    nameKey: 'room.core.name',
    shortKey: 'room.core.short',
    accent: '#10b981',
    bounds: { minX: -12, maxX: 12, minZ: -30, maxZ: -14 },
    spawn: { x: 0, z: -16.2, yaw: 0 },
    obstacles: [{ id: 'core_pillar', minX: -1.6, maxX: 1.6, minZ: -23.6, maxZ: -20.4, height: 4.0 }]
  },
  airlock: {
    id: 'airlock',
    nameKey: 'room.airlock.name',
    shortKey: 'room.airlock.short',
    accent: '#a78bfa',
    bounds: { minX: -8, maxX: 8, minZ: -42, maxZ: -30 },
    spawn: { x: 0, z: -32.2, yaw: 0 },
    obstacles: []
  }
};

export const DOORS = {
  door_intake: { id: 'door_intake', nameKey: 'door.intake.name', position: { x: 0, y: 0, z: 0 }, width: 4.0, height: 3.1 },
  door_bulkhead: { id: 'door_bulkhead', nameKey: 'door.bulkhead.name', position: { x: 0, y: 0, z: -7.0 }, width: 3.6, height: 3.1 },
  door_core: { id: 'door_core', nameKey: 'door.core.name', position: { x: 0, y: 0, z: -14.0 }, width: 4.4, height: 3.1 },
  door_airlock: { id: 'door_airlock', nameKey: 'door.airlock.name', position: { x: 0, y: 0, z: -30.0 }, width: 4.0, height: 3.1 }
};

export function formatTemplate(str, vars = null) {
  if (typeof str !== 'string' || !vars) return str;
  return str.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match
  );
}

// Pure-JS deterministic PRNG (FNV-1a 32-bit hash -> mulberry32)
function createRng(seedInput) {
  const str = String(seedInput || DEFAULT_SEED).toUpperCase();
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let a = h >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(min, max) {
      return min + Math.floor(next() * (max - min + 1));
    },
    pick(arr) {
      return arr[Math.floor(next() * arr.length)];
    },
    shuffle(arr) {
      const out = [...arr];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    }
  };
}

function fmtTime(totalMin) {
  const hh = String(Math.floor(totalMin / 60)).padStart(2, '0');
  const mm = String(totalMin % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatSwitchLines(bits) {
  return TOGGLE_SYMBOLS.map((s, i) => `• ${s.glyph} ${SYMBOL_SHORT[s.id]}: ${bits[i] ? 'ON' : 'OFF'}`).join('\n');
}

function formatSwitchSummary(bits) {
  return TOGGLE_SYMBOLS.map((s, i) => `${s.glyph} ${bits[i] ? 'ON' : 'OFF'}`).join(', ');
}

function formatShortSwitchSign(bits) {
  return [
    `● ${bits[0] ? 'ON' : 'OFF'}   ▲ ${bits[1] ? 'ON' : 'OFF'}`,
    `◆ ${bits[2] ? 'ON' : 'OFF'}   ■ ${bits[3] ? 'ON' : 'OFF'}`
  ];
}

function uniqueInts(rng, count, min, max, exclude = new Set()) {
  const set = new Set(exclude);
  const out = [];
  while (out.length < count) {
    const v = rng.int(min, max);
    if (!set.has(v)) {
      set.add(v);
      out.push(v);
    }
  }
  return out;
}

function makePowerGrid(rng, isHard) {
  const size = isHard ? 4 : 3;
  const start = [0, 0];
  const end = [size - 1, size - 1];

  // Build a guaranteed valid monotone orthogonal witness path from start to end
  const steps = [
    ...Array(size - 1).fill('D'),
    ...Array(size - 1).fill('R')
  ];
  const shuffledSteps = rng.shuffle(steps);
  const path = [[0, 0]];
  let r = 0;
  let c = 0;
  for (const s of shuffledSteps) {
    if (s === 'D') r++;
    else c++;
    path.push([r, c]);
  }
  const protectedKeys = new Set(path.map(([pr, pc]) => `${pr},${pc}`));
  const relay = isHard ? path[rng.int(1, path.length - 2)] : null;

  const offPath = [];
  for (let rr = 0; rr < size; rr++) {
    for (let cc = 0; cc < size; cc++) {
      if (!protectedKeys.has(`${rr},${cc}`)) offPath.push([rr, cc]);
    }
  }
  const targetBlocked = isHard ? Math.min(4, offPath.length) : Math.min(2, offPath.length);
  const blocked = rng.shuffle(offPath).slice(0, targetBlocked);

  const witnessPath = Array(size * size).fill(false);
  for (const [pr, pc] of path) witnessPath[pr * size + pc] = true;

  return {
    size,
    start,
    end,
    blocked,
    relay,
    witnessPath,
    pathHint: path.map(([pr, pc]) => `(${pr},${pc})`).join(' → ')
  };
}

function makeNumberOptions(rng, correct, step, count = 4) {
  const vals = new Set([correct]);
  while (vals.size < count) {
    const delta = rng.pick([-3, -2, -1, 1, 2, 3]) * step;
    const candidate = correct + delta;
    if (candidate > 0) vals.add(candidate);
  }
  const options = rng.shuffle([...vals]);
  return { options: options.map(String), answerIndex: options.indexOf(correct) };
}

function makePacketQuiz(rng, isHard) {
  const isValid = (digits) => {
    const sum = digits[0] + digits[1] + digits[2];
    if (sum % 2 !== 0) return false;
    return isHard ? digits[0] > digits[2] : true;
  };
  const randDigits = () => [rng.int(1, 6), rng.int(1, 6), rng.int(1, 6)];

  let good = randDigits();
  while (!isValid(good)) good = randDigits();

  const bads = [];
  const seen = new Set([good.join('-')]);
  let guard = 0;
  while (bads.length < 2 && guard < 200) {
    guard++;
    const cand = randDigits();
    const key = cand.join('-');
    if (seen.has(key) || isValid(cand)) continue;
    seen.add(key);
    bads.push(cand);
  }
  const fmt = (d) => `${d[0]}-${d[1]}-${d[2]} (sum ${d[0] + d[1] + d[2]})`;
  const all = rng.shuffle([{ d: good, ok: true }, ...bads.map((d) => ({ d, ok: false }))]);
  return {
    options: all.map((x) => fmt(x.d)),
    answerIndex: all.findIndex((x) => x.ok),
    answerLabel: fmt(good)
  };
}

export function getScenario(difficulty = 'medium', seed = DEFAULT_SEED) {
  const diff = DIFFICULTIES[difficulty] || DIFFICULTIES.medium;
  const normalizedSeed = String(seed || DEFAULT_SEED).toUpperCase();
  const rng = createRng(`${diff.id}:${normalizedSeed}`);
  const isEasy = diff.id === 'easy';
  const isHard = diff.id === 'hard';

  // 1. Room Seals (randomized per seed!)
  const sealOrderIds = rng.shuffle(['triangle', 'diamond', 'circle', 'square']);
  const seals = {
    intake: sealOrderIds[0],
    labs: sealOrderIds[1],
    core: sealOrderIds[2],
    airlock: sealOrderIds[3]
  };
  const sealLabel = (id) => `${SYMBOL_BY_ID[id].glyph} ${SYMBOL_SHORT[id]}`;
  const sealGlyph = (id) => SYMBOL_BY_ID[id].glyph;

  // 2. Intake visitors, times, badges, origin sector
  const activePool = rng.shuffle([
    { label: '▲ Amber', name: 'Amber' },
    { label: '● Cyan', name: 'Cyan' },
    { label: '◆ Lime', name: 'Lime' }
  ]);
  const activeMinutes = [
    rng.int(7 * 60 + 10, 7 * 60 + 45),
    rng.int(8 * 60 + 5, 8 * 60 + 45),
    rng.int(9 * 60 + 5, 9 * 60 + 50)
  ];
  const badgeIds = uniqueInts(rng, 4, 12, 97);
  const activeVisitors = activePool.map((v, idx) => ({
    ...v,
    minutes: activeMinutes[idx],
    time: fmtTime(activeMinutes[idx]),
    badge: String(badgeIds[idx]),
    badgeNum: badgeIds[idx],
    revoked: false
  }));
  const revokedVisitor = {
    label: '■ Violet',
    name: 'Violet',
    minutes: rng.int(6 * 60 + 15, 6 * 60 + 55),
    badge: String(badgeIds[3]),
    badgeNum: badgeIds[3],
    revoked: true
  };
  revokedVisitor.time = fmtTime(revokedVisitor.minutes);

  const originChoices = ['Sector 8A', 'Sector 8B', 'Sector 8C', 'Sector 8D'];
  const originSector = rng.pick(originChoices);

  const pinVisitors = isHard ? [...activeVisitors].reverse() : activeVisitors;
  const intakePin = pinVisitors.map((v) => v.badge).join('');
  const boardDisplay = rng.shuffle(isHard ? [...activeVisitors, revokedVisitor] : activeVisitors);
  const badgeDisplay = rng.shuffle(isHard ? [...activeVisitors, revokedVisitor] : activeVisitors);

  const boardLines = boardDisplay.map((v) => `• ${v.label} — ${v.time}${v.revoked ? ' (REVOKED)' : ''}`).join('\n');
  const badgeLines = badgeDisplay.map((v) => `• ${v.label} → ${v.badge}${v.revoked ? ' [REVOKED]' : ''}`).join('\n');
  const orderText = pinVisitors.map((v) => `${v.time} (${v.name} ${v.badge})`).join(' → ');

  // 3. Observation Labs raw & solved patterns
  const randomBits = () => {
    while (true) {
      const b = [rng.next() < 0.5, rng.next() < 0.5, rng.next() < 0.5, rng.next() < 0.5];
      const ones = b.filter(Boolean).length;
      if (ones >= 1 && ones <= 3) return b;
    }
  };
  const rawLabA = randomBits();
  const rawLabB = randomBits();
  const invertHard = (b) => (isHard ? [b[0], !b[1], b[2], !b[3]] : [...b]);
  const solLabA = invertHard(rawLabA);
  const solLabB = invertHard(rawLabB);

  const clues = {
    clue_intake_board: {
      id: 'clue_intake_board',
      roomId: 'intake',
      initialVisibility: 'all',
      titleKey: 'clue.intake_board.title',
      shortKey: 'clue.intake_board.short',
      bodyKey: isHard ? 'clue.intake_board.body.hard' : 'clue.intake_board.body',
      vars: { boardLines, originSector },
      position: { x: -7.65, y: 1.75, z: 6.0 },
      facing: 'east',
      accent: '#f59e0b',
      signLines: [
        'VISITOR SIGN-IN',
        ...boardDisplay.map((v) => `${v.label}  ${v.time}${v.revoked ? ' [X]' : ''}`),
        `Origin: ${originSector}`
      ].slice(0, 6)
    },
    clue_intake_badges: {
      id: 'clue_intake_badges',
      roomId: 'intake',
      initialVisibility: 'all',
      titleKey: 'clue.intake_badges.title',
      shortKey: 'clue.intake_badges.short',
      bodyKey: isHard ? 'clue.intake_badges.body.hard' : 'clue.intake_badges.body',
      vars: { badgeLines, seal1Label: sealLabel(seals.intake) },
      position: { x: 0.0, y: 1.18, z: 6.0 },
      facing: 'up',
      accent: '#34d399',
      signLines: [
        'BADGE TRAY',
        ...badgeDisplay.map((v) => `${v.label} = ${v.badge}${v.revoked ? ' [X]' : ''}`),
        `Seal #1: ${sealGlyph(seals.intake)}`
      ].slice(0, 6)
    },
    clue_intake_clock: {
      id: 'clue_intake_clock',
      roomId: 'intake',
      initialVisibility: 'all',
      titleKey: 'clue.intake_clock.title',
      shortKey: 'clue.intake_clock.short',
      bodyKey: isHard ? 'clue.intake_clock.body.hard' : 'clue.intake_clock.body',
      vars: {},
      position: { x: 7.65, y: 1.75, z: 6.0 },
      facing: 'west',
      accent: '#38bdf8',
      signLines: isHard
        ? ['RED ALERT CLOCK', 'SKIP [REVOKED]', 'LATEST → EARLIEST', '09:00 → 08:00 → 07:00']
        : ['SHIFT CLOCK', '06:00 → 07:00 → 08:00', 'Earliest → Latest', '3 × 2-digit Badge ID']
    },
    clue_lab_a_for_b: {
      id: 'clue_lab_a_for_b',
      roomId: 'lab_a',
      initialVisibility: 'lab_a',
      titleKey: 'clue.lab_a_for_b.title',
      shortKey: 'clue.lab_a_for_b.short',
      bodyKey: isHard ? 'clue.lab_a_for_b.body.hard' : 'clue.lab_a_for_b.body',
      vars: { patternLines: formatSwitchLines(rawLabB), seal2Label: sealLabel(seals.labs) },
      position: { x: -9.65, y: 1.75, z: -7.0 },
      facing: 'east',
      accent: '#f472b6',
      signLines: isHard
        ? ['FOR LAB B (RAW)', ...formatShortSwitchSign(rawLabB), 'INVERT ▲ and ■!', `Seal #2: ${sealGlyph(seals.labs)}`]
        : ['FOR LAB B PANEL', ...formatShortSwitchSign(rawLabB), `Seal #2: ${sealGlyph(seals.labs)}`]
    },
    clue_lab_b_for_a: {
      id: 'clue_lab_b_for_a',
      roomId: 'lab_b',
      initialVisibility: 'lab_b',
      titleKey: 'clue.lab_b_for_a.title',
      shortKey: 'clue.lab_b_for_a.short',
      bodyKey: isHard ? 'clue.lab_b_for_a.body.hard' : 'clue.lab_b_for_a.body',
      vars: { patternLines: formatSwitchLines(rawLabA), seal2Label: sealLabel(seals.labs) },
      position: { x: 9.65, y: 1.75, z: -7.0 },
      facing: 'west',
      accent: '#22d3ee',
      signLines: isHard
        ? ['FOR LAB A (RAW)', ...formatShortSwitchSign(rawLabA), 'INVERT ▲ and ■!', `Seal #2: ${sealGlyph(seals.labs)}`]
        : ['FOR LAB A PANEL', ...formatShortSwitchSign(rawLabA), `Seal #2: ${sealGlyph(seals.labs)}`]
    }
  };

  const puzzles = {
    puzzle_intake_keypad: {
      id: 'puzzle_intake_keypad',
      roomId: 'intake',
      type: 'keypad',
      titleKey: 'puzzle.intake_keypad.title',
      shortKey: 'puzzle.intake_keypad.short',
      promptKey: isHard ? 'puzzle.intake_keypad.prompt.hard' : 'puzzle.intake_keypad.prompt',
      errorKey: 'puzzle.intake_keypad.error',
      solvedKey: 'puzzle.intake_keypad.solved',
      hintKeys: ['puzzle.intake_keypad.hint1', 'puzzle.intake_keypad.hint2', 'puzzle.intake_keypad.hint3'],
      vars: { orderText, pin: intakePin },
      length: 6,
      solution: intakePin,
      position: { x: 2.8, y: 1.45, z: 0.45 },
      accent: '#f59e0b'
    },
    puzzle_lab_a_panel: {
      id: 'puzzle_lab_a_panel',
      roomId: 'lab_a',
      type: 'toggle_matrix',
      titleKey: 'puzzle.lab_a_panel.title',
      shortKey: 'puzzle.lab_a_panel.short',
      promptKey: isHard ? 'puzzle.lab_a_panel.prompt.hard' : 'puzzle.lab_a_panel.prompt',
      errorKey: 'puzzle.lab_a_panel.error',
      solvedKey: 'puzzle.lab_a_panel.solved',
      hintKeys: ['puzzle.lab_a_panel.hint1', 'puzzle.lab_a_panel.hint2', 'puzzle.lab_a_panel.hint3'],
      vars: { patternSummary: formatSwitchSummary(solLabA) },
      solution: solLabA,
      unlocksLever: 'lever_lab_a',
      position: { x: -5.0, y: 1.45, z: -13.45 },
      accent: '#22d3ee'
    },
    puzzle_lab_b_panel: {
      id: 'puzzle_lab_b_panel',
      roomId: 'lab_b',
      type: 'toggle_matrix',
      titleKey: 'puzzle.lab_b_panel.title',
      shortKey: 'puzzle.lab_b_panel.short',
      promptKey: isHard ? 'puzzle.lab_b_panel.prompt.hard' : 'puzzle.lab_b_panel.prompt',
      errorKey: 'puzzle.lab_b_panel.error',
      solvedKey: 'puzzle.lab_b_panel.solved',
      hintKeys: ['puzzle.lab_b_panel.hint1', 'puzzle.lab_b_panel.hint2', 'puzzle.lab_b_panel.hint3'],
      vars: { patternSummary: formatSwitchSummary(solLabB) },
      solution: solLabB,
      unlocksLever: 'lever_lab_b',
      position: { x: 5.0, y: 1.45, z: -13.45 },
      accent: '#f472b6'
    }
  };

  if (!isEasy) {
    // Intake Audit Quiz (Medium & Hard)
    let intakeQuestions;
    let intakeAnswerSummary;
    if (isHard) {
      const revOpts = rng.shuffle([revokedVisitor, ...activeVisitors]).map((v) => `${v.label} (${v.badge})`);
      const revAnsText = `${revokedVisitor.label} (${revokedVisitor.badge})`;
      const elapsedMin = activeVisitors[2].minutes - activeVisitors[0].minutes;
      const elapsedQ = makeNumberOptions(rng, elapsedMin, 10, 4);
      const sumBadges = activeVisitors[0].badgeNum + activeVisitors[1].badgeNum + activeVisitors[2].badgeNum;
      const sumQ = makeNumberOptions(rng, sumBadges, 6, 4);
      intakeQuestions = [
        { prompt: 'Which badge was REVOKED and must be excluded?', options: revOpts, answerIndex: revOpts.indexOf(revAnsText) },
        { prompt: `Minutes between earliest & latest ACTIVE arrival (${activeVisitors[0].time} → ${activeVisitors[2].time})?`, options: elapsedQ.options.map((x) => `${x} min`), answerIndex: elapsedQ.answerIndex },
        { prompt: `Sum of the 3 active badge IDs (${activeVisitors.map((v) => v.badge).join(' + ')})?`, options: sumQ.options, answerIndex: sumQ.answerIndex }
      ];
      intakeAnswerSummary = `${revAnsText}, ${elapsedMin} min, ${sumBadges}`;
    } else {
      const visOpts = rng.shuffle(activeVisitors).map((v) => `${v.label} (${v.time})`);
      const earliestText = `${activeVisitors[0].label} (${activeVisitors[0].time})`;
      const secOpts = rng.shuffle(originChoices).slice(0, 3);
      if (!secOpts.includes(originSector)) secOpts[0] = originSector;
      const finalSecOpts = rng.shuffle(secOpts);
      intakeQuestions = [
        { prompt: 'Which visitor arrived EARLIEST before lockdown?', options: visOpts, answerIndex: visOpts.indexOf(earliestText) },
        { prompt: 'Which sub-sector logged the lockdown origin?', options: finalSecOpts, answerIndex: finalSecOpts.indexOf(originSector) }
      ];
      intakeAnswerSummary = `${earliestText}, ${originSector}`;
    }

    puzzles.puzzle_intake_quiz = {
      id: 'puzzle_intake_quiz',
      roomId: 'intake',
      type: 'logic_quiz',
      titleKey: 'puzzle.intake_quiz.title',
      shortKey: 'puzzle.intake_quiz.short',
      promptKey: 'puzzle.intake_quiz.prompt',
      errorKey: 'puzzle.intake_quiz.error',
      solvedKey: 'puzzle.intake_quiz.solved',
      hintKeys: ['puzzle.intake_quiz.hint1', 'puzzle.intake_quiz.hint2', 'puzzle.intake_quiz.hint3'],
      vars: { answerSummary: intakeAnswerSummary },
      position: { x: -3.2, y: 1.45, z: 0.45 },
      accent: '#38bdf8',
      questions: intakeQuestions
    };

    // Room 3: Power Grid (proven solvable!)
    const power = makePowerGrid(rng, isHard);

    // Room 3: Timeline (events assigned randomized timestamps; modal shows timestamp-free shortKey!)
    const baseTimes = isHard ? ['03:08', '03:12', '03:14', '03:19', '03:25'] : ['03:12', '03:14', '03:19', '03:25'];
    const eventPool = isHard ? ['ev_drift', 'ev_spike', 'ev_seal', 'ev_backup', 'ev_beacon'] : ['ev_spike', 'ev_seal', 'ev_backup', 'ev_beacon'];
    const shortEventName = {
      ev_drift: 'Coolant Drift',
      ev_spike: 'Power Spike',
      ev_seal: 'Bulkhead Seal',
      ev_backup: 'Backup Core',
      ev_beacon: 'Rescue Beacon'
    };
    const timelineSolution = rng.shuffle(eventPool);
    let timelineInitial = rng.shuffle(timelineSolution);
    while (timelineInitial.every((id, i) => id === timelineSolution[i])) {
      timelineInitial = rng.shuffle(timelineSolution);
    }
    const timelineLogDisplay = rng.shuffle(timelineSolution.map((id, i) => ({ id, time: baseTimes[i], name: shortEventName[id] })));
    const timelineLines = timelineLogDisplay.map((e) => `• ${e.time} — ${e.name}`).join('\n');
    const orderSummary = timelineSolution.map((id, i) => `${baseTimes[i]} ${shortEventName[id]}`).join(' → ');

    // Room 3: Waveform target (never equal to default {1, 1, 0})
    const validPhases = [0, 90, 180, 270];
    let targetWave = { freq: rng.int(1, 4), amp: rng.int(1, 3), phase: rng.pick(validPhases) };
    while (targetWave.freq === 1 && targetWave.amp === 1 && targetWave.phase === 0) {
      targetWave = { freq: rng.int(1, 4), amp: rng.int(1, 3), phase: rng.pick(validPhases) };
    }

    // Room 3: Diagnostics Board & Logic Quiz
    const busTemps = uniqueInts(rng, 3, 35, 95);
    const [tempA, tempB, tempC] = busTemps;
    const minBusIdx = busTemps.indexOf(Math.min(...busTemps));
    const busNames = ['Bus A', 'Bus B', 'Bus C'];
    const packetQ = makePacketQuiz(rng, isHard);

    let coreQuestions;
    let diagBody;
    let diagSignLines;
    let coreQuizSummary;

    if (isHard) {
      const startTemp = rng.int(34, 52);
      const rate = rng.int(12, 22);
      const mins = rng.int(2, 4);
      const finalTemp = startTemp + rate * mins;
      const tempQ = makeNumberOptions(rng, finalTemp, 6, 4);

      const p0 = rng.int(3, 6);
      const seq = [p0, p0 * 2, p0 * 2 - 1, (p0 * 2 - 1) * 2, (p0 * 2 - 1) * 2 - 1];
      const nextVal = seq[4] * 2;
      const pulseQ = makeNumberOptions(rng, nextVal, 2, 4);

      diagBody = `Thermal readings:\n• Bus B: ${startTemp}°C (rises +${rate}°C/min with no flow)\n\nPacket rule: Valid packets have EVEN sum AND first digit > last digit.\nPulse log: ${seq.join(' → ')} → ?`;
      diagSignLines = ['DIAGNOSTICS BOARD', `Bus B: ${startTemp}C (+${rate}/min)`, 'Packet: EVEN & 1st>last', `Pulse: ${seq.join(',')},?`];
      coreQuestions = [
        { prompt: `Bus B starts at ${startTemp}°C and rises +${rate}°C/min. Temp after ${mins} min?`, options: tempQ.options.map((x) => `${x}°C`), answerIndex: tempQ.answerIndex },
        { prompt: 'Valid packet has EVEN sum AND first digit > last digit:', options: packetQ.options, answerIndex: packetQ.answerIndex },
        { prompt: `Next pulse value in ${seq.join(' → ')} → ?`, options: pulseQ.options, answerIndex: pulseQ.answerIndex }
      ];
      coreQuizSummary = `${finalTemp}°C, ${packetQ.answerLabel}, ${nextVal}`;
    } else {
      const p0 = rng.int(2, 5);
      const seq = [p0, p0 * 2, p0 * 4, p0 * 8];
      const nextVal = p0 * 16;
      const pulseQ = makeNumberOptions(rng, nextVal, 4, 4);

      diagBody = `Thermal readings:\n• Bus A: ${tempA}°C  • Bus B: ${tempB}°C  • Bus C: ${tempC}°C\n\nPacket rule: Valid packets have an EVEN digit sum.\nPump pulse log: ${seq.join(' → ')} → ?`;
      diagSignLines = ['DIAGNOSTICS BOARD', `A:${tempA}C B:${tempB}C C:${tempC}C`, 'Packet: EVEN digit sum', `Pulse: ${seq.join(',')},?`];
      coreQuestions = [
        { prompt: 'Which thermal bus is safest (coolest) to route power?', options: busNames.map((n, i) => `${n} (${busTemps[i]}°C)`), answerIndex: minBusIdx },
        { prompt: 'Valid packets must have an EVEN digit sum. Pick the valid packet:', options: packetQ.options, answerIndex: packetQ.answerIndex },
        { prompt: `Next pulse value in ${seq.join(' → ')} → ?`, options: pulseQ.options, answerIndex: pulseQ.answerIndex }
      ];
      coreQuizSummary = `${busNames[minBusIdx]} (${busTemps[minBusIdx]}°C), ${packetQ.answerLabel}, ${nextVal}`;
    }

    clues.clue_core_telemetry = {
      id: 'clue_core_telemetry',
      roomId: 'core',
      initialVisibility: 'all',
      titleKey: 'clue.core_telemetry.title',
      shortKey: 'clue.core_telemetry.short',
      bodyKey: isHard ? 'clue.core_telemetry.body.hard' : 'clue.core_telemetry.body',
      vars: { timelineLines, seal3Label: sealLabel(seals.core) },
      position: { x: -11.65, y: 1.75, z: -22.0 },
      facing: 'east',
      accent: '#10b981',
      signLines: ['TELEMETRY LOG', ...timelineLogDisplay.slice(0, 4).map((e) => `${e.time} ${e.name}`), `Seal #3: ${sealGlyph(seals.core)}`]
    };
    clues.clue_core_oscilloscope = {
      id: 'clue_core_oscilloscope',
      roomId: 'core',
      initialVisibility: 'all',
      titleKey: 'clue.core_oscilloscope.title',
      shortKey: 'clue.core_oscilloscope.short',
      bodyKey: isHard ? 'clue.core_oscilloscope.body.hard' : 'clue.core_oscilloscope.body',
      vars: targetWave,
      position: { x: 11.65, y: 1.75, z: -22.0 },
      facing: 'west',
      accent: '#38bdf8',
      signLines: [isHard ? 'SCOPE SPEC (HARD)' : 'SCOPE SPEC', `Freq:  ${targetWave.freq} Hz`, `Amp:   ${targetWave.amp} V`, `Phase: ${targetWave.phase}°`]
    };
    clues.clue_core_diagnostics = {
      id: 'clue_core_diagnostics',
      roomId: 'core',
      initialVisibility: 'all',
      titleKey: 'clue.core_diagnostics.title',
      shortKey: 'clue.core_diagnostics.short',
      bodyKey: isHard ? 'clue.core_diagnostics.body.hard' : 'clue.core_diagnostics.body',
      vars: { diagBody },
      position: { x: 0, y: 1.9, z: -29.65 },
      facing: 'south',
      accent: '#facc15',
      signLines: diagSignLines
    };

    puzzles.puzzle_core_power = {
      id: 'puzzle_core_power',
      roomId: 'core',
      type: 'path_grid',
      titleKey: 'puzzle.core_power.title',
      shortKey: 'puzzle.core_power.short',
      promptKey: isHard ? 'puzzle.core_power.prompt.hard' : 'puzzle.core_power.prompt',
      errorKey: 'puzzle.core_power.error',
      solvedKey: 'puzzle.core_power.solved',
      hintKeys: ['puzzle.core_power.hint1', 'puzzle.core_power.hint2', 'puzzle.core_power.hint3'],
      vars: { pathHint: power.pathHint },
      size: power.size,
      start: power.start,
      end: power.end,
      blocked: power.blocked,
      relay: power.relay,
      witnessPath: power.witnessPath,
      position: { x: -7.5, y: 1.45, z: -18.0 },
      accent: '#f59e0b'
    };

    puzzles.puzzle_core_timeline = {
      id: 'puzzle_core_timeline',
      roomId: 'core',
      type: 'sequence_order',
      titleKey: 'puzzle.core_timeline.title',
      shortKey: 'puzzle.core_timeline.short',
      promptKey: 'puzzle.core_timeline.prompt',
      errorKey: 'puzzle.core_timeline.error',
      solvedKey: 'puzzle.core_timeline.solved',
      hintKeys: ['puzzle.core_timeline.hint1', 'puzzle.core_timeline.hint2', 'puzzle.core_timeline.hint3'],
      vars: { orderSummary },
      events: timelineSolution.map((id) => ({ id, shortKey: `evShort.${id.slice(3)}` })),
      initialOrder: timelineInitial,
      solution: timelineSolution,
      position: { x: -7.5, y: 1.45, z: -26.5 },
      accent: '#10b981'
    };

    puzzles.puzzle_core_waveform = {
      id: 'puzzle_core_waveform',
      roomId: 'core',
      type: 'waveform_match',
      titleKey: 'puzzle.core_waveform.title',
      shortKey: 'puzzle.core_waveform.short',
      promptKey: 'puzzle.core_waveform.prompt',
      errorKey: 'puzzle.core_waveform.error',
      solvedKey: 'puzzle.core_waveform.solved',
      hintKeys: ['puzzle.core_waveform.hint1', 'puzzle.core_waveform.hint2', 'puzzle.core_waveform.hint3'],
      vars: targetWave,
      target: targetWave,
      showTargetOverlay: !isHard,
      position: { x: 7.5, y: 1.45, z: -18.0 },
      accent: '#38bdf8'
    };

    puzzles.puzzle_core_quiz = {
      id: 'puzzle_core_quiz',
      roomId: 'core',
      type: 'logic_quiz',
      titleKey: 'puzzle.core_quiz.title',
      shortKey: 'puzzle.core_quiz.short',
      promptKey: 'puzzle.core_quiz.prompt',
      errorKey: 'puzzle.core_quiz.error',
      solvedKey: 'puzzle.core_quiz.solved',
      hintKeys: ['puzzle.core_quiz.hint1', 'puzzle.core_quiz.hint2', 'puzzle.core_quiz.hint3'],
      vars: { answerSummary: coreQuizSummary },
      position: { x: 7.5, y: 1.45, z: -26.5 },
      accent: '#facc15',
      questions: coreQuestions
    };

    puzzles.puzzle_core_console = {
      id: 'puzzle_core_console',
      roomId: 'core',
      type: 'core_console',
      titleKey: 'puzzle.core_console.title',
      shortKey: 'puzzle.core_console.short',
      promptKey: 'puzzle.core_console.prompt',
      errorKey: 'puzzle.core_console.error',
      solvedKey: 'puzzle.core_console.solved',
      hintKeys: ['puzzle.core_console.hint1', 'puzzle.core_console.hint2', 'puzzle.core_console.hint3'],
      vars: {},
      requires: ['puzzle_core_power', 'puzzle_core_timeline', 'puzzle_core_waveform', 'puzzle_core_quiz'],
      position: { x: 0, y: 1.45, z: -20.15 },
      accent: '#10b981'
    };

    // Room 4: Escape Airlock
    const forwardSeals = [seals.intake, seals.labs, seals.core, seals.airlock];
    const sealSol = isHard ? [...forwardSeals].reverse() : forwardSeals;
    const sealRegistryLines = [
      `1. Intake → ${sealLabel(seals.intake)}`,
      `2. Labs → ${sealLabel(seals.labs)}`,
      `3. Core → ${sealLabel(seals.core)}`,
      `4. Airlock → ${sealLabel(seals.airlock)}`
    ].join('\n');
    const registryShort = `Intake ${sealGlyph(seals.intake)}, Labs ${sealGlyph(seals.labs)}, Core ${sealGlyph(seals.core)}, Airlock ${sealGlyph(seals.airlock)}`;

    clues.clue_airlock_manifest = {
      id: 'clue_airlock_manifest',
      roomId: 'airlock',
      initialVisibility: 'all',
      titleKey: 'clue.airlock_manifest.title',
      shortKey: 'clue.airlock_manifest.short',
      bodyKey: isHard ? 'clue.airlock_manifest.body.hard' : 'clue.airlock_manifest.body',
      vars: { sealRegistryLines },
      position: { x: -7.65, y: 1.75, z: -36.0 },
      facing: 'east',
      accent: '#a78bfa',
      signLines: isHard
        ? ['SEAL REGISTRY (REV!)', `4. Airlock ${sealGlyph(seals.airlock)}`, `3. Core    ${sealGlyph(seals.core)}`, `2. Labs    ${sealGlyph(seals.labs)}`, `1. Intake  ${sealGlyph(seals.intake)}`]
        : ['SEAL REGISTRY', `1. Intake  ${sealGlyph(seals.intake)}`, `2. Labs    ${sealGlyph(seals.labs)}`, `3. Core    ${sealGlyph(seals.core)}`, `4. Airlock ${sealGlyph(seals.airlock)}`]
    };

    puzzles.puzzle_airlock_recall = {
      id: 'puzzle_airlock_recall',
      roomId: 'airlock',
      type: 'symbol_recall',
      titleKey: 'puzzle.airlock_recall.title',
      shortKey: 'puzzle.airlock_recall.short',
      promptKey: isHard ? 'puzzle.airlock_recall.prompt.hard' : 'puzzle.airlock_recall.prompt',
      errorKey: 'puzzle.airlock_recall.error',
      solvedKey: 'puzzle.airlock_recall.solved',
      hintKeys: ['puzzle.airlock_recall.hint1', 'puzzle.airlock_recall.hint2', 'puzzle.airlock_recall.hint3'],
      vars: { registryShort, orderGlyphs: sealSol.map(sealGlyph).join(' ') },
      slotLabels: isHard ? ['Airlock', 'Core', 'Labs', 'Intake'] : ['Intake', 'Labs', 'Core', 'Airlock'],
      solution: sealSol,
      position: { x: 0, y: 1.45, z: -40.7 },
      accent: '#a78bfa'
    };
  }

  const levers = {
    lever_lab_a: {
      id: 'lever_lab_a',
      roomId: 'lab_a',
      requiresPuzzle: 'puzzle_lab_a_panel',
      titleKey: 'lever.lab_a.title',
      shortKey: 'lever.lab_a.short',
      lockedKey: 'lever.lab_a.locked',
      armWindowMs: diff.leverWindowMs,
      position: { x: -1.15, y: 1.25, z: -7.0 },
      accent: '#22d3ee'
    },
    lever_lab_b: {
      id: 'lever_lab_b',
      roomId: 'lab_b',
      requiresPuzzle: 'puzzle_lab_b_panel',
      titleKey: 'lever.lab_b.title',
      shortKey: 'lever.lab_b.short',
      lockedKey: 'lever.lab_b.locked',
      armWindowMs: diff.leverWindowMs,
      position: { x: 1.15, y: 1.25, z: -7.0 },
      accent: '#f472b6'
    }
  };

  return {
    id: SCENARIO_ID,
    difficulty: diff.id,
    seed: normalizedSeed,
    seals,
    roomsOrder: [...diff.roomsOrder],
    leverWindowMs: diff.leverWindowMs,
    clues,
    puzzles,
    levers
  };
}

export const createSeededScenario = getScenario;

export function getRoomObjectiveKey(roomId, difficulty = 'medium') {
  if (roomId === 'intake') return `room.intake.objective.${difficulty}`;
  if ((roomId === 'lab_a' || roomId === 'lab_b') && difficulty === 'hard') return `room.${roomId}.objective.hard`;
  if (roomId === 'airlock') return difficulty === 'hard' ? 'room.airlock.objective.hard' : 'room.airlock.objective.medium';
  return `room.${roomId}.objective`;
}

export function createInitialPuzzleDraft(puzzle) {
  switch (puzzle.type) {
    case 'keypad':
      return '';
    case 'toggle_matrix':
      return [false, false, false, false];
    case 'path_grid': {
      const arr = Array(puzzle.size * puzzle.size).fill(false);
      arr[puzzle.start[0] * puzzle.size + puzzle.start[1]] = true;
      arr[puzzle.end[0] * puzzle.size + puzzle.end[1]] = true;
      return arr;
    }
    case 'sequence_order':
      return [...puzzle.initialOrder];
    case 'waveform_match':
      return { freq: 1, amp: 1, phase: 0 };
    case 'logic_quiz':
      return Array(puzzle.questions.length).fill(-1);
    case 'symbol_recall':
      return [null, null, null, null];
    case 'core_console':
      return { confirm: true };
    default:
      return null;
  }
}

export function validatePathGrid(puzzle, grid) {
  const { size, start, end, blocked = [], relay = null } = puzzle;
  if (!Array.isArray(grid) || grid.length !== size * size) return false;
  const blockedSet = new Set(blocked.map(([r, c]) => r * size + c));
  const startIdx = start[0] * size + start[1];
  const endIdx = end[0] * size + end[1];
  const relayIdx = relay ? relay[0] * size + relay[1] : -1;

  if (!grid[startIdx] || !grid[endIdx]) return false;
  if (blockedSet.has(startIdx) || blockedSet.has(endIdx)) return false;
  for (const idx of blockedSet) {
    if (grid[idx]) return false;
  }
  if (relayIdx >= 0 && !grid[relayIdx]) return false;

  const visited = new Set([startIdx]);
  const queue = [startIdx];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (queue.length > 0) {
    const cur = queue.shift();
    const r = Math.floor(cur / size);
    const c = cur % size;
    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
      const next = nr * size + nc;
      if (visited.has(next) || blockedSet.has(next) || !grid[next]) continue;
      visited.add(next);
      queue.push(next);
    }
  }
  return visited.has(endIdx) && (relayIdx < 0 || visited.has(relayIdx));
}

export function clampToRoom(roomId, x, z, radius = PLAYER_RADIUS) {
  const room = ROOMS[roomId];
  if (!room) return { x: 0, z: 9.6 };
  const b = room.bounds;
  let cx = Math.max(b.minX + radius, Math.min(b.maxX - radius, Number.isFinite(x) ? x : room.spawn.x));
  let cz = Math.max(b.minZ + radius, Math.min(b.maxZ - radius, Number.isFinite(z) ? z : room.spawn.z));

  for (const ob of room.obstacles) {
    const minX = ob.minX - radius;
    const maxX = ob.maxX + radius;
    const minZ = ob.minZ - radius;
    const maxZ = ob.maxZ + radius;
    if (cx > minX && cx < maxX && cz > minZ && cz < maxZ) {
      const dLeft = Math.abs(cx - minX);
      const dRight = Math.abs(maxX - cx);
      const dTop = Math.abs(cz - minZ);
      const dBottom = Math.abs(maxZ - cz);
      const m = Math.min(dLeft, dRight, dTop, dBottom);
      if (m === dLeft) cx = minX;
      else if (m === dRight) cx = maxX;
      else if (m === dTop) cz = minZ;
      else cz = maxZ;
    }
  }
  return { x: Number(cx.toFixed(3)), z: Number(cz.toFixed(3)) };
}

export function getRoomInteractables(roomId, difficulty = 'medium', seed = DEFAULT_SEED) {
  const sc = getScenario(difficulty, seed);
  const items = [];
  for (const c of Object.values(sc.clues)) {
    if (c.roomId === roomId) items.push({ kind: 'clue', id: c.id, shortKey: c.shortKey, titleKey: c.titleKey, position: c.position, accent: c.accent });
  }
  for (const p of Object.values(sc.puzzles)) {
    if (p.roomId === roomId) items.push({ kind: 'puzzle', id: p.id, shortKey: p.shortKey, titleKey: p.titleKey, position: p.position, accent: p.accent });
  }
  for (const l of Object.values(sc.levers)) {
    if (l.roomId === roomId) items.push({ kind: 'lever', id: l.id, shortKey: l.shortKey, titleKey: l.titleKey, position: l.position, accent: l.accent });
  }
  return items;
}
