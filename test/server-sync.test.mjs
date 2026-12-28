import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createServer } from '../server.js';

function openClient(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const queue = [];
    const waiters = [];

    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (waiters.length > 0) {
        const idx = waiters.findIndex((w) => w.pred(msg));
        if (idx !== -1) {
          const [w] = waiters.splice(idx, 1);
          clearTimeout(w.timer);
          w.resolve(msg);
          return;
        }
      }
      queue.push(msg);
    });

    ws.on('open', () => {
      resolve({
        ws,
        send(obj) {
          ws.send(JSON.stringify(obj));
        },
        waitFor(pred, timeoutMs = 3000) {
          const idx = queue.findIndex(pred);
          if (idx !== -1) return Promise.resolve(queue.splice(idx, 1)[0]);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              const wi = waiters.findIndex((w) => w.timer === timer);
              if (wi !== -1) waiters.splice(wi, 1);
              rej(new Error('Timed out waiting for WS message'));
            }, timeoutMs);
            waiters.push({ pred, resolve: res, reject: rej, timer });
          });
        },
        close() {
          return new Promise((res) => {
            if (ws.readyState === WebSocket.CLOSED) return res();
            ws.once('close', () => res());
            ws.close();
          });
        }
      });
    });

    ws.on('error', reject);
  });
}

async function startTestServer(opts = {}) {
  const srv = createServer({ disconnectGraceMs: 120, heartbeatMs: 60000, airlockHoldMs: 150, ...opts });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  return { srv, port: srv.server.address().port };
}

test('Easy difficulty: 2-room run (Intake -> Labs -> Escaped) with 12s levers', async () => {
  const { srv, port } = await startTestServer();
  const alice = await openClient(port);
  const bob = await openClient(port);
  try {
    alice.send({ type: 'create_room', nickname: 'Alice', difficulty: 'easy' });
    const wa = await alice.waitFor((m) => m.type === 'welcome');
    assert.equal(wa.state.difficulty, 'easy');
    assert.equal(wa.state.leverWindowMs, 12000);

    bob.send({ type: 'join_room', roomCode: wa.roomCode, nickname: 'Bob' });
    await bob.waitFor((m) => m.type === 'welcome');

    alice.send({ type: 'set_ready', ready: true });
    bob.send({ type: 'set_ready', ready: true });
    await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'playing');

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: '421985' });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'split_labs');

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_a_panel', answer: [false, true, true, false] });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_b_panel', answer: [true, false, true, true] });
    await alice.waitFor((m) => m.type === 'state' && m.state.levers.lever_lab_a.unlocked && m.state.levers.lever_lab_b.unlocked);

    alice.send({ type: 'lever_arm', leverId: 'lever_lab_a' });
    bob.send({ type: 'lever_arm', leverId: 'lever_lab_b' });
    const escaped = await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'escaped');
    assert.equal(escaped.state.doors.door_bulkhead, true);
    assert.equal(escaped.state.splits.coreMs, null);
  } finally {
    await alice.close();
    await bob.close();
    await srv.close();
  }
});

