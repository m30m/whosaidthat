import http from 'node:http';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { Game, GameError } from './game.js';
import { startTunnel } from './tunnel.js';

const here = (p) => new URL(p, import.meta.url);
const FILES = {
  '/': ['public/play.html', 'text/html'],
  '/tv': ['public/tv.html', 'text/html'],
  '/play.js': ['public/play.js', 'text/javascript'],
  '/tv.js': ['public/tv.js', 'text/javascript'],
  '/shared.js': ['public/shared.js', 'text/javascript'],
  '/style.css': ['public/style.css', 'text/css'],
  '/display.woff2': ['node_modules/@fontsource/bowlby-one/files/bowlby-one-latin-400-normal.woff2', 'font/woff2'],
  '/body.woff2': ['node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2', 'font/woff2'],
  '/body-ext.woff2': ['node_modules/@fontsource-variable/figtree/files/figtree-latin-ext-wght-normal.woff2', 'font/woff2'],
};

// The TV screen controls the game, so only this laptop may open it, never someone coming through the tunnel.
function isThisLaptop(req) {
  const ip = req.socket.remoteAddress ?? '';
  const proxied = ['x-forwarded-for', 'cf-connecting-ip', 'cf-ray', 'forwarded'].some((h) => h in req.headers);
  return !proxied && /^(::1|127\.|::ffff:127\.)/.test(ip) && /^(localhost|127\.0\.0\.1)(:|$)/.test(req.headers.host ?? '');
}

const server = http.createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/tv' && !isThisLaptop(req)) return res.writeHead(302, { location: '/' }).end();
  const file = FILES[path];
  if (!file) return res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  try {
    const body = await readFile(here(file[0]));
    const font = file[1].startsWith('font');
    res.writeHead(200, {
      'content-type': font ? file[1] : `${file[1]}; charset=utf-8`,
      'cache-control': font ? 'public, max-age=86400' : 'no-cache',
    }).end(body);
  } catch {
    res.writeHead(500).end();
  }
});

// ---- live connections ----

const game = new Game();
const join = { url: null, qr: null, status: 'starting', note: '' };
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

server.on('upgrade', (req, socket, head) => {
  let sameSite = false;
  try { sameSite = new URL(req.headers.origin).host === req.headers.host; } catch { /* no origin */ }
  const path = req.url.split('?')[0];
  const tv = path === '/ws/tv';
  if (!sameSite || (tv ? !isThisLaptop(req) : path !== '/ws')) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => connect(ws, tv));
});

const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));

function broadcast() {
  for (const ws of wss.clients) {
    if (ws.isTv) send(ws, { type: 'state', state: game.view(), join });
    else if (ws.playerId) send(ws, { type: 'state', state: game.view(ws.playerId) });
  }
}

let pending = null, clock = null;
function changed() {
  broadcast();
  clearTimeout(clock);
  // One extra second lets the last keystrokes arrive.
  if (game.deadline) clock = setTimeout(() => { game.expire(); changed(); }, Math.max(0, game.deadline + 1000 - Date.now()));
  // Short pause so everyone sees the last tick appear on the TV.
  if (game.ready && !pending) {
    pending = setTimeout(() => {
      pending = null;
      if (!game.ready) return;
      game.advance();
      changed();
    }, 1200);
  }
}

const socketsOf = (id) => [...wss.clients].filter((ws) => ws.playerId === id);

function attach(ws, player) {
  for (const old of socketsOf(player.id)) if (old !== ws) { old.playerId = null; send(old, { type: 'replaced' }); }
  ws.playerId = player.id;
  game.setConnected(player.id, true);
  send(ws, { type: 'joined', token: player.token });
}

function connect(ws, tv) {
  ws.isTv = tv;
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('close', () => {
    if (!ws.playerId) return;
    game.setConnected(ws.playerId, false);
    changed();
  });
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'draft') return ws.playerId && game.saveDraft(ws.playerId, msg.value); // nobody else needs to know
    try {
      handle(ws, msg);
    } catch (err) {
      if (!(err instanceof GameError)) console.error(err);
      send(ws, { type: 'error', message: err instanceof GameError ? err.message : 'Something went wrong. Try again.' });
    }
    changed();
  });
  if (tv) changed();
}

function handle(ws, msg) {
  const id = ws.playerId;
  const controls = ws.isTv || (id && id === game.hostId);
  switch (msg.type) {
    case 'resume': {
      const p = game.byToken(msg.token);
      return p ? attach(ws, p) : send(ws, { type: 'unknown' });
    }
    case 'join': return id ? undefined : attach(ws, game.join(msg.name));
    case 'avatar': return game.setAvatar(id, msg.emoji);
    case 'question': return game.submitQuestion(id, msg.text);
    case 'answer': return game.submitAnswer(id, msg.text);
    case 'guesses': return game.submitGuesses(id, msg.guesses);
    case 'edit': return game.edit(id);
    case 'next':
      // "from" stops a double tap (or phone and laptop together) from skipping a screen.
      if (controls && msg.from === `${game.phase}:${game.roundNumber}`) game.advance();
      return;
    case 'end': return controls ? game.end() : undefined;
    case 'skip': return ws.isTv ? game.skipChooser() : undefined;
    case 'host': return ws.isTv ? game.setHost(msg.id) : undefined;
    case 'remove':
      if (!ws.isTv) return;
      game.remove(msg.id);
      for (const s of socketsOf(msg.id)) { s.playerId = null; send(s, { type: 'unknown' }); }
      return;
  }
}

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
  if (game.waiting.length || game.ready) changed(); // someone's grace period may have run out
}, 10_000);

// ---- start ----

async function setJoin(status, url, note = '') {
  const qr = url ? await QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }) : null;
  Object.assign(join, { status, url, note, qr });
  if (url) console.log(`\n  Players join at  ${url}${note ? `\n  ${note}` : ''}\n`);
  broadcast();
}

function lanUrl(port) {
  const nets = Object.values(os.networkInterfaces()).flat();
  const ip = nets.find((n) => n.family === 'IPv4' && !n.internal)?.address;
  return `http://${ip ?? 'localhost'}:${port}`;
}

let port = Number(process.env.PORT) || 3000;
server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE' || process.env.PORT) throw err;
  server.listen(++port);
});
server.on('listening', () => {
  const tv = `http://localhost:${port}/tv`;
  console.log(`\n  TV screen        ${tv}`);
  if (process.platform === 'darwin' && !process.env.NO_OPEN) spawn('open', [tv]).on('error', () => {});

  if (process.env.PUBLIC_URL) return setJoin('ready', process.env.PUBLIC_URL.replace(/\/+$/, ''));
  if (process.env.TUNNEL === 'off') return setJoin('ready', lanUrl(port), 'Same wifi only');
  console.log('  Opening the public link...');
  startTunnel(port, {
    onUrl: (url) => setJoin('ready', url),
    onDown: () => setJoin('starting', null),
    onFail: (why) => {
      console.error(`  Public link failed: ${why}`);
      setJoin('ready', lanUrl(port), 'No public link. Same wifi only');
    },
  });
});
server.listen(port);
