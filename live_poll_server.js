// live_poll_server.js
// Simple real-time classroom poll with 8 options (A-H)
// Features:
// - Presenter page with live percentages
// - Student page with no registration
// - QR code + join link
// - Instant answer updates (no submit button)
// - Students can change answers
// - Presenter can clear/reset answers anytime
//
// Run:
//   npm init -y
//   npm install express socket.io
//   node live_poll_server.js
//
// Open:
//   Presenter: http://localhost:3000/presenter
//   Student:   http://localhost:3000/student
//
// Notes:
// - This app does not enforce an app-level student cap, but the real number of users
//   it can handle depends on your hosting/server resources.
// - Poll data is stored in memory, so restarting the server clears all responses.

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');
const os = require('os');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const OPTIONS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

function getLocalIpAddress() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return 'localhost';
}

function getPublicBaseUrl(req) {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const host = req.headers.host;

  if (forwardedProto && host) {
    return `${forwardedProto}://${host}`;
  }

  if (host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
    const protocol = req.protocol || 'http';
    return `${protocol}://${host}`;
  }

  return `http://${getLocalIpAddress()}:${PORT}`;
}

// In-memory room store
// rooms[roomCode] = {
//   createdAt,
//   responses: { studentId: 'A' | 'B' | ... },
// }
const rooms = {};

function createRoomCode(length = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < length; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  if (rooms[code]) return createRoomCode(length);
  return code;
}

function ensureRoom(roomCode) {
  if (!rooms[roomCode]) {
    rooms[roomCode] = {
      createdAt: Date.now(),
      responses: {},
    };
  }
  return rooms[roomCode];
}

function getCounts(roomCode) {
  const room = rooms[roomCode];
  const counts = Object.fromEntries(OPTIONS.map((opt) => [opt, 0]));

  if (!room) {
    return {
      total: 0,
      counts,
      percentages: Object.fromEntries(OPTIONS.map((opt) => [opt, 0])),
    };
  }

  for (const answer of Object.values(room.responses)) {
    if (counts[answer] !== undefined) counts[answer] += 1;
  }

  const total = Object.keys(room.responses).length;
  const percentages = {};

  for (const opt of OPTIONS) {
    percentages[opt] = total === 0 ? 0 : Number(((counts[opt] / total) * 100).toFixed(1));
  }

  return { total, counts, percentages };
}

function broadcastResults(roomCode) {
  io.to(`room:${roomCode}`).emit('poll:update', {
    roomCode,
    ...getCounts(roomCode),
  });
}

app.get('/', (req, res) => {
  res.redirect('/presenter');
});

app.get('/api/create-room', (req, res) => {
  const roomCode = createRoomCode();
  ensureRoom(roomCode);
  res.json({
    roomCode,
    baseUrl: getPublicBaseUrl(req),
  });
});