test('Medium 4-room run + per-player hint isolation/deduplication + airlock cancel & launch', async () => {
  const { srv, port } = await startTestServer();
  const alice = await openClient(port);
  const bob = await openClient(port);
  try {
    alice.send({ type: 'create_room', nickname: 'Alice' });
    const wa = await alice.waitFor((m) => m.type === 'welcome');
    assert.equal(wa.state.difficulty, 'medium');

    bob.send({ type: 'join_room', roomCode: wa.roomCode, nickname: 'Bob' });
    const wb = await bob.waitFor((m) => m.type === 'welcome');

    // Switch difficulty in lobby (hard -> medium)
    alice.send({ type: 'set_difficulty', difficulty: 'hard' });
    const diffHard = await bob.waitFor((m) => m.type === 'state' && m.state.difficulty === 'hard');
    assert.equal(diffHard.state.leverWindowMs, 6000);
    alice.send({ type: 'set_difficulty', difficulty: 'medium' });
    await bob.waitFor((m) => m.type === 'state' && m.state.difficulty === 'medium');

    alice.send({ type: 'set_ready', ready: true });
    bob.send({ type: 'set_ready', ready: true });
    await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'playing');

    // Per-player hint isolation & deduplication
    alice.send({ type: 'request_hint', puzzleId: 'puzzle_intake_keypad' });
    const ha = await alice.waitFor((m) => m.type === 'state' && m.state.myHints.puzzle_intake_keypad === 1);
    assert.equal(ha.state.stats.hintsUsed, 1);

    bob.send({ type: 'request_hint', puzzleId: 'puzzle_intake_keypad' });
    const hb = await bob.waitFor((m) => m.type === 'state' && m.state.myHints.puzzle_intake_keypad === 1);
    assert.equal(hb.state.stats.hintsUsed, 1); // deduplicated (same puzzle + tier 1)

    // Room 1 requires both keypad + quiz on Medium
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: '421985' });
    const afterKeypad = await alice.waitFor((m) => m.type === 'state' && m.state.puzzles.puzzle_intake_keypad.solved);
    assert.equal(afterKeypad.state.doors.door_intake, false);

    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_quiz', answer: [1, 1] });
    const split = await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'split_labs');
    assert.equal(split.state.doors.door_intake, true);

    // Room 2 -> Core
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_a_panel', answer: [false, true, true, false] });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_b_panel', answer: [true, false, true, true] });
    await alice.waitFor((m) => m.type === 'state' && m.state.levers.lever_lab_a.unlocked && m.state.levers.lever_lab_b.unlocked);

    alice.send({ type: 'lever_arm', leverId: 'lever_lab_a' });
    bob.send({ type: 'lever_arm', leverId: 'lever_lab_b' });
    const core = await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'enter_core');
    assert.equal(core.state.players.every((p) => p.wing === 'core'), true);

    // Core console rejects before all 4 stations solved
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_console', answer: {} });
    const earlyConsole = await alice.waitFor((m) => m.type === 'puzzle_result' && m.puzzleId === 'puzzle_core_console');
    assert.equal(earlyConsole.ok, false);

    // Solve all 4 Core stations
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_power', answer: [true, false, false, true, false, false, true, true, true] });
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_timeline', answer: ['ev_spike', 'ev_seal', 'ev_backup', 'ev_beacon'] });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_waveform', answer: { freq: 3, amp: 2, phase: 90 } });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_quiz', answer: [1, 1, 2] });
    await alice.waitFor(
      (m) =>
        m.type === 'state' &&
        m.state.puzzles.puzzle_core_power.solved &&
        m.state.puzzles.puzzle_core_timeline.solved &&
        m.state.puzzles.puzzle_core_waveform.solved &&
        m.state.puzzles.puzzle_core_quiz.solved
    );

    // Unlock Airlock via Core Console
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_console', answer: {} });
    const airlock = await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'enter_airlock');
    assert.equal(airlock.state.doors.door_core, true);
    assert.equal(airlock.state.players.every((p) => p.wing === 'airlock'), true);

    // Solve Airlock Seal Recall
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_airlock_recall', answer: ['triangle', 'diamond', 'circle', 'square'] });
    await alice.waitFor((m) => m.type === 'state' && m.state.airlock.unlocked);

    // Ready check -> countdown -> cancel on unready -> ready again -> escaped
    alice.send({ type: 'airlock_ready', ready: true });
    bob.send({ type: 'airlock_ready', ready: true });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'airlock_countdown');

    bob.send({ type: 'airlock_ready', ready: false });
    const cancelled = await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'airlock_cancelled');
    assert.equal(cancelled.state.phase, 'playing');

    bob.send({ type: 'airlock_ready', ready: true });
    const escaped = await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'escaped');
    assert.equal(escaped.state.doors.door_airlock, true);
    assert.ok(escaped.state.splits.intakeMs >= 0);
    assert.ok(escaped.state.splits.labsMs >= 0);
    assert.ok(escaped.state.splits.coreMs >= 0);
    assert.ok(escaped.state.splits.airlockMs >= 0);
    assert.equal(escaped.state.stats.hintsUsed, 1);
    assert.equal(wb.playerId !== wa.playerId, true);
  } finally {
    await alice.close();
    await bob.close();
    await srv.close();
  }
});

