import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, GRACE_MS, SECONDS } from '../game.js';

function setup(names = ['Ann', 'Bob', 'Cat']) {
  const clock = { t: 0 };
  const g = new Game({ now: () => clock.t });
  const ps = names.map((n) => { const p = g.join(n); g.setConnected(p.id, true); return p; });
  return { g, ps, clock };
}
function toAnswer(s) {
  s.g.advance();
  s.g.submitQuestion(s.ps[0].id, 'Q?');
}
// Guess everything correctly except for the listed swaps.
const truth = (g, id) => Object.fromEntries([...g.round.answers.values()].filter((a) => a.playerId !== id).map((a) => [a.id, a.playerId]));
const flipped = (t) => { const [[a, x], [b, y]] = Object.entries(t); return { [a]: y, [b]: x }; };

test('full game: one point per correct match, players take turns asking', () => {
  const s = setup(); const { g, ps: [a, b, c] } = s;
  toAnswer(s);
  for (let r = 1; r <= 3; r++) {
    if (r > 1) g.submitQuestion(s.ps[r - 1].id, `Q${r}?`);
    assert.equal(g.view().round, r);
    s.ps.forEach((p) => g.submitAnswer(p.id, `from ${p.name}`));
    assert.ok(g.ready);
    g.advance();
    assert.equal(g.phase, 'match');
    g.submitGuesses(a.id, truth(g, a.id));
    g.submitGuesses(b.id, truth(g, b.id));
    g.submitGuesses(c.id, flipped(truth(g, c.id)));
    g.advance();
    assert.equal(g.results.right, 4);
    assert.equal(g.results.total, 6);
    g.advance(); g.advance();
    assert.equal(g.phase, 'ask');
  }
  g.end();
  assert.equal(g.phase, 'final');
  assert.deepEqual([a.score, b.score, c.score], [6, 6, 0]);
  assert.deepEqual(g.finalAwards().find((x) => x.key === 'duo').who.map((w) => w.name), ['Ann', 'Bob']);
  g.advance();
  assert.equal(g.phase, 'lobby');
  assert.equal(a.score, 0);
});

test('identical answers are interchangeable', () => {
  const s = setup(); const { g, ps: [a, b, c] } = s;
  toAnswer(s);
  g.submitAnswer(a.id, 'Tea'); g.submitAnswer(b.id, 'Pizza!'); g.submitAnswer(c.id, ' pizza');
  g.advance();
  g.submitGuesses(a.id, flipped(truth(g, a.id)));
  g.advance();
  assert.equal(a.score, 2);
});

test('authors are not leaked before the reveal', () => {
  const s = setup(); const { g, ps } = s;
  toAnswer(s);
  ps.forEach((p) => g.submitAnswer(p.id, `x${p.name}`));
  g.advance();
  for (const v of [g.view(), g.view(ps[0].id)]) for (const a of v.answers) assert.deepEqual(Object.keys(a), ['id', 'text', 'same']);
  assert.equal(g.view(ps[0].id).answers.length, 2);
  assert.ok(!JSON.stringify(g.view(ps[0].id)).includes(ps[0].token));
});

test('invalid guesses are rejected', () => {
  const s = setup(); const { g, ps: [a, b] } = s;
  toAnswer(s);
  s.ps.forEach((p) => g.submitAnswer(p.id, p.name));
  g.advance();
  const ids = g.view(a.id).answers.map((x) => x.id);
  for (const bad of [null, {}, 'x', { [ids[0]]: b.id, [ids[1]]: b.id }, { [ids[0]]: a.id, [ids[1]]: b.id }])
    assert.throws(() => g.submitGuesses(a.id, bad));
  assert.equal(a.done, false);
});

test('waits for a locked phone, then moves on, and lets the player return', () => {
  const s = setup(); const { g, clock, ps: [a, b, c] } = s;
  toAnswer(s);
  g.submitAnswer(a.id, '1'); g.submitAnswer(b.id, '2');
  g.setConnected(c.id, false);
  assert.equal(g.ready, false);
  clock.t += GRACE_MS + 1;
  assert.equal(g.ready, true);
  assert.equal(g.join('cat').id, c.id);
  g.setConnected(c.id, true);
  assert.equal(g.ready, false);
  assert.throws(() => g.join('ANN'));
});

test('removing a player mid-match keeps the round scoreable', () => {
  const s = setup(['Ann', 'Bob', 'Cat', 'Dan']); const { g, ps: [a, b, c, d] } = s;
  toAnswer(s);
  s.ps.forEach((p) => g.submitAnswer(p.id, p.name));
  g.advance();
  g.submitGuesses(a.id, truth(g, a.id));
  g.remove(d.id);
  g.submitGuesses(b.id, truth(g, b.id));
  g.submitGuesses(c.id, truth(g, c.id));
  g.advance();
  assert.deepEqual([a.score, b.score, c.score], [2, 2, 2]);
});