app.get('/presenter', (req, res) => {
  res.type('html').send(`
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Live Poll Presenter</title>
  <script src="/socket.io/socket.io.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/qrcode/build/qrcode.min.js"></script>
  <style>
    :root {
      --bg: #0f172a;
      --panel: #111827;
      --panel-2: #1f2937;
      --text: #f9fafb;
      --muted: #cbd5e1;
      --accent: #22c55e;
      --danger: #ef4444;
      --line: #334155;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Arial, sans-serif;
      background: linear-gradient(135deg, #0f172a, #111827);
      color: var(--text);
    }
    .wrap {
      max-width: 1200px;
      margin: 0 auto;
      padding: 24px;
    }
    h1 { margin: 0 0 8px; }
    .sub { color: var(--muted); margin-bottom: 24px; }
    .grid {
      display: grid;
      grid-template-columns: 340px 1fr;
      gap: 24px;
    }
    .card {
      background: rgba(17, 24, 39, 0.95);
      border: 1px solid var(--line);
      border-radius: 18px;
      padding: 20px;
      box-shadow: 0 10px 30px rgba(0,0,0,0.25);
    }
    .room-code {
      font-size: 2rem;
      font-weight: 700;
      letter-spacing: 0.12em;
      margin: 10px 0 16px;
    }
    .join-link {
      display: block;
      margin-top: 12px;
      word-break: break-all;
      color: #93c5fd;
      text-decoration: none;
    }
    .btn-row {
      display: flex;
      gap: 12px;
      flex-wrap: wrap;
      margin-top: 18px;
    }
    button {
      border: 0;
      border-radius: 12px;
      padding: 12px 16px;
      font-size: 1rem;
      font-weight: 700;
      cursor: pointer;
    }
    .primary { background: var(--accent); color: #052e16; }
    .danger { background: var(--danger); color: white; }
    .secondary { background: #334155; color: white; }
    .stats-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      margin-bottom: 20px;
    }
    .total {
      font-size: 1.2rem;
      font-weight: 700;
    }
    .bars {
      display: grid;
      gap: 14px;
    }
    .bar-row {
      display: grid;
      grid-template-columns: 44px 1fr 120px;
      gap: 12px;
      align-items: center;
    }
    .bar-label {
      font-weight: 700;
      font-size: 1.1rem;
      text-align: center;
      background: var(--panel-2);
      padding: 10px 0;
      border-radius: 12px;
      border: 1px solid var(--line);
    }
    .bar-track {
      width: 100%;
      height: 24px;
      background: #0b1220;
      border-radius: 999px;
      overflow: hidden;
      border: 1px solid var(--line);
    }
    .bar-fill {
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, #22c55e, #10b981);
      transition: width 0.15s ease;
    }
    .bar-value {
      text-align: right;
      color: var(--muted);
      font-weight: 700;
    }
    #qrcode {
      display: flex;
      justify-content: center;
      background: white;
      border-radius: 16px;
      padding: 14px;
      margin-top: 12px;
      min-height: 220px;
      align-items: center;
    }
    .hint {
      color: var(--muted);
      font-size: 0.95rem;
      margin-top: 12px;
      line-height: 1.5;
    }
    @media (max-width: 920px) {
      .grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Live Poll Presenter View</h1>
    <div class="sub">Students join without registration, answers update instantly, and students cannot see the live results.</div>

    <div class="grid">
      <div class="card">
        <div><strong>Poll Room</strong></div>
        <div id="roomCode" class="room-code">Creating...</div>
        <div><strong>Join Link</strong></div>
        <a id="joinLink" class="join-link" target="_blank" rel="noopener"></a>
        <div id="qrcode"></div>
        <div class="btn-row">
          <button id="newRoomBtn" class="secondary">New Room</button>
          <button id="resetBtn" class="danger">Clear Answers</button>
        </div>
        <div class="hint">
          Students can tap one option and their choice appears immediately here. They can change answers anytime.<br><br>
          For phones to work, your Mac and the students' phones must be on the same Wi-Fi unless you deploy this online.
        </div>
      </div>

      <div class="card">
        <div class="stats-top">
          <div class="total">Responses: <span id="totalCount">0</span></div>
          <div id="status">Waiting for students...</div>
        </div>
        <div id="bars" class="bars"></div>
      </div>
    </div>
  </div>

  <script>
    const socket = io();
    const OPTIONS = ['A','B','C','D','E','F','G','H'];
    const barsEl = document.getElementById('bars');
    const totalCountEl = document.getElementById('totalCount');
    const roomCodeEl = document.getElementById('roomCode');
    const joinLinkEl = document.getElementById('joinLink');
    const qrcodeEl = document.getElementById('qrcode');
    const statusEl = document.getElementById('status');
    const newRoomBtn = document.getElementById('newRoomBtn');
    const resetBtn = document.getElementById('resetBtn');

    let roomCode = '';

    function buildBars() {
      barsEl.innerHTML = OPTIONS.map(opt => 
        '<div class="bar-row">' +
          '<div class="bar-label">' + opt + '</div>' +
          '<div class="bar-track"><div id="fill-' + opt + '" class="bar-fill"></div></div>' +
          '<div id="value-' + opt + '" class="bar-value">0.0% (0)</div>' +
        '</div>'
      ).join('');
    }

    function renderResults(data) {
      totalCountEl.textContent = data.total;
      statusEl.textContent = data.total === 0 ? 'Waiting for students...' : 'Live updates active';

      OPTIONS.forEach(opt => {
        const fill = document.getElementById('fill-' + opt);
        const value = document.getElementById('value-' + opt);
        fill.style.width = data.percentages[opt] + '%';
        value.textContent = data.percentages[opt].toFixed(1) + '% (' + data.counts[opt] + ')';
      });
    }

    function currentStudentLink(code, baseUrlOverride) {
      const baseUrl = baseUrlOverride || window.location.origin;
      return baseUrl + '/student?room=' + encodeURIComponent(code);
    }

    function renderRoom(code, baseUrlOverride) {
      roomCode = code;
      roomCodeEl.textContent = code;
      const link = currentStudentLink(code, baseUrlOverride);
      joinLinkEl.href = link;
      joinLinkEl.textContent = link;

      qrcodeEl.innerHTML = '';
      QRCode.toCanvas(link, { width: 200, margin: 1 }, (err, canvas) => {
        if (err) {
          qrcodeEl.textContent = 'Could not generate QR code.';
          return;
        }
        qrcodeEl.appendChild(canvas);
      });

      socket.emit('presenter:join', { roomCode });
    }

    async function createRoom() {
      try {
        const res = await fetch('/api/create-room');
        if (!res.ok) {
          throw new Error('Could not create room.');
        }
        const data = await res.json();
        renderRoom(data.roomCode, data.baseUrl);
      } catch (err) {
        roomCodeEl.textContent = 'Error';
        joinLinkEl.textContent = 'Could not create room. Refresh the page and try again.';
        qrcodeEl.textContent = 'QR code unavailable';
        statusEl.textContent = 'Room creation failed';
        console.error(err);
      }
    }

    socket.on('poll:update', (data) => {
      if (data.roomCode !== roomCode) return;
      renderResults(data);
    });

    newRoomBtn.addEventListener('click', createRoom);

    resetBtn.addEventListener('click', () => {
      if (!roomCode) return;
      socket.emit('poll:reset', { roomCode });
    });

    buildBars();
    createRoom();
  </script>
</body>
</html>
  `);
});

