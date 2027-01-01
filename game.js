// Pure game rules: no networking, no timers. server.js drives this.
import { randomUUID, randomInt } from 'node:crypto';

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 10;
// Time limit in seconds for each step. Picking a question has none.
export const SECONDS = { answer: 120, match: 120 };
export const LIMITS = { name: 14, question: 140, answer: 80 };
// A locked phone drops its connection. Keep waiting this long before the game moves on without them.
export const GRACE_MS = 45_000;

const EMOJI = ['🦊', '🐸', '🐙', '🦄', '🐼', '🦁', '🐧', '🦉', '🐨', '🐝',
  '🦩', '🐢', '🐯', '🦖', '🐳', '🦔', '🐷', '🐵', '🐔', '🦈', '🦥', '🦝', '🐌', '🦆'];

const clean = (s, max) => [...String(s ?? '').replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim();
const letters = (s) => s.toLocaleLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const norm = (s) => letters(s).replaceAll(' ', '') || s;
// Answers count as the same whatever their case, punctuation, emoji or leading article.
const sameKey = (s) => norm(letters(s).replace(/^(a|an|the) (?=.)/, '') || s);

export class GameError extends Error {}
const fail = (msg) => { throw new GameError(msg); };

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class Game {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.players = new Map();
    this.hostId = null; // has the "next" buttons on their phone
    this.used = []; // questions already asked, kept across games
    this.toLobby();
  }

  toLobby() {
    this.phase = 'lobby';
    this.roundNumber = 0;
    this.chooserId = null; // whose turn it is to pick the question
    this.round = null; // { question, answers: Map<answerId, {id, playerId, text}>, order, guesses: Map<playerId, {answerId: playerId}> }
    this.results = null;
    this.accuracy = { right: 0, total: 0 };
    for (const p of this.players.values()) this.resetPlayer(p);
  }

  resetPlayer(p) {
    Object.assign(p, { score: 0, gained: 0, done: false, spotted: 0, guessedAbout: 0, knows: {} });
  }

  // ---- players ----

  join(rawName) {
    const name = clean(rawName, LIMITS.name) || fail('Type a name first.');
    const same = [...this.players.values()].find((p) => norm(p.name) === norm(name));
    if (same) {
      // Same person coming back from another browser or phone.
      if (same.connected) fail('That name is taken. Try another one.');
      same.token = randomUUID();
      return same;
    }
    if (this.players.size >= MAX_PLAYERS) fail(`The game is full (${MAX_PLAYERS} players).`);
    const used = new Set([...this.players.values()].map((p) => p.emoji));
    const p = {
      id: randomUUID().slice(0, 8), token: randomUUID(), name,
      emoji: EMOJI.find((e) => !used.has(e)), connected: false, lastSeen: this.now(),
    };
    this.resetPlayer(p);
    this.players.set(p.id, p);
    this.hostId ??= p.id;
    return p;
  }

  setAvatar(id, emoji) {
    const p = this.actor(id, 'lobby');
    if (!EMOJI.includes(emoji)) fail('Pick one from the list.');
    if ([...this.players.values()].some((q) => q !== p && q.emoji === emoji)) fail('Someone was faster. Pick another one.');
    p.emoji = emoji;
  }

  byToken(token) {
    return token ? [...this.players.values()].find((p) => p.token === token) : undefined;
  }

  setConnected(id, connected) {
    const p = this.players.get(id);
    if (p) { p.connected = connected; p.lastSeen = this.now(); }
  }

  isPresent(p) {
    return p.connected || this.now() - p.lastSeen < GRACE_MS;
  }

  remove(id) {
    if (this.phase === 'ask' && id === this.chooserId) this.chooserId = this.nextChooser();
    if (!this.players.delete(id)) return;
    this.drafts?.delete(id);
    if (this.hostId === id) this.hostId = this.players.keys().next().value ?? null;
    if (this.round && this.phase !== 'reveal' && this.phase !== 'stats') {
      for (const a of this.round.answers.values()) if (a.playerId === id) this.round.answers.delete(a.id);
      this.round.guesses.delete(id);
    }
  }

  setHost(id) {
    if (this.players.has(id)) this.hostId = id;
  }

  // ---- player actions ----

  submitQuestion(id, raw) {
    this.actor(id, 'ask');
    if (id !== this.chooserId) fail('It is not your turn to pick.');
    const question = clean(raw, LIMITS.question) || fail('Pick a question first.');
    this.used.push(question);
    this.roundNumber++;
    this.round = { question, answers: new Map(), order: [], guesses: new Map() };
    this.enter('answer');
  }

  submitAnswer(id, raw) {
    const p = this.actor(id, 'answer');
    const text = clean(raw, LIMITS.answer) || fail('Type an answer first.');
    const mine = this.answerOf(id);
    if (mine) mine.text = text;
    else {
      const a = { id: randomUUID().slice(0, 8), playerId: id, text };
      this.round.answers.set(a.id, a);
    }
    p.done = true;
    this.drafts.delete(id);
  }

  submitGuesses(id, raw) {
    const p = this.actor(id, 'match');
    const guesses = this.validMatches(id, raw);
    const others = [...this.round.answers.values()].filter((a) => a.playerId !== id);
    if (Object.keys(guesses).length < others.length) fail('Match every answer to a different person.');
    this.round.guesses.set(id, guesses);
    p.done = true;
    this.drafts.delete(id);
  }

  // Phones report unsent work as it changes, so it counts even if the phone is locked at the end.
  saveDraft(id, raw) {
    const p = this.players.get(id);
    if (!p || p.done) return;
    if (this.phase === 'answer') this.drafts.set(id, clean(raw, LIMITS.answer));
    if (this.phase === 'match') this.drafts.set(id, this.validMatches(id, raw));
  }

  // Keep only real answers matched to real writers, each used once.
  validMatches(id, raw) {
    const list = [...this.round.answers.values()].filter((a) => a.playerId !== id);
    const free = new Set(list.map((a) => a.playerId));
    const out = {};
    for (const a of list) {
      const who = raw && Object.hasOwn(raw, a.id) ? raw[a.id] : undefined;
      if (free.delete(who)) out[a.id] = who;
    }
    return out;
  }

  // Reopen an answer or a match that was already sent.
  edit(id) {
    if (this.phase !== 'answer' && this.phase !== 'match') return;
    const p = this.actor(id, this.phase);
    if (this.now() >= this.deadline) fail('Time is up.');
    p.done = false;
  }

  actor(id, phase) {
    if (this.phase !== phase) fail('Too late, the game has moved on.');
    return this.players.get(id) ?? fail('You are not in this game.');
  }

  answerOf(id) {
    return this.round && [...this.round.answers.values()].find((a) => a.playerId === id);
  }

  // ---- flow ----

  get deadline() {
    return SECONDS[this.phase] ? this.startedAt + SECONDS[this.phase] * 1000 : null;
  }

  // Time is up: count whatever people had, finished or not, and move on.
  expire() {
    if (!this.deadline || this.now() < this.deadline) return;
    for (const p of this.players.values()) {
      const draft = this.drafts.get(p.id);
      if (p.done || !draft) continue;
      if (this.phase === 'answer') this.submitAnswer(p.id, draft);
      else {
        const matches = this.validMatches(p.id, draft);
        if (Object.keys(matches).length) this.round.guesses.set(p.id, matches);
      }
    }
    this.advance();
  }

  get waiting() {
    if (!['answer', 'match'].includes(this.phase)) return [];
    return [...this.players.values()].filter((p) => !p.done && this.isPresent(p));
  }

  get ready() {
    return ['answer', 'match'].includes(this.phase)
      && this.waiting.length === 0 && [...this.players.values()].some((p) => p.done);
  }

  advance() {
    switch (this.phase) {
      case 'lobby':
        if (this.players.size < MIN_PLAYERS) fail(`You need at least ${MIN_PLAYERS} players.`);
        return this.toAsk();
      case 'answer':
        // With fewer than two answers there is nothing to match.
        if (this.round.answers.size < 2) return this.toAsk();
        this.round.order = shuffle(this.round.answers.keys());
        return this.enter('match');
      case 'match':
        this.score();
        this.phase = 'reveal';
        return;
      case 'reveal': this.phase = 'stats'; return;
      case 'stats': return this.toAsk();
      case 'final': return this.toLobby();
    }
  }

  enter(phase) {
    this.phase = phase;
    this.startedAt = this.now();
    this.drafts = new Map(); // playerId -> unsent text or matches, used when time runs out
    for (const p of this.players.values()) p.done = false;
  }

  // Turns go round in joining order, starting with the host. Anyone offline is skipped.
  nextChooser() {
    const ids = [...this.players.keys()];
    const start = this.chooserId ? ids.indexOf(this.chooserId) + 1 : Math.max(0, ids.indexOf(this.hostId));
    const order = ids.map((_, i) => ids[(start + i) % ids.length]);
    return order.find((id) => this.players.get(id).connected) ?? order[0];
  }

  skipChooser() {
    if (this.phase === 'ask') this.chooserId = this.nextChooser();
  }

  toAsk() {
    this.chooserId = this.nextChooser();
    this.results = null;
    this.round = null;
    this.enter('ask');
  }

  // The host decides when it is over: after a stats page, or instead of another question.
  end() {
    if (this.phase !== 'stats' && !(this.phase === 'ask' && this.roundNumber > 0)) return;
    this.results = null;
    this.round = null;
    this.phase = 'final';
  }

  score() {
    const { answers, guesses } = this.round;
    const list = this.round.order.map((id) => answers.get(id)).filter(Boolean);
    const textBy = new Map(list.map((a) => [a.playerId, sameKey(a.text)]));
    const tag = (id) => { const p = this.players.get(id); return { id, name: p?.name ?? '?', emoji: p?.emoji ?? '👤' }; };
    const gained = new Map([...this.players.keys()].map((id) => [id, 0]));
    const decoys = new Map();
    let right = 0, total = 0;

    const cards = list.map((a) => {
      const author = this.players.get(a.playerId);
      const card = { id: a.id, text: a.text, author: tag(a.playerId), right: [], wrong: [] };
      for (const [guesserId, map] of guesses) {
        const who = map[a.id];
        if (!who || !textBy.has(who)) continue; // own answer, or a removed player
        total++;
        author.guessedAbout++;
        // Two people with the same answer are interchangeable, so either name counts.
        if (textBy.get(who) === sameKey(a.text)) {
          right++;
          author.spotted++;
          gained.set(guesserId, gained.get(guesserId) + 1);
          const knows = this.players.get(guesserId).knows;
          knows[a.playerId] = (knows[a.playerId] ?? 0) + 1;
          card.right.push(tag(guesserId));
        } else {
          decoys.set(who, (decoys.get(who) ?? 0) + 1);
          card.wrong.push({ guesser: tag(guesserId), guessed: tag(who) });
        }
      }
      return card;
    });

    for (const p of this.players.values()) { p.gained = gained.get(p.id); p.score += p.gained; }
    this.accuracy.right += right;
    this.accuracy.total += total;

    const share = cards.filter((c) => c.right.length + c.wrong.length)
      .map((c) => [c.author, c.right.length / (c.right.length + c.wrong.length)]);
    const hi = Math.max(...share.map(([, s]) => s)), lo = Math.min(...share.map(([, s]) => s));
    const topGain = Math.max(0, ...gained.values());
    const topDecoy = Math.max(0, ...decoys.values());
    this.results = {
      cards, right, total,
      awards: [
        topGain > 0 && { key: 'sharp', who: [...gained].filter(([, n]) => n === topGain).map(([id]) => tag(id)), n: topGain },
        hi > 0 && share.length && { key: 'open', who: share.filter(([, s]) => s === hi).map(([a]) => a), n: Math.round(hi * 100) },
        lo < hi && { key: 'mystery', who: share.filter(([, s]) => s === lo).map(([a]) => a), n: Math.round(lo * 100) },
        topDecoy > 0 && { key: 'decoy', who: [...decoys].filter(([, n]) => n === topDecoy).map(([id]) => tag(id)), n: topDecoy },
      ].filter(Boolean),
    };
  }

  finalAwards() {
    const ps = [...this.players.values()];
    const tag = (p) => ({ id: p.id, name: p.name, emoji: p.emoji });
    const out = [];
    const rated = ps.filter((p) => p.guessedAbout > 0).map((p) => [p, p.spotted / p.guessedAbout]);
    if (rated.length) {
      const hi = Math.max(...rated.map(([, s]) => s)), lo = Math.min(...rated.map(([, s]) => s));
      if (hi > 0) out.push({ key: 'open', who: rated.filter(([, s]) => s === hi).map(([p]) => tag(p)), n: Math.round(hi * 100) });
      if (lo < hi) out.push({ key: 'mystery', who: rated.filter(([, s]) => s === lo).map(([p]) => tag(p)), n: Math.round(lo * 100) });
    }
    let duo = null;
    ps.forEach((a, i) => ps.slice(i + 1).forEach((b) => {
      const n = (a.knows[b.id] ?? 0) + (b.knows[a.id] ?? 0);
      if (n > (duo?.n ?? 0)) duo = { key: 'duo', who: [tag(a), tag(b)], n };
    }));
    if (duo) out.push(duo);
    return out;
  }

  // ---- what each screen may see. Authors stay hidden until the reveal. ----

  view(viewerId = null) {
    const waiting = new Set(this.waiting.map((p) => p.id));
    const me = this.players.get(viewerId);
    const v = {
      phase: this.phase,
      round: this.roundNumber, // questions asked so far
      hostId: this.hostId,
      chooserId: this.chooserId,
      used: this.used,
      minPlayers: MIN_PLAYERS,
      maxPlayers: MAX_PLAYERS,
      limits: LIMITS,
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, emoji: p.emoji, score: p.score, gained: p.gained,
        connected: p.connected, done: p.done, waiting: waiting.has(p.id),
      })),
    };
    if (this.phase === 'lobby') v.avatars = EMOJI;
    if (this.deadline) v.timeLeft = Math.max(0, this.deadline - this.now());
    if (this.round) v.question = this.round.question;
    if (this.phase === 'match') {
      const list = this.round.order.map((id) => this.round.answers.get(id)).filter(Boolean);
      v.answers = list.filter((a) => !me || a.playerId !== viewerId).map(({ id, text }) => ({ id, text, same: sameKey(text) }));
      v.writers = [...this.players.keys()].filter((id) => id !== viewerId && list.some((a) => a.playerId === id));
    }
    if (this.results) v.results = this.results;
    if (this.phase === 'final') { v.awards = this.finalAwards(); v.accuracy = this.accuracy; }
    if (me) v.me = {
      id: me.id, done: me.done,
      answer: this.answerOf(viewerId)?.text ?? null,
      guesses: this.round?.guesses.get(viewerId) ?? null,
      draft: (this.deadline && this.drafts.get(viewerId)) || null,
    };
    return v;
  }
}
