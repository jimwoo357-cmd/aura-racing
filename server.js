const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const THREE_DIR = path.join(__dirname, 'node_modules', 'three', 'build');
const THREE_EXAMPLES_DIR = path.join(__dirname, 'node_modules', 'three', 'examples');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

// --- Pure Node.js RFC 6455 WebSocket helpers ---
function encodeFrame(data) {
  const payload = Buffer.from(typeof data === 'string' ? data : JSON.stringify(data), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendWS(client, obj) {
  if (!client || !client.socket || client.socket.destroyed || !client.socket.writable) return;
  try {
    client.socket.write(encodeFrame(obj));
  } catch (_) {}
}

function sendPong(socket, payload) {
  if (!socket || socket.destroyed || !socket.writable) return;
  const len = Math.min(payload.length, 125);
  const frame = Buffer.alloc(2 + len);
  frame[0] = 0x8a;
  frame[1] = len;
  payload.copy(frame, 2, 0, len);
  try { socket.write(frame); } catch (_) {}
}

// --- Room & Multiplayer State ---
const rooms = new Map();
let nextClientId = 1;

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function serializeRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    maxPlayers: room.maxPlayers,
    laps: room.laps,
    trackId: room.trackId,
    started: room.started,
    players: Array.from(room.players.values()).map(p => ({
      id: p.id,
      name: p.name,
      carId: p.carId,
      color: p.color,
      wheelColor: p.wheelColor,
      ready: p.ready,
      finished: p.finished,
      finishTime: p.finishTime
    }))
  };
}

function broadcastRoom(room, msg, excludeId = null) {
  const frame = encodeFrame(msg);
  for (const [pid, player] of room.players) {
    if (pid === excludeId) continue;
    if (player.socket && !player.socket.destroyed && player.socket.writable) {
      try { player.socket.write(frame); } catch (_) {}
    }
  }
}

function leaveCurrentRoom(client) {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  client.roomCode = null;
  if (!room) return;
  room.players.delete(client.id);
  if (room.players.size === 0) {
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === client.id) {
    room.hostId = room.players.keys().next().value;
  }
  broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
}

function handleMessage(client, raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch (_) {
    return;
  }

  switch (msg.type) {
    case 'list_rooms': {
      const list = [];
      for (const room of rooms.values()) {
        if (!room.started && room.players.size < room.maxPlayers) {
          list.push({
            code: room.code,
            trackId: room.trackId,
            laps: room.laps,
            playersCount: room.players.size,
            maxPlayers: room.maxPlayers
          });
        }
      }
      sendWS(client, { type: 'rooms_list', rooms: list });
      break;
    }

    case 'create_room': {
      leaveCurrentRoom(client);
      const code = generateRoomCode();
      const maxPlayers = Math.max(2, Math.min(8, parseInt(msg.maxPlayers, 10) || 4));
      const laps = Math.max(2, Math.min(20, parseInt(msg.laps, 10) || 3));
      const trackId = String(msg.trackId || 'night-city');

      client.name = String(msg.name || `Piloto ${client.id}`).slice(0, 18);
      client.carId = String(msg.carId || 'bmw-m3-gtr');
      client.color = String(msg.color || '#e2e8f0');
      client.wheelColor = String(msg.wheelColor || '#94a3b8');
      client.ready = true;
      client.finished = false;
      client.finishTime = 0;

      const room = {
        code,
        hostId: client.id,
        maxPlayers,
        laps,
        trackId,
        started: false,
        players: new Map([[client.id, client]])
      };
      rooms.set(code, room);
      client.roomCode = code;
      sendWS(client, { type: 'room_joined', clientId: client.id, room: serializeRoom(room) });
      break;
    }

    case 'join_room': {
      const code = String(msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        sendWS(client, { type: 'error', message: `Sala "${code}" não encontrada.` });
        return;
      }
      if (room.started) {
        sendWS(client, { type: 'error', message: 'A corrida nesta sala já começou.' });
        return;
      }
      if (room.players.size >= room.maxPlayers) {
        sendWS(client, { type: 'error', message: `Sala cheia (${room.maxPlayers}/${room.maxPlayers}).` });
        return;
      }
      leaveCurrentRoom(client);
      client.name = String(msg.name || `Piloto ${client.id}`).slice(0, 18);
      client.carId = String(msg.carId || 'bmw-m3-gtr');
      client.color = String(msg.color || '#38bdf8');
      client.wheelColor = String(msg.wheelColor || '#94a3b8');
      client.ready = false;
      client.finished = false;
      client.finishTime = 0;

      room.players.set(client.id, client);
      client.roomCode = code;
      sendWS(client, { type: 'room_joined', clientId: client.id, room: serializeRoom(room) });
      broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) }, client.id);
      break;
    }

    case 'update_player': {
      const room = rooms.get(client.roomCode);
      if (!room) return;
      if (msg.carId) client.carId = String(msg.carId);
      if (msg.color) client.color = String(msg.color);
      if (msg.wheelColor) client.wheelColor = String(msg.wheelColor);
      if (typeof msg.ready === 'boolean') client.ready = msg.ready;
      broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
      break;
    }

    case 'update_room': {
      const room = rooms.get(client.roomCode);
      if (!room || room.hostId !== client.id || room.started) return;
      if (msg.trackId) room.trackId = String(msg.trackId);
      if (msg.laps) room.laps = Math.max(2, Math.min(20, parseInt(msg.laps, 10) || 3));
      if (msg.maxPlayers) room.maxPlayers = Math.max(2, Math.min(8, parseInt(msg.maxPlayers, 10) || 4));
      broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
      break;
    }

    case 'start_race': {
      const room = rooms.get(client.roomCode);
      if (!room || room.hostId !== client.id) return;
      room.started = true;
      for (const p of room.players.values()) {
        p.finished = false;
        p.finishTime = 0;
      }
      broadcastRoom(room, { type: 'race_start', room: serializeRoom(room) });
      break;
    }

    case 'race_state': {
      const room = rooms.get(client.roomCode);
      if (!room || !room.started) return;
      broadcastRoom(room, {
        type: 'peer_state',
        id: client.id,
        x: msg.x,
        y: msg.y,
        z: msg.z,
        ry: msg.ry,
        sp: msg.sp,
        ni: msg.ni,
        lap: msg.lap,
        pr: msg.pr
      }, client.id);
      break;
    }

    case 'race_finish': {
      const room = rooms.get(client.roomCode);
      if (!room) return;
      client.finished = true;
      client.finishTime = Number(msg.time) || 0;
      broadcastRoom(room, {
        type: 'peer_finish',
        id: client.id,
        name: client.name,
        time: client.finishTime
      });
      break;
    }

    case 'leave_room': {
      leaveCurrentRoom(client);
      break;
    }
  }
}