app.get('/student', (req, res) => {
  res.type('html').send(`
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Join Poll</title>
  <script src="/socket.io/socket.io.js"></script>
  <style>
    :root {
      --bg: #0f172a;
      --card: #111827;
      --text: #f9fafb;
      --muted: #cbd5e1;
      --line: #334155;
      --active: #22c55e;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Arial, sans-serif;
      background: linear-gradient(135deg, #0f172a, #111827);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .card {
      width: 100%;
      max-width: 760px;
      background: rgba(17, 24, 39, 0.96);
      border: 1px solid var(--line);
      border-radius: 20px;
      padding: 24px;
      box-shadow: 0 10px 30px rgba(0,0,0,0.25);
    }
    h1 { margin-top: 0; }
    .muted { color: var(--muted); }
    .room {
      margin: 12px 0 20px;
      font-size: 1.25rem;
      font-weight: 700;
      letter-spacing: 0.08em;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 14px;
      margin-top: 20px;
    }
    .opt {
      appearance: none;
      border: 1px solid var(--line);
      border-radius: 16px;
      background: #0b1220;
      color: var(--text);
      min-height: 86px;
      font-size: 1.5rem;
      font-weight: 800;
      cursor: pointer;
      transition: transform 0.08s ease, border-color 0.12s ease, background 0.12s ease;
    }
    .opt:hover { transform: translateY(-1px); }
    .opt.active {
      border-color: var(--active);
      background: rgba(34, 197, 94, 0.15);
      box-shadow: inset 0 0 0 1px rgba(34, 197, 94, 0.55);
    }
    .small {
      margin-top: 18px;
      color: var(--muted);
      line-height: 1.5;
    }
    .error {
      padding: 14px;
      border-radius: 14px;
      background: rgba(239, 68, 68, 0.12);
      border: 1px solid rgba(239, 68, 68, 0.35);
      color: #fecaca;
      margin-top: 16px;
    }
    @media (max-width: 640px) {
      .grid { grid-template-columns: repeat(2, 1fr); }
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>Join Poll</h1>
    <div class="muted">Tap one answer. Your choice is sent immediately. You can change it any time.</div>
    <div class="room">Room: <span id="roomCodeText">---</span></div>
    <div id="errorBox" style="display:none" class="error"></div>
    <div id="options" class="grid"></div>
    <div class="small">You will not see other students' answers.</div>
  </div>

  <script>
    const socket = io();
    const OPTIONS = ['A','B','C','D','E','F','G','H'];
    const params = new URLSearchParams(window.location.search);
    const roomCode = (params.get('room') || '').trim().toUpperCase();
    const roomCodeText = document.getElementById('roomCodeText');
    const optionsEl = document.getElementById('options');
    const errorBox = document.getElementById('errorBox');

    let selected = '';
    let studentId = localStorage.getItem('pollStudentId');

    if (!studentId) {
      studentId = (crypto && crypto.randomUUID) ? crypto.randomUUID() : 'student-' + Math.random().toString(36).slice(2);
      localStorage.setItem('pollStudentId', studentId);
    }

    function showError(msg) {
      errorBox.style.display = 'block';
      errorBox.textContent = msg;
    }

    function hideError() {
      errorBox.style.display = 'none';
      errorBox.textContent = '';
    }

    function renderOptions() {
      optionsEl.innerHTML = OPTIONS.map(opt => 
        '<button class="opt' + (selected === opt ? ' active' : '') + '" data-opt="' + opt + '">' + opt + '</button>'
      ).join('');

      document.querySelectorAll('.opt').forEach(btn => {
        btn.addEventListener('click', () => {
          const answer = btn.dataset.opt;
          selected = answer;
          renderOptions();
          socket.emit('student:answer', { roomCode, studentId, answer });
        });
      });
    }

    roomCodeText.textContent = roomCode || 'Missing';
    renderOptions();

    if (!roomCode) {
      showError('Missing room code. Please open the student link from the presenter QR code or link.');
    } else {
      hideError();
      socket.emit('student:join', { roomCode, studentId });
    }

    socket.on('student:state', (data) => {
      if (data.roomCode !== roomCode) return;
      if (data.selected && OPTIONS.includes(data.selected)) {
        selected = data.selected;
        renderOptions();
      }
    });

    socket.on('poll:reset:student', (data) => {
      if (data.roomCode !== roomCode) return;
      selected = '';
      renderOptions();
    });
  </script>
</body>
</html>
  `);
});

