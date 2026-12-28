import * as THREE from './vendor/three.module.js';
import {
  ROOMS,
  EYE_HEIGHT,
  WALL_HEIGHT,
  INTERACT_RANGE,
  getScenario,
  clampToRoom,
  getRoomInteractables
} from '/scenarios/sector8.js';

function makeSignTexture(lines, accent = '#38bdf8', bg = '#0f172a') {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = accent;
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

  ctx.fillStyle = accent;
  ctx.fillRect(8, 8, canvas.width - 16, 56);

  ctx.fillStyle = '#071019';
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(lines[0] || '', canvas.width / 2, 36);

  ctx.fillStyle = '#f1f5f9';
  ctx.font = 'bold 24px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'left';
  const bodyLines = lines.slice(1);
  const gap = bodyLines.length >= 4 ? 46 : 54;
  bodyLines.forEach((line, i) => {
    ctx.fillText(line, 34, 108 + i * gap);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSealTexture(glyph, label, accent) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(10, 18, 32, 0.94)';
  ctx.beginPath();
  ctx.roundRect(12, 12, 232, 232, 28);
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 12;
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.font = 'bold 110px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(glyph, 128, 108);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 24px ui-monospace, monospace';
  ctx.fillText(label, 128, 200);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeNameplateTexture(nickname, symbol, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = 'rgba(11, 16, 25, 0.88)';
  ctx.beginPath();
  ctx.roundRect(4, 6, 248, 52, 26);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.font = 'bold 28px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(symbol, 22, 33);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 24px system-ui, sans-serif';
  ctx.fillText(String(nickname || '').slice(0, 14), 58, 33);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createWorld(canvas, { onInteract, onPing, onPose, onTargetChange, onStep }) {
  let renderer = null;
  let webglAvailable = true;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  } catch (err) {
    webglAvailable = false;
    console.warn('WebGL unavailable, running HUD-only fallback:', err);
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c1423');
  scene.fog = new THREE.Fog('#0c1423', 18, 48);

  const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.rotation.order = 'YXZ';

  // Crisp bright lighting (zero expensive shadow maps)
  scene.add(new THREE.HemisphereLight('#dceeff', '#1f2937', 1.45));
  const dir = new THREE.DirectionalLight('#f8fafc', 0.9);
  dir.position.set(8, 16, 12);
  scene.add(dir);

  const wallMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.85, metalness: 0.1 });
  const floorMat = new THREE.MeshStandardMaterial({ color: '#131d2e', roughness: 0.9, metalness: 0.05 });
  const ceilMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.95 });

  function addBox(w, h, d, x, y, z, mat, parent = scene) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  function buildRoomShell(room) {
    const b = room.bounds;
    const w = b.maxX - b.minX;
    const d = b.maxZ - b.minZ;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;

    addBox(w, 0.1, d, cx, -0.05, cz, floorMat);
    addBox(w, 0.1, d, cx, WALL_HEIGHT + 0.05, cz, ceilMat);

    const accentMat = new THREE.MeshStandardMaterial({
      color: room.accent,
      emissive: room.accent,
      emissiveIntensity: 0.45,
      roughness: 0.4
    });
    addBox(w - 0.8, 0.02, 0.14, cx, 0.01, b.minZ + 0.5, accentMat);
    addBox(w - 0.8, 0.02, 0.14, cx, 0.01, b.maxZ - 0.5, accentMat);

    for (const ob of room.obstacles) {
      const ow = ob.maxX - ob.minX;
      const od = ob.maxZ - ob.minZ;
      const isPillar = ob.height >= WALL_HEIGHT - 0.1;
      const mat = new THREE.MeshStandardMaterial({
        color: isPillar ? '#0f2922' : '#2b3952',
        emissive: isPillar ? '#064e3b' : '#000000',
        emissiveIntensity: isPillar ? 0.35 : 0,
        roughness: 0.55
      });
      addBox(ow, ob.height, od, (ob.minX + ob.maxX) / 2, ob.height / 2, (ob.minZ + ob.maxZ) / 2, mat);
      if (isPillar) {
        addBox(ow + 0.12, 0.12, od + 0.12, (ob.minX + ob.maxX) / 2, 2.7, (ob.minZ + ob.maxZ) / 2, accentMat);
        addBox(ow + 0.12, 0.12, od + 0.12, (ob.minX + ob.maxX) / 2, 0.55, (ob.minZ + ob.maxZ) / 2, accentMat);
      }
    }

    const lightBar = new THREE.Mesh(
      new THREE.BoxGeometry(Math.min(4.8, w * 0.4), 0.08, 0.4),
      new THREE.MeshBasicMaterial({ color: room.accent })
    );
    lightBar.position.set(cx, WALL_HEIGHT - 0.06, cz);
    scene.add(lightBar);
  }

  Object.values(ROOMS).forEach(buildRoomShell);

  // Room Seal posters (always visible inside each wing for Airlock recall!)
  function addSealPoster(glyph, label, accent, x, y, z, rotY = 0) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.95),
      new THREE.MeshBasicMaterial({ map: makeSealTexture(glyph, label, accent) })
    );
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    scene.add(mesh);
  }
  addSealPoster('▲', 'SEAL #1', '#f59e0b', -5.4, 2.5, 0.16, 0);
  addSealPoster('◆', 'SEAL #2', '#22d3ee', -5.0, 2.9, -13.84, 0);
  addSealPoster('◆', 'SEAL #2', '#f472b6', 5.0, 2.9, -13.84, 0);
  addSealPoster('●', 'SEAL #3', '#10b981', 0, 3.2, -20.36, 0);
  addSealPoster('■', 'SEAL #4', '#a78bfa', 5.0, 2.4, -41.8, 0);

  // Outer perimeter walls
  // Room 1: Intake (z ∈ [0, 12], x ∈ [-8, 8])
  addBox(16.4, WALL_HEIGHT, 0.25, 0, WALL_HEIGHT / 2, 12.12, wallMat);
  addBox(0.25, WALL_HEIGHT, 12.2, -8.12, WALL_HEIGHT / 2, 6, wallMat);
  addBox(0.25, WALL_HEIGHT, 12.2, 8.12, WALL_HEIGHT / 2, 6, wallMat);
  // Divider at z = 0 (Blast Door 1 opening x ∈ [-2, 2])
  addBox(8.0, WALL_HEIGHT, 0.25, -6.0, WALL_HEIGHT / 2, 0, wallMat);
  addBox(8.0, WALL_HEIGHT, 0.25, 6.0, WALL_HEIGHT / 2, 0, wallMat);
  addBox(4.0, 0.9, 0.25, 0, WALL_HEIGHT - 0.45, 0, wallMat);

  // Room 2: Observation Labs (z ∈ [-14, 0], x ∈ [-10, 10])
  addBox(0.25, WALL_HEIGHT, 14.2, -10.12, WALL_HEIGHT / 2, -7, wallMat);
  addBox(0.25, WALL_HEIGHT, 14.2, 10.12, WALL_HEIGHT / 2, -7, wallMat);
  // Divider at z = -14 (Core Door opening x ∈ [-2.2, 2.2])
  addBox(9.8, WALL_HEIGHT, 0.25, -7.1, WALL_HEIGHT / 2, -14.0, wallMat);
  addBox(9.8, WALL_HEIGHT, 0.25, 7.1, WALL_HEIGHT / 2, -14.0, wallMat);
  addBox(4.4, 0.9, 0.25, 0, WALL_HEIGHT - 0.45, -14.0, wallMat);

  // Room 3: The Server Core (z ∈ [-30, -14], x ∈ [-12, 12])
  addBox(0.25, WALL_HEIGHT, 16.2, -12.12, WALL_HEIGHT / 2, -22, wallMat);
  addBox(0.25, WALL_HEIGHT, 16.2, 12.12, WALL_HEIGHT / 2, -22, wallMat);
  // Divider at z = -30 (Airlock Door opening x ∈ [-2, 2])
  addBox(10.0, WALL_HEIGHT, 0.25, -7.0, WALL_HEIGHT / 2, -30.0, wallMat);
  addBox(10.0, WALL_HEIGHT, 0.25, 7.0, WALL_HEIGHT / 2, -30.0, wallMat);
  addBox(4.0, 0.9, 0.25, 0, WALL_HEIGHT - 0.45, -30.0, wallMat);

  // Room 4: Escape Airlock (z ∈ [-42, -30], x ∈ [-8, 8])
  addBox(0.25, WALL_HEIGHT, 12.2, -8.12, WALL_HEIGHT / 2, -36, wallMat);
  addBox(0.25, WALL_HEIGHT, 12.2, 8.12, WALL_HEIGHT / 2, -36, wallMat);
  addBox(16.4, WALL_HEIGHT, 0.25, 0, WALL_HEIGHT / 2, -42.12, wallMat);

  // Circular Outer Airlock Hatch Frame on north wall (z = -41.9)
  const hatchRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.65, 0.16, 12, 32),
    new THREE.MeshStandardMaterial({ color: '#a78bfa', emissive: '#a78bfa', emissiveIntensity: 0.45, metalness: 0.6, roughness: 0.25 })
  );
  hatchRing.position.set(0, 2.0, -41.88);
  scene.add(hatchRing);
  const hatchDisc = new THREE.Mesh(
    new THREE.CylinderGeometry(1.55, 1.55, 0.12, 28),
    new THREE.MeshStandardMaterial({ color: '#1e1b4b', metalness: 0.5, roughness: 0.35 })
  );
  hatchDisc.rotation.x = Math.PI / 2;
  hatchDisc.position.set(0, 2.0, -41.92);
  scene.add(hatchDisc);

  // Animated doors
  const doorIntakeMesh = addBox(
    3.9, 3.1, 0.22, 0, 1.55, 0,
    new THREE.MeshStandardMaterial({ color: '#334155', emissive: '#f59e0b', emissiveIntensity: 0.14, metalness: 0.4, roughness: 0.4 })
  );
  const doorCoreMesh = addBox(
    4.3, 3.1, 0.22, 0, 1.55, -14.0,
    new THREE.MeshStandardMaterial({ color: '#1e293b', emissive: '#10b981', emissiveIntensity: 0.18, metalness: 0.45, roughness: 0.35 })
  );
  const doorAirlockMesh = addBox(
    3.9, 3.1, 0.22, 0, 1.55, -30.0,
    new THREE.MeshStandardMaterial({ color: '#1e1b4b', emissive: '#a78bfa', emissiveIntensity: 0.2, metalness: 0.45, roughness: 0.35 })
  );

  // Reinforced translucent glass bulkhead between Lab A and Lab B
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#7dd3fc', transparent: true, opacity: 0.2, roughness: 0.1, metalness: 0.3, depthWrite: false
  });
  const frameMat = new THREE.MeshStandardMaterial({ color: '#0f172a', metalness: 0.6, roughness: 0.3 });
  const bulkheadGlassMesh = addBox(0.08, WALL_HEIGHT, 14.0, 0, WALL_HEIGHT / 2, -7.0, glassMat);
  for (const zPost of [-13.8, -10.5, -7.0, -3.5, -0.2]) {
    addBox(0.18, WALL_HEIGHT, 0.18, 0, WALL_HEIGHT / 2, zPost, frameMat);
  }
  addBox(0.2, 0.2, 14.0, 0, 0.1, -7.0, frameMat);
  addBox(0.2, 0.2, 14.0, 0, WALL_HEIGHT - 0.1, -7.0, frameMat);

  // Dynamic scenario group (rebuilt if difficulty changes)
  const scenarioGroup = new THREE.Group();
  scene.add(scenarioGroup);

  let builtDifficulty = null;
  let interactMeshes = [];
  const leverHandles = new Map();
  const puzzleLights = new Map();

  const PUZZLE_TYPE_LABEL = {
    keypad: 'KEYPAD TERMINAL',
    toggle_matrix: 'OVERRIDE MATRIX',
    path_grid: 'POWER GRID',
    sequence_order: 'TIMELINE TERMINAL',
    waveform_match: 'WAVEFORM SCOPE',
    logic_quiz: 'LOGIC QUIZ',
    symbol_recall: 'SEAL RECALL',
    core_console: 'CORE CONSOLE'
  };

  function rebuildScenarioObjects(difficulty) {
    while (scenarioGroup.children.length > 0) {
      scenarioGroup.remove(scenarioGroup.children[0]);
    }
    interactMeshes = [];
    leverHandles.clear();
    puzzleLights.clear();
    builtDifficulty = difficulty;

    const sc = getScenario(difficulty);

    for (const clue of Object.values(sc.clues)) {
      const tex = makeSignTexture(clue.signLines, clue.accent);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.32, 0.08), new THREE.MeshBasicMaterial({ map: tex }));
      mesh.position.set(clue.position.x, clue.position.y, clue.position.z);
      if (clue.facing === 'east') mesh.rotation.y = Math.PI / 2;
      else if (clue.facing === 'west') mesh.rotation.y = -Math.PI / 2;
      else if (clue.facing === 'up') {
        mesh.scale.set(0.65, 0.65, 1);
        mesh.rotation.x = -Math.PI / 3;
        mesh.position.y = 1.15;
      }
      mesh.userData = { kind: 'clue', id: clue.id, shortKey: clue.shortKey };
      scenarioGroup.add(mesh);
      interactMeshes.push(mesh);
    }

    for (const pz of Object.values(sc.puzzles)) {
      const group = new THREE.Group();
      group.position.set(pz.position.x, pz.position.y, pz.position.z);
      if (pz.roomId === 'core' && pz.id !== 'puzzle_core_console') {
        group.rotation.y = pz.position.x < 0 ? 0.45 : -0.45;
      }

      const chassis = new THREE.Mesh(
        new THREE.BoxGeometry(1.18, 1.18, 0.28),
        new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.5, roughness: 0.35 })
      );
      chassis.userData = { kind: 'puzzle', id: pz.id, shortKey: pz.shortKey };
      group.add(chassis);
      interactMeshes.push(chassis);

      const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(1.02, 0.64),
        new THREE.MeshBasicMaterial({
          map: makeSignTexture(
            [PUZZLE_TYPE_LABEL[pz.type] || 'TERMINAL', 'Click or [E]', 'Open Station'],
            pz.accent
          )
        })
      );
      screen.position.set(0, 0.14, 0.15);
      screen.userData = { kind: 'puzzle', id: pz.id, shortKey: pz.shortKey };
      group.add(screen);
      interactMeshes.push(screen);

      const light = new THREE.Mesh(
        new THREE.SphereGeometry(0.085, 12, 12),
        new THREE.MeshBasicMaterial({ color: '#f59e0b' })
      );
      light.position.set(0, -0.36, 0.16);
      group.add(light);
      puzzleLights.set(pz.id, light);

      scenarioGroup.add(group);
    }

    for (const lv of Object.values(sc.levers)) {
      const group = new THREE.Group();
      group.position.set(lv.position.x, 0, lv.position.z);

      const pedestal = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 1.1, 0.55),
        new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.5, roughness: 0.4 })
      );
      pedestal.position.y = 0.55;
      pedestal.userData = { kind: 'lever', id: lv.id, shortKey: lv.shortKey };
      group.add(pedestal);
      interactMeshes.push(pedestal);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.48, 0.62, 24),
        new THREE.MeshBasicMaterial({ color: lv.accent, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.03;
      group.add(ring);

      const handlePivot = new THREE.Group();
      handlePivot.position.set(0, 1.1, 0);
      const arm = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.04, 0.65, 10),
        new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.6, roughness: 0.25 })
      );
      arm.position.y = 0.32;
      handlePivot.add(arm);

      const knob = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 14, 14),
        new THREE.MeshBasicMaterial({ color: '#64748b' })
      );
      knob.position.y = 0.65;
      knob.userData = { kind: 'lever', id: lv.id, shortKey: lv.shortKey };
      handlePivot.add(knob);
      interactMeshes.push(knob);

      handlePivot.rotation.z = -0.45;
      group.add(handlePivot);
      leverHandles.set(lv.id, { pivot: handlePivot, knob, ring });
      scenarioGroup.add(group);
    }
  }

  rebuildScenarioObjects('medium');

  // Avatars (pass-through)
  const avatarGroupMap = new Map();
  function syncAvatar(player, localId) {
    if (player.id === localId || !player.connected) {
      const existing = avatarGroupMap.get(player.id);
      if (existing) {
        scene.remove(existing.group);
        avatarGroupMap.delete(player.id);
      }
      return;
    }

    let entry = avatarGroupMap.get(player.id);
    if (!entry) {
      const group = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({
        color: player.color, emissive: player.color, emissiveIntensity: 0.22, transparent: true, opacity: 1
      });
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.85, 6, 12), bodyMat);
      body.position.y = 0.72;
      group.add(body);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 12), bodyMat);
      head.position.y = 1.48;
      group.add(head);

      const visor = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.1, 0.14),
        new THREE.MeshBasicMaterial({ color: '#0f172a' })
      );
      visor.position.set(0, 1.5, -0.18);
      group.add(visor);

      const spriteMat = new THREE.SpriteMaterial({
        map: makeNameplateTexture(player.nickname, player.symbol, player.color),
        transparent: true,
        depthTest: false
      });
      const label = new THREE.Sprite(spriteMat);
      label.position.set(0, 2.02, 0);
      label.scale.set(1.6, 0.4, 1);
      label.renderOrder = 10;
      group.add(label);

      group.position.set(player.pose.x, 0, player.pose.z);
      scene.add(group);
      entry = { group, bodyMat, spriteMat, target: { x: player.pose.x, z: player.pose.z, yaw: player.pose.yaw } };
      avatarGroupMap.set(player.id, entry);
    } else {
      entry.target.x = player.pose.x;
      entry.target.z = player.pose.z;
      entry.target.yaw = player.pose.yaw;
    }
  }

  const pingMeshes = new Map();
  function syncPings(pings = []) {
    const aliveIds = new Set(pings.map((p) => p.id));
    for (const [id, mesh] of pingMeshes.entries()) {
      if (!aliveIds.has(id)) {
        scene.remove(mesh);
        pingMeshes.delete(id);
      }
    }
    for (const p of pings) {
      if (pingMeshes.has(p.id)) continue;
      const mesh = new THREE.Group();
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.22, 0.34, 24),
        new THREE.MeshBasicMaterial({ color: p.color, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthTest: false })
      );
      ring.renderOrder = 20;
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.03, 0.03, 2.4, 8),
        new THREE.MeshBasicMaterial({ color: p.color, transparent: true, opacity: 0.5, depthTest: false })
      );
      beam.position.y = 0.6;
      beam.renderOrder = 19;
      const tag = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: makeNameplateTexture(p.author, p.symbol, p.color),
          transparent: true,
          depthTest: false
        })
      );
      tag.position.set(0, 1.0, 0);
      tag.scale.set(1.3, 0.33, 1);
      tag.renderOrder = 21;
      mesh.add(ring, beam, tag);
      mesh.position.set(p.x, p.y, p.z);
      mesh.userData.expiresAt = p.expiresAt;
      scene.add(mesh);
      pingMeshes.set(p.id, mesh);
    }
  }

  let active = false;
  let currentWing = 'intake';
  let localPlayerId = null;
  const pos = { x: ROOMS.intake.spawn.x, z: ROOMS.intake.spawn.z };
  let yaw = ROOMS.intake.spawn.yaw;
  let pitch = -0.04;
  let stepAccum = 0;
  let doors = { door_intake: false, door_bulkhead: false, door_core: false, door_airlock: false };
  let lastTarget = null;

  const keys = new Set();
  let dragging = false;
  let pointerDownPos = null;
  let lastPointer = null;
  let movedDistance = 0;
  const raycaster = new THREE.Raycaster();
  const centerNdc = new THREE.Vector2(0, 0);

  function setActive(flag) {
    active = flag;
    if (!flag) keys.clear();
  }

  function teleportToSpawn(wing = currentWing) {
    const r = ROOMS[wing];
    if (!r) return;
    currentWing = wing;
    pos.x = r.spawn.x;
    pos.z = r.spawn.z;
    yaw = r.spawn.yaw;
    pitch = -0.04;
    onPose?.({ x: pos.x, y: 0, z: pos.z, yaw });
  }

  function applyState(state, playerId, forceSnap = false) {
    localPlayerId = playerId;
    if (state.difficulty && state.difficulty !== builtDifficulty) {
      rebuildScenarioObjects(state.difficulty);
    }

    const me = state.players.find((p) => p.id === playerId);
    if (me) {
      const wingChanged = me.wing !== currentWing;
      currentWing = me.wing;
      if (wingChanged || forceSnap) {
        pos.x = me.pose.x;
        pos.z = me.pose.z;
        yaw = me.pose.yaw;
        pitch = -0.04;
      }
    }

    doors = { ...doors, ...(state.doors || {}) };

    for (const [id, pz] of Object.entries(state.puzzles || {})) {
      const light = puzzleLights.get(id);
      if (light) light.material.color.set(pz.solved ? '#34d399' : '#f59e0b');
    }

    const now = Date.now();
    for (const [id, lv] of Object.entries(state.levers || {})) {
      const entry = leverHandles.get(id);
      if (!entry) continue;
      const armed = lv.armedUntil > now;
      entry.pivot.rotation.z = armed ? 0.55 : -0.45;
      entry.knob.material.color.set(armed ? '#34d399' : lv.unlocked ? '#f59e0b' : '#64748b');
      entry.ring.material.color.set(armed ? '#34d399' : lv.unlocked ? '#f59e0b' : '#475569');
    }

    const seen = new Set();
    for (const p of state.players) {
      seen.add(p.id);
      syncAvatar(p, localPlayerId);
    }
    for (const id of [...avatarGroupMap.keys()]) {
      if (!seen.has(id)) {
        scene.remove(avatarGroupMap.get(id).group);
        avatarGroupMap.delete(id);
      }
    }

    syncPings(state.pings || []);
  }

  function applyPoses(poses) {
    for (const item of poses) {
      if (item.id === localPlayerId) continue;
      const entry = avatarGroupMap.get(item.id);
      if (entry) {
        entry.target.x = item.pose.x;
        entry.target.z = item.pose.z;
        entry.target.yaw = item.pose.yaw;
      }
    }
  }

  function findFocusTarget() {
    raycaster.setFromCamera(centerNdc, camera);
    const hits = raycaster.intersectObjects(interactMeshes, false);
    if (hits.length > 0 && hits[0].distance <= INTERACT_RANGE) {
      return hits[0].object.userData;
    }
    const items = getRoomInteractables(currentWing, builtDifficulty || 'medium');
    let best = null;
    let bestDist = INTERACT_RANGE;
    for (const item of items) {
      const d = Math.hypot(item.position.x - pos.x, item.position.z - pos.z);
      if (d < bestDist) {
        bestDist = d;
        best = { kind: item.kind, id: item.id, shortKey: item.shortKey, position: item.position };
      }
    }
    return best;
  }

  function triggerPing() {
    if (!active) return;
    raycaster.setFromCamera(centerNdc, camera);
    const hits = raycaster.intersectObjects(interactMeshes, false);
    if (hits.length > 0 && hits[0].distance <= 20) {
      const pt = hits[0].point;
      onPing?.({ x: pt.x, y: pt.y, z: pt.z, targetId: hits[0].object.userData.id });
      return;
    }
    const dirVec = new THREE.Vector3();
    camera.getWorldDirection(dirVec);
    onPing?.({
      x: camera.position.x + dirVec.x * 4.0,
      y: Math.max(0.6, camera.position.y + dirVec.y * 4.0),
      z: camera.position.z + dirVec.z * 4.0,
      targetId: null
    });
  }

  function interactAtPointer(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(interactMeshes, false);
    if (hits.length > 0 && hits[0].distance <= INTERACT_RANGE + 1.2) {
      onInteract?.(hits[0].object.userData);
      return true;
    }
    return false;
  }

  window.addEventListener('keydown', (e) => {
    if (!active || document.querySelector('dialog[open]')) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const code = e.code;
    keys.add(code);
    if (code === 'KeyE') {
      const tgt = lastTarget || findFocusTarget();
      if (tgt) onInteract?.(tgt);
    } else if (code === 'KeyQ') {
      triggerPing();
    } else if (code === 'KeyU') {
      teleportToSpawn(currentWing);
    } else if (code === 'KeyL') {
      if (document.pointerLockElement === canvas) document.exitPointerLock?.();
      else canvas.requestPointerLock?.();
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!active) return;
    triggerPing();
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (!active || e.button !== 0) return;
    dragging = true;
    movedDistance = 0;
    pointerDownPos = { x: e.clientX, y: e.clientY };
    lastPointer = { x: e.clientX, y: e.clientY };
  });

  window.addEventListener('pointermove', (e) => {
    if (!active) return;
    if (document.pointerLockElement === canvas) {
      yaw -= e.movementX * 0.0028;
      pitch = Math.max(-1.1, Math.min(1.1, pitch - e.movementY * 0.0028));
      return;
    }
    if (!dragging || !lastPointer) return;
    const dx = e.clientX - lastPointer.x;
    const dy = e.clientY - lastPointer.y;
    movedDistance += Math.hypot(dx, dy);
    lastPointer = { x: e.clientX, y: e.clientY };
    yaw -= dx * 0.0045;
    pitch = Math.max(-1.1, Math.min(1.1, pitch - dy * 0.0045));
  });

  window.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    if (active && pointerDownPos && movedDistance < 6) {
      interactAtPointer(e.clientX, e.clientY);
    }
    pointerDownPos = null;
    lastPointer = null;
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer?.setSize(window.innerWidth, window.innerHeight);
  });

  let lastTime = performance.now();
  let rafId = 0;

  function tick(now) {
    rafId = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    if (active && !document.querySelector('dialog[open]')) {
      let fwd = 0;
      let strafe = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) fwd += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) fwd -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) strafe += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) strafe -= 1;

      if (fwd !== 0 || strafe !== 0) {
        const len = Math.hypot(fwd, strafe);
        fwd /= len;
        strafe /= len;
        const speed = 4.4 * dt;
        const sin = Math.sin(yaw);
        const cos = Math.cos(yaw);
        const nx = pos.x + (-sin * fwd + cos * strafe) * speed;
        const nz = pos.z + (-cos * fwd - sin * strafe) * speed;
        const clamped = clampToRoom(currentWing, nx, nz);
        const moved = Math.hypot(clamped.x - pos.x, clamped.z - pos.z);
        pos.x = clamped.x;
        pos.z = clamped.z;
        stepAccum += moved;
        if (stepAccum > 1.35) {
          stepAccum = 0;
          onStep?.();
        }
        onPose?.({ x: pos.x, y: 0, z: pos.z, yaw });
      }
    }

    camera.position.set(pos.x, EYE_HEIGHT, pos.z);
    camera.rotation.set(pitch, yaw, 0);

    // Smooth door animations
    doorIntakeMesh.position.y += ((doors.door_intake ? 4.6 : 1.55) - doorIntakeMesh.position.y) * Math.min(1, dt * 4);
    bulkheadGlassMesh.position.y += ((doors.door_bulkhead ? 6.2 : WALL_HEIGHT / 2) - bulkheadGlassMesh.position.y) * Math.min(1, dt * 3);
    doorCoreMesh.position.y += ((doors.door_core ? 4.6 : 1.55) - doorCoreMesh.position.y) * Math.min(1, dt * 4);
    doorAirlockMesh.position.y += ((doors.door_airlock ? 4.6 : 1.55) - doorAirlockMesh.position.y) * Math.min(1, dt * 4);
    hatchDisc.material.emissive?.set(doors.door_airlock ? '#34d399' : '#000000');

    for (const entry of avatarGroupMap.values()) {
      entry.group.position.x += (entry.target.x - entry.group.position.x) * Math.min(1, dt * 10);
      entry.group.position.z += (entry.target.z - entry.group.position.z) * Math.min(1, dt * 10);
      entry.group.rotation.y = entry.target.yaw;
      const dist = Math.hypot(entry.group.position.x - pos.x, entry.group.position.z - pos.z);
      const opacity = dist < 1.8 ? Math.max(0.22, dist / 1.8) : 1.0;
      entry.bodyMat.opacity = opacity;
      entry.spriteMat.opacity = opacity;
    }

    const wallNow = Date.now();
    for (const [id, mesh] of pingMeshes.entries()) {
      if (mesh.userData.expiresAt <= wallNow) {
        scene.remove(mesh);
        pingMeshes.delete(id);
        continue;
      }
      const pulse = 1 + Math.sin(now * 0.008) * 0.18;
      mesh.children[0].scale.set(pulse, pulse, 1);
      mesh.children[0].lookAt(camera.position);
    }

    if (active) {
      const tgt = findFocusTarget();
      if (tgt?.id !== lastTarget?.id) {
        lastTarget = tgt;
        onTargetChange?.(tgt);
      }
    }

    renderer?.render(scene, camera);
  }

  rafId = requestAnimationFrame(tick);

  return {
    webglAvailable,
    setActive,
    teleportToSpawn,
    applyState,
    applyPoses,
    triggerPing,
    destroy() {
      cancelAnimationFrame(rafId);
      renderer?.dispose();
    }
  };
}