// --- HTTP Static Server ---
const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  let filePath;
  if (urlPath.startsWith('/vendor/three/examples/')) {
    const rel = urlPath.replace('/vendor/three/examples/', '');
    filePath = path.join(THREE_EXAMPLES_DIR, rel);
    if (!filePath.startsWith(THREE_EXAMPLES_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
  } else if (urlPath.startsWith('/vendor/three/')) {
    const rel = urlPath.replace('/vendor/three/', '');
    filePath = path.join(THREE_DIR, rel);
    if (!filePath.startsWith(THREE_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
  } else {
    const safeRel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    filePath = path.join(PUBLIC_DIR, safeRel);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    const ext = path.extname(filePath).toLowerCase();
    const isManifest = path.basename(filePath).toLowerCase() === 'manifest.json' || ext === '.webmanifest';
    const contentType = isManifest
      ? 'application/manifest+json; charset=utf-8'
      : (MIME_TYPES[ext] || 'application/octet-stream');
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache'
    });
    res.end(content);
  });
});

// --- WebSocket Upgrade ---
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '', ''
  ].join('\r\n'));

  const client = {
    id: `p${nextClientId++}`,
    socket,
    roomCode: null,
    name: 'Piloto',
    carId: 'bmw-m3-gtr',
    color: '#e2e8f0',
    wheelColor: '#94a3b8',
    ready: false,
    finished: false,
    finishTime: 0
  };

  sendWS(client, { type: 'welcome', clientId: client.id });

  let buffer = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 2) {
      const b0 = buffer[0];
      const b1 = buffer[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buffer.length < 4) break;
        payloadLen = buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buffer.length < 10) break;
        payloadLen = Number(buffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (buffer.length < offset + maskLen + payloadLen) break;

      const mask = masked ? buffer.subarray(offset, offset + 4) : null;
      offset += maskLen;
      const payload = Buffer.from(buffer.subarray(offset, offset + payloadLen));
      buffer = buffer.subarray(offset + payloadLen);

      if (masked && mask) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i % 4];
        }
      }

      if (opcode === 0x8) {
        socket.end();
        return;
      } else if (opcode === 0x9) {
        sendPong(socket, payload);
      } else if (opcode === 0x1) {
        handleMessage(client, payload.toString('utf8'));
      }
    }
  });

  socket.on('close', () => leaveCurrentRoom(client));
  socket.on('error', () => leaveCurrentRoom(client));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n========================================`);
  console.log(`  AURA RACING SERVER ONLINE`);
  console.log(`  Local:   http://localhost:${PORT}`);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`  Rede:    http://${net.address}:${PORT}`);
      }
    }
  }
  console.log(`========================================\n`);
});