io.on('connection', (socket) => {
  socket.on('presenter:join', ({ roomCode }) => {
    if (!roomCode) return;
    ensureRoom(roomCode);
    socket.join(`room:${roomCode}`);
    broadcastResults(roomCode);
  });

  socket.on('student:join', ({ roomCode, studentId }) => {
    if (!roomCode || !studentId) return;
    const room = ensureRoom(roomCode);
    socket.join(`room:${roomCode}`);
    socket.emit('student:state', {
      roomCode,
      selected: room.responses[studentId] || '',
    });
    broadcastResults(roomCode);
  });

  socket.on('student:answer', ({ roomCode, studentId, answer }) => {
    if (!roomCode || !studentId || !OPTIONS.includes(answer)) return;
    const room = ensureRoom(roomCode);
    room.responses[studentId] = answer;
    broadcastResults(roomCode);
  });

  socket.on('poll:reset', ({ roomCode }) => {
    if (!roomCode || !rooms[roomCode]) return;
    rooms[roomCode].responses = {};
    io.to(`room:${roomCode}`).emit('poll:reset:student', { roomCode });
    broadcastResults(roomCode);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const ip = getLocalIpAddress();
  console.log(`Live poll app running:`);
  console.log(`- Presenter (this Mac): http://localhost:${PORT}/presenter`);
  console.log(`- Presenter (same Wi-Fi): http://${ip}:${PORT}/presenter`);
  console.log(`- Student base link: http://${ip}:${PORT}/student`);
});