test('turns rotate, skip offline players, and used questions are listed', () => {
  const s = setup(['Ann', 'Bob', 'Cat', 'Dan']); const { g, ps: [a, b, c, d] } = s;
  g.setHost(b.id);
  g.advance();
  g.end();
  assert.equal(g.phase, 'ask'); // nothing played yet
  assert.equal(g.chooserId, b.id); // the host starts
  assert.throws(() => g.submitQuestion(a.id, 'Mine?'));
  g.setConnected(c.id, false);
  g.skipChooser();
  assert.equal(g.chooserId, d.id);
  g.remove(d.id);
  assert.equal(g.chooserId, a.id);
  g.submitQuestion(a.id, 'Mine?');
  assert.equal(g.phase, 'answer');
  assert.deepEqual(g.view(b.id).used, ['Mine?']);
  g.advance();
  assert.equal(g.chooserId, b.id);
  assert.equal(g.hostId, b.id);
  g.remove(b.id);
  assert.equal(g.hostId, a.id);
});

test('needs three players and two answers', () => {
  assert.throws(() => setup(['Ann', 'Bob']).g.advance());
  const s = setup();
  toAnswer(s);
  s.g.submitAnswer(s.ps[0].id, 'hi');
  s.g.advance();
  assert.equal(s.g.phase, 'ask');
});

test('case, punctuation, emoji and a leading article do not make answers different', () => {
  for (const [x, y, same] of [['Pizza 😂', 'a pizza', true], ['The  Beach!', 'beach', true], ['😂', '😭', false], ['a', 'A', true], ['the', 'a', false], ['tea', 'pizza', false]]) {
    const s = setup(); const { g, ps: [a, b, c] } = s;
    toAnswer(s);
    g.submitAnswer(a.id, 'mine'); g.submitAnswer(b.id, x); g.submitAnswer(c.id, y);
    g.advance();
    g.submitGuesses(a.id, flipped(truth(g, a.id)));
    g.advance();
    assert.equal(a.score, same ? 2 : 0, `${x} / ${y}`);
  }
});

test('at zero, unfinished text and partial matches count, and editing is closed', () => {
  const s = setup(); const { g, clock, ps: [a, b, c] } = s;
  toAnswer(s);
  g.submitAnswer(a.id, 'one'); g.saveDraft(b.id, 'two'); g.submitAnswer(c.id, 'three');
  clock.t += 50_000;
  assert.equal(g.view(b.id).timeLeft, SECONDS.answer * 1000 - 50_000); // same for everyone, whenever they join
  assert.equal(g.view(b.id).me.draft, 'two');
  assert.ok(!JSON.stringify([g.view(), g.view(a.id)]).includes('two'));
  g.expire();
  assert.equal(g.phase, 'answer'); // too early
  clock.t += SECONDS.answer * 1000 - 50_000;
  assert.throws(() => g.edit(a.id));
  g.expire();
  assert.equal(g.phase, 'match');
  assert.equal(g.view().timeLeft, SECONDS.match * 1000);

  const t = truth(g, a.id), [first] = Object.keys(t);
  assert.throws(() => g.submitGuesses(a.id, { [first]: t[first] })); // before zero it must be complete
  g.saveDraft(a.id, { [first]: t[first], junk: b.id });
  clock.t += SECONDS.match * 1000;
  g.expire();
  assert.equal(g.phase, 'reveal');
  assert.equal(a.score, 1);
  assert.equal(g.results.total, 1); // open slots are not wrong guesses
  assert.equal(g.view().timeLeft, undefined);
});

test('an old draft never replaces an answer that was sent and reopened', () => {
  const s = setup(); const { g, clock, ps: [a, b, c] } = s;
  toAnswer(s);
  g.saveDraft(a.id, 'piz');
  for (const p of [a, b, c]) g.submitAnswer(p.id, `pizza ${p.name}`);
  g.edit(a.id);
  clock.t += SECONDS.answer * 1000;
  g.expire();
  assert.equal(g.answerOf(a.id).text, 'pizza Ann');
});

test('avatars can be changed in the lobby only, and stay unique', () => {
  const s = setup(); const { g, ps: [a, b] } = s;
  g.setAvatar(a.id, '🦖');
  assert.equal(a.emoji, '🦖');
  assert.throws(() => g.setAvatar(b.id, '🦖'));
  assert.throws(() => g.setAvatar(b.id, '<b>'));
  g.advance();
  assert.throws(() => g.setAvatar(a.id, '🐳'));
});
