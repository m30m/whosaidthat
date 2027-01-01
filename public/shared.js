export const $ = (sel, root = document) => root.querySelector(sel);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const names = (list, max = 3) => {
  // Isolate each name so right-to-left names do not reorder the sentence.
  const n = list.map((p) => `\u2068${p.name}\u2069`);
  if (n.length > max) return `${n.slice(0, max - 1).join(', ')} and ${n.length - max + 1} more`;
  return n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)}` : n[0] ?? '';
};
export const ranked = (players) => {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  return sorted.map((p) => ({ ...p, rank: sorted.findIndex((q) => q.score === p.score) + 1 }));
};
export const nextLabel = (s) => ({
  lobby: 'Start game', answer: 'Move on without waiting', match: 'Move on without waiting',
  reveal: 'Show stats', stats: 'Next question', final: 'Play again',
})[s.phase];
export const AWARDS = {
  sharp: ['Sharpest guesser', (n) => `${n} right`],
  open: ['Open book', (n) => `spotted ${n}% of the time`],
  mystery: ['Hardest to read', (n) => `spotted ${n}% of the time`],
  decoy: ['Usual suspect', (n) => `wrongly named ${n === 1 ? 'once' : `${n} times`}`],
  duo: ['Know each other best', (n) => `${plural(n, 'right guess', 'right guesses')} about each other`],
};

// The server sends the time left with every update, so all screens agree, whenever they joined.
export function countdown(el) {
  let end = null;
  const show = () => {
    el.hidden = end === null;
    if (end === null) return;
    const left = end - Date.now(), n = String(Math.max(0, Math.ceil(left / 1000)));
    if (el.textContent !== n) el.textContent = n;
    el.classList.toggle('late', left < 6000);
  };
  setInterval(show, 200);
  return {
    set: (timeLeft) => { end = timeLeft == null ? null : Date.now() + timeLeft; show(); },
    get over() { return end !== null && Date.now() >= end; },
  };
}

// Same answer from several people: one card, one name slot per writer.
export const grouped = (answers) => {
  const groups = new Map();
  for (const a of answers) {
    const key = a.same ?? (a.text.toLocaleLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}\p{Extended_Pictographic}]+/gu, '') || a.text);
    groups.has(key) ? groups.get(key).push(a) : groups.set(key, [a]);
  }
  return [...groups.values()];
};
export const canEnd = (s) => s.phase === 'stats' || (s.phase === 'ask' && s.round > 0);

// Replace a region only when its content changed, so typing and animations are not interrupted.
export function paint(el, html) {
  if (el._html === html) return false;
  el._html = html;
  el.innerHTML = html;
  return true;
}

export function connect(path, { onOpen, onMessage, onStatus }) {
  let ws, timer, delay = 500;
  const open = () => {
    clearTimeout(timer);
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`);
    ws.onopen = () => { delay = 500; onStatus(true); onOpen?.(); };
    ws.onmessage = (e) => onMessage(JSON.parse(e.data));
    ws.onclose = () => { onStatus(false); timer = setTimeout(open, delay); delay = Math.min(delay * 1.6, 5000); };
  };
  open();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && ws.readyState > 1) open();
  });
  return { send: (msg) => { if (ws.readyState !== 1) return false; ws.send(JSON.stringify(msg)); return true; } };
}

// Reload by itself after the files in public/ change, but only while safe() says nothing would be lost.
export function autoReload(files, safe) {
  const read = async () => {
    const parts = await Promise.all(files.map(async (f) => {
      const r = await fetch(f, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      return r.text();
    }));
    return parts.join('\n');
  };
  let loaded = null, last = null;
  const check = async () => {
    try {
      if (loaded !== null && !safe()) return;
      const now = await read();
      loaded ??= now;
      // Seen twice in a row: all files have finished copying.
      if (now !== loaded && now === last && safe()) location.reload();
      last = now;
    } catch { /* offline: try again later */ }
  };
  check();
  setInterval(check, 10_000);
}

// Keep the screen on where the browser allows it.
export function stayAwake() {
  const ask = () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); };
  document.addEventListener('visibilitychange', ask);
  document.addEventListener('click', ask, { once: true });
  ask();
}
