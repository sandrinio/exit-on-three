// WebSocket client with reconnect token (localStorage or ?session=<id> sessionStorage override).

const params = new URLSearchParams(window.location.search);
const sessionOverride = params.get('session');

function getStorage() {
  return sessionOverride ? window.sessionStorage : window.localStorage;
}

function tokenKey(roomCode) {
  const suffix = sessionOverride ? `:${sessionOverride}` : '';
  return `e3_token:${roomCode}${suffix}`;
}

export function getSavedToken(roomCode) {
  try {
    return getStorage().getItem(tokenKey(roomCode)) || '';
  } catch {
    return '';
  }
}

export function saveToken(roomCode, token) {
  try {
    getStorage().setItem(tokenKey(roomCode), token);
  } catch {
    // ignore storage errors
  }
}

export function clearToken(roomCode) {
  try {
    getStorage().removeItem(tokenKey(roomCode));
  } catch {
    // ignore storage errors
  }
}

function nicknameKey() {
  const suffix = sessionOverride ? `:${sessionOverride}` : '';
  return `e3_nickname${suffix}`;
}

export function getSavedNickname() {
  try {
    return getStorage().getItem(nicknameKey()) || '';
  } catch {
    return '';
  }
}

export function saveNickname(nickname) {
  try {
    const clean = String(nickname || '').trim().slice(0, 24);
    if (clean) getStorage().setItem(nicknameKey(), clean);
  } catch {
    // ignore storage errors
  }
}

export function createNetClient({ onMessage, onStatus }) {
  let ws = null;
  let lastJoin = null;
  let manualClose = false;
  let reconnectTimer = null;
  let lastPoseSent = 0;

  function connect() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${window.location.host}/ws`);
    onStatus?.('connecting');

    ws.addEventListener('open', () => {
      onStatus?.('open');
      if (lastJoin) {
        const token = lastJoin.roomCode ? getSavedToken(lastJoin.roomCode) : '';
        send({ ...lastJoin, token: token || lastJoin.token || '' });
      }
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === 'welcome' && msg.roomCode && msg.token) {
        saveToken(msg.roomCode, msg.token);
        lastJoin = {
          type: 'join_room',
          roomCode: msg.roomCode,
          nickname: lastJoin?.nickname || 'Explorer',
          token: msg.token
        };
      }
      onMessage?.(msg);
    });

    ws.addEventListener('close', () => {
      if (!manualClose && lastJoin) {
        onStatus?.('closed');
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connect, 1500);
      }
    });

    ws.addEventListener('error', () => {
      // handled by close
    });
  }

  function send(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  function createRoom(nickname, soloMode = false) {
    manualClose = false;
    lastJoin = { type: 'create_room', nickname, soloMode: Boolean(soloMode) };
    if (ws && ws.readyState === WebSocket.OPEN) {
      send(lastJoin);
    } else {
      connect();
    }
  }

  function joinRoom(roomCode, nickname) {
    manualClose = false;
    const code = String(roomCode || '').trim().toUpperCase();
    const token = getSavedToken(code);
    lastJoin = { type: 'join_room', roomCode: code, nickname, token };
    if (ws && ws.readyState === WebSocket.OPEN) {
      send(lastJoin);
    } else {
      connect();
    }
  }

  function sendPose(pose) {
    const now = performance.now();
    if (now - lastPoseSent < 60) return;
    lastPoseSent = now;
    send({ type: 'pose', ...pose });
  }

  function leaveRoom() {
    send({ type: 'leave_room' });
    manualClose = true;
    lastJoin = null;
    clearTimeout(reconnectTimer);
    onStatus?.('open');
    ws?.close();
  }

  function cancelReconnect() {
    manualClose = true;
    lastJoin = null;
    clearTimeout(reconnectTimer);
    onStatus?.('open');
  }

  function close() {
    manualClose = true;
    clearTimeout(reconnectTimer);
    ws?.close();
  }

  return { connect, send, createRoom, joinRoom, sendPose, leaveRoom, cancelReconnect, close };
}