test('Hard difficulty: 4-room run enforces inverted switches, relay grid, 5-event timeline, reverse seals', async () => {
  const { srv, port } = await startTestServer();
  const alice = await openClient(port);
  const bob = await openClient(port);
  try {
    alice.send({ type: 'create_room', nickname: 'Alice', difficulty: 'hard' });
    const wa = await alice.waitFor((m) => m.type === 'welcome');
    bob.send({ type: 'join_room', roomCode: wa.roomCode, nickname: 'Bob' });
    await bob.waitFor((m) => m.type === 'welcome');

    alice.send({ type: 'set_ready', ready: true });
    bob.send({ type: 'set_ready', ready: true });
    await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'playing');

    // Medium PIN fails on Hard!
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: '421985' });
    const bad = await alice.waitFor((m) => m.type === 'puzzle_result' && m.puzzleId === 'puzzle_intake_keypad');
    assert.equal(bad.ok, false);

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: '851942' });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_quiz', answer: [3, 2, 1] });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'split_labs');

    // Inverted switches
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_a_panel', answer: [false, false, true, true] });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_b_panel', answer: [true, true, true, false] });
    await alice.waitFor((m) => m.type === 'state' && m.state.levers.lever_lab_a.unlocked && m.state.levers.lever_lab_b.unlocked);

    alice.send({ type: 'lever_arm', leverId: 'lever_lab_a' });
    bob.send({ type: 'lever_arm', leverId: 'lever_lab_b' });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'enter_core');

    // Hard Core stations
    const hardGrid = [
      true, false, false, false,
      true, false, false, false,
      true, true, false, false,
      false, true, true, true
    ];
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_power', answer: hardGrid });
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_timeline', answer: ['ev_drift', 'ev_spike', 'ev_seal', 'ev_backup', 'ev_beacon'] });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_waveform', answer: { freq: 4, amp: 3, phase: 270 } });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_quiz', answer: [2, 0, 1] });
    await alice.waitFor(
      (m) =>
        m.type === 'state' &&
        m.state.puzzles.puzzle_core_power.solved &&
        m.state.puzzles.puzzle_core_timeline.solved &&
        m.state.puzzles.puzzle_core_waveform.solved &&
        m.state.puzzles.puzzle_core_quiz.solved
    );

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_console', answer: {} });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'enter_airlock');

    // Reverse seals
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_airlock_recall', answer: ['square', 'circle', 'diamond', 'triangle'] });
    await alice.waitFor((m) => m.type === 'state' && m.state.airlock.unlocked);

    alice.send({ type: 'airlock_ready', ready: true });
    bob.send({ type: 'airlock_ready', ready: true });
    const escaped = await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'escaped');
    assert.equal(escaped.state.difficulty, 'hard');
  } finally {
    await alice.close();
    await bob.close();
    await srv.close();
  }
});

test('split scaling N = 2..18, 19th player rejection, and reconnect token recovery', async () => {
  const { srv, port } = await startTestServer();
  const clients = [];
  let recon = null;
  try {
    for (let i = 0; i < 18; i++) clients.push(await openClient(port));
    clients[0].send({ type: 'create_room', nickname: 'P1', difficulty: 'easy' });
    const w0 = await clients[0].waitFor((m) => m.type === 'welcome');
    for (let i = 1; i < 18; i++) {
      clients[i].send({ type: 'join_room', roomCode: w0.roomCode, nickname: `P${i + 1}` });
      await clients[i].waitFor((m) => m.type === 'welcome');
    }

    const extra = await openClient(port);
    extra.send({ type: 'join_room', roomCode: w0.roomCode, nickname: 'P19' });
    const fullErr = await extra.waitFor((m) => m.type === 'error' && m.key === 'error.room_full');
    assert.ok(fullErr);
    await extra.close();

    for (const c of clients) c.send({ type: 'set_ready', ready: true });
    await clients[0].waitFor((m) => m.type === 'state' && m.state.phase === 'playing');

    clients[0].send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: '421985' });
    const split = await clients[0].waitFor((m) => m.type === 'state' && m.event?.kind === 'split_labs');
    assert.equal(split.state.players.filter((p) => p.wing === 'lab_a').length, 9);
    assert.equal(split.state.players.filter((p) => p.wing === 'lab_b').length, 9);

    await clients[0].close();
    await new Promise((r) => setTimeout(r, 180));
    recon = await openClient(port);
    recon.send({ type: 'join_room', roomCode: w0.roomCode, nickname: 'P1', token: w0.token });
    const wr = await recon.waitFor((m) => m.type === 'welcome');
    assert.equal(wr.reconnected, true);
    assert.equal(wr.state.players.length, 18);
  } finally {
    await Promise.all(clients.map((c) => c.close()));
    if (recon) await recon.close();
    await srv.close();
  }
});
