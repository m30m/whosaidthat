import { $, esc, plural, ranked, nextLabel, canEnd, grouped, countdown, autoReload, paint, connect, stayAwake } from './shared.js';

const QUESTIONS = [
  "What would get you kicked out of a wedding?",
  "What is the most embarrassing thing in your search history?",
  "What would your villain origin story be?",
  "What is the pettiest thing you have ever done?",
  "You have 10 seconds to distract the police. What do you do?",
  "What would your stripper name be?",
  "What is the worst thing to say on a first date?",
  "What would you do if you woke up as the host of this party?",
  "What is the dumbest way you have ever hurt yourself?",
  "What would the reality show about your life be called?",
  "What is the worst possible thing to shout in a quiet library?",
  "Which crime could you definitely get away with?",
  "What is the most ridiculous lie you ever got away with?",
  "What would you be the world champion of?",
  "What do you do when nobody is watching?",
  "What is the worst advice you could give a child?",
  "What is your toxic trait?",
  "What would be your last words?",
  "What is the strangest thing you have eaten and liked?",
  "Which text would you hate to send to your boss by accident?",
  "What would you smuggle onto a desert island?",
  "What would your one-star review as a roommate say?",
  "What would you name your cult, and what is rule number one?",
  "What is the worst thing to hear from your surgeon?",
  'What would you be arrested for?', 'What is the worst gift you ever got?', 'What would your ghost haunt people about?',
  'What is your most useless talent?', 'What would you buy first after winning the lottery?', 'What food could you never give up?',
  'What is a hill you will die on?', 'What was your first celebrity crush?', 'What is the title of your autobiography?',
  'What do you always lie about?', 'What would your warning label say?', 'What is the oddest thing in your fridge?',
  'Which song do you secretly love?', 'What did you want to be at age 8?', 'What is your go-to excuse for leaving early?',
  'What would you ban if you ran the country?', 'What is the last thing you googled?', 'What is your most irrational fear?',
  'Which smell takes you back to childhood?', 'What would you do with one invisible hour?', 'What is your worst cooking disaster?',
  'What do you spend too much money on?', 'What makes you instantly dislike someone?', 'What is your perfect Sunday?',
];
const store = { get: () => { try { return localStorage.getItem('token'); } catch { return null; } }, set: (v) => { try { v ? localStorage.setItem('token', v) : localStorage.removeItem('token'); } catch { /* private mode */ } } };

let state = null, key = '', drafts = {}, picks = {}, picking = null, chosen = null, away = false;

const net = connect('/ws', {
  onOpen: () => { if (away) return; const token = store.get(); token ? net.send({ type: 'resume', token }) : joinScreen(); },
  onStatus: (ok) => { $('#offline').hidden = ok; },
  onMessage: (m) => {
    if (m.type === 'joined') store.set(m.token);
    if (m.type === 'unknown') { store.set(null); state = null; key = ''; joinScreen(); }
    if (m.type === 'replaced') { away = true; state = null; closePicker(); paint($('#top'), ''); paint($('#lead'), ''); paint($('#main'), '<h1>You are playing in another tab</h1><p class="lead">Reload this page to continue here.</p>'); }
    if (m.type === 'error') toast(m.message);
    if (m.type === 'state') {
      state = m.state;
      timer.set(state.me.done ? null : state.timeLeft); // only here: timeLeft is outdated on later redraws
      render();
    }
  },
});
stayAwake();
const timer = countdown($('#timer'));
autoReload(['/', '/play.js', '/shared.js', '/style.css'], () => {
  if (away) return false; // reloading would take over from the other tab
  if (!state?.me) return !$('#t')?.value;
  if (state.phase === 'ask') return state.chooserId !== state.me.id;
  return state.me.done || !['answer', 'match'].includes(state.phase);
});

let toastTimer;
function toast(text) {
  $('#toast').textContent = text;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3500);
}
const send = (msg) => net.send(msg) || toast('No connection yet. Try again in a moment.');
const closePicker = () => { picking = null; if ($('#picker').open) $('#picker').close(); };

function joinScreen() {
  document.body.dataset.phase = 'lobby';
  closePicker();
  paint($('#top'), ''); paint($('#lead'), '');
  paint($('#main'), `<div class="welcome"><h1>Who said that?</h1><p class="lead">Answer the question, then guess who wrote what.</p><form data-send="join"><label for="t">Your name</label>
    <input id="t" name="t" maxlength="14" autocomplete="given-name" enterkeyhint="go" dir="auto" required><button class="main">Join the game</button></form></div>`);
}

const field = (label, max, hint, off = false) => `<label for="t">${label}</label>
  <textarea id="t" name="t" rows="3" maxlength="${max}" enterkeyhint="send" dir="auto" required ${off ? 'disabled' : ''}></textarea><p class="hint"><span>${hint}</span><span id="count"></span></p>`;
const watch = (title, text) => `<div class="center"><p class="bigface">${mine().emoji}</p><h1>${title}</h1><p class="lead">${text}</p></div>`;
const unused = (s) => {
  const used = new Set(s.used);
  const left = QUESTIONS.filter((q) => !used.has(q));
  return left.length ? left : QUESTIONS;
};
const isHost = (s) => s.hostId === s.me.id;
const mine = () => state.players.find((p) => p.id === state.me.id);
const waitText = () => {
  const n = state.players.filter((p) => p.waiting).length;
  return n ? `Waiting for ${plural(n, 'more player')}.` : 'Everyone is done!';
};

const screens = {
  lobby: (s) => (isHost(s) ? watch('You’re the host!', 'Everyone takes turns picking a question. Start when all players have joined.')
    : watch('You’re in!', 'The game starts when everyone has joined.'))
    + `<h2 id="avatarlabel">Pick your avatar</h2><div class="avatars" role="group" aria-labelledby="avatarlabel">${s.avatars.map((e) => `<button data-avatar="${e}" aria-pressed="${e === mine().emoji}" ${s.players.some((p) => p.emoji === e && p.id !== s.me.id) ? 'disabled' : ''}>${e}</button>`).join('')}</div>`,
  ask: (s) => {
    if (s.chooserId !== s.me.id) return watch('Get ready', `<bdi>${esc(person(s.chooserId)?.name)}</bdi> is picking the next question.`);
    return `<h1>Your turn to pick a question</h1><ul class="questions">${unused(s).map((q) => `<li><button data-question="${esc(q)}" aria-pressed="${q === chosen}">${esc(q)}</button></li>`).join('')}</ul>
      <div class="stick"><button class="main" id="ask" ${chosen ? '' : 'disabled'}>${chosen ? 'Ask this question' : 'Tap a question'}</button></div>`;
  },
  answer: (s) => s.me.done ? `${watch('Answer sent', waitText())}<button id="edit">Change my answer</button>`
    : `<h1 class="q" dir="auto">${esc(s.question)}</h1><form data-send="answer">${field('Your answer', s.limits.answer, 'Your name stays hidden for now.', locked)}<button class="main" ${locked ? 'disabled' : ''}>${locked ? 'Time is up' : 'Send answer'}</button></form>`,
  match: (s) => {
    if (s.me.done) return `${watch('Matches sent', waitText())}<button id="edit">Change my matches</button>`;
    const left = s.answers.filter((a) => !picks[a.id]).length;
    return `<h1 class="q" dir="auto">${esc(s.question)}</h1><p class="lead">${locked ? 'Time is up. The matches you made still count.' : 'Tap each answer and pick who wrote it.'}</p>
      <ul class="match">${grouped(s.answers).map((g) => {
        const slot = (a) => { const p = person(picks[a.id]); return `<span class="pick">${p ? `<span class="face">${p.emoji}</span><b dir="auto">${esc(p.name)}</b>` : 'Who wrote this?'}</span>`; };
        const text = `<span class="bubble" dir="auto">${esc(g[0].text)}</span>`;
        return g.length === 1 ? `<li><button data-answer="${g[0].id}" ${locked ? 'disabled' : ''}>${text}${slot(g[0])}</button></li>`
          : `<li class="same">${text}<p>${g.length} people wrote this. Pick them in any order.</p>${g.map((a) => `<button data-answer="${a.id}" ${locked ? 'disabled' : ''}>${slot(a)}</button>`).join('')}</li>`;
      }).join('')}</ul>
      <button class="main" id="sendmatch" ${left || locked ? 'disabled' : ''}>${locked ? 'Time is up' : left ? `${left} left to match` : 'Send matches'}</button>`;
  },
  reveal: () => watch('Look at the TV', 'The writers are being revealed.'),
  stats: (s) => {
    const g = s.me.guesses, me = ranked(s.players).find((p) => p.id === s.me.id);
    const rows = g ? s.results.cards.filter((c) => c.author.id !== me.id).map((c) => {
      const ok = c.right.some((r) => r.id === me.id), said = g[c.id] && person(g[c.id]);
      return `<li class="${ok ? 'ok' : 'no'}"><span class="mark">${ok ? '✓' : '✗'}</span><div><p dir="auto">${esc(c.text)}</p><b dir="auto">${c.author.emoji} ${esc(c.author.name)}</b>${!g[c.id] ? '<p>Not matched</p>' : !said || said.id === c.author.id ? '' : ok ? `<p>You picked <bdi>${esc(said.name)}</bdi>, who wrote the same.</p>` : ` <s dir="auto">${esc(said.name)}</s>`}</div></li>`;
    }).join('') : '';
    return `<h1>${g ? `${me.gained} of ${s.results.cards.filter((c) => c.author.id !== me.id).length} right` : 'No matches sent'}</h1>
      <p class="lead">${plural(me.score, 'point')}, place ${me.rank} of ${s.players.length}</p><ul class="review">${rows}</ul>`;
  },
  final: (s) => { const me = ranked(s.players).find((p) => p.id === s.me.id); return watch(me.rank === 1 && me.score ? 'You won!' : `Place ${me.rank} of ${s.players.length}`, `${plural(me.score, 'point')} in total.`); },
};
const person = (id) => state.players.find((p) => p.id === id);

function render() {
  const s = state;
  if (!s?.me) return;
  document.body.dataset.phase = s.phase;
  locked = timer.over;
  const now = `${s.phase}:${s.round}`;
  if (now !== key) { key = now; drafts = {}; picks = {}; chosen = null; closePicker(); scrollTo(0, 0);
    // Restore unsent work after a reload.
    if (s.phase === 'answer' && s.me.draft) drafts.text = s.me.draft;
    if (s.phase === 'match' && s.me.draft) picks = { ...s.me.draft };
  }
  if (s.phase === 'match') {
    if (s.me.guesses && !Object.keys(picks).length) picks = { ...s.me.guesses };
    // Forget picks for anyone removed from the game.
    for (const [a, w] of Object.entries(picks)) if (!s.answers.some((x) => x.id === a) || !s.writers.includes(w)) delete picks[a];
    if (picking && !s.answers.some((x) => x.id === picking)) closePicker();
    if (picking && locked) closePicker();
    if (picking) paintPicker();
  }
  const p = mine();
  paint($('#top'), `<span class="face">${p.emoji}</span><b dir="auto">${esc(p.name)}</b><span class="pts">${plural(p.score, 'point')}</span>`);
  if (paint($('#main'), screens[s.phase](s))) {
    const t = $('#t');
    if (t) { t.value = drafts.text ?? (s.phase === 'answer' ? s.me.answer ?? '' : ''); count(); }
  }
  const ready = s.phase !== 'lobby' || s.players.length >= s.minPlayers;
  paint($('#lead'), !isHost(s) ? '' : `${nextLabel(s) ? `<button id="next" class="${['lobby', 'reveal', 'stats', 'final'].includes(s.phase) ? 'main' : ''}" ${ready ? '' : 'disabled'}>${ready ? nextLabel(s) : `Waiting for ${plural(s.minPlayers - s.players.length, 'more player')}`}</button>` : ''}
    ${canEnd(s) ? '<button id="end">End game</button>' : ''}`);
}

// Unsent work goes to the server as it changes. At zero the server counts it, finished or not.
let draftTimer = null;
const sendDraft = () => {
  clearTimeout(draftTimer);
  draftTimer = null;
  if (!state?.me || state.me.done) return;
  if (state.phase === 'answer') net.send({ type: 'draft', value: drafts.text ?? '' });
  if (state.phase === 'match') net.send({ type: 'draft', value: picks });
};
let locked = false;
setInterval(() => {
  const over = timer.over;
  if (over === locked) return;
  if (over && draftTimer) sendDraft();
  locked = over;
  if (state?.me) render();
}, 100);

function count() { const t = $('#t'), c = $('#count'); if (t && c) c.textContent = `${t.maxLength - t.value.length}`; }

function paintPicker() {
  const a = state.answers.find((x) => x.id === picking);
  paint($('#picker'), `<p class="bubble" id="picktitle" dir="auto">${esc(a.text)}</p><div class="people">${state.writers.map((id) => {
    const p = person(id), used = Object.keys(picks).find((k) => picks[k] === id);
    const other = used && used !== picking && state.answers.find((x) => x.id === used);
    return `<button data-who="${id}" class="${used === picking ? 'on' : other ? 'used' : ''}"><span class="face">${p.emoji}</span><span><b dir="auto">${esc(p.name)}</b>${other ? `<small dir="auto">now on “${esc(other.text)}”</small>` : ''}</span></button>`;
  }).join('')}</div><button id="cancel">Close</button>`);
}

document.addEventListener('input', (e) => { if (e.target.id === 't') { drafts.text = e.target.value; count(); if (state?.phase === 'answer') draftTimer ??= setTimeout(sendDraft, 250); } });
document.addEventListener('keydown', (e) => {
  if (e.target.matches?.('textarea') && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit($('.main', e.target.form)); }
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const type = e.target.dataset.send, text = $('#t').value.trim();
  if (text) send(type === 'join' ? { type, name: text } : { type, text });
});
document.addEventListener('click', (e) => {
  if (e.target.id === 'picker') return closePicker(); // tap outside the sheet
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.avatar) send({ type: 'avatar', emoji: b.dataset.avatar });
  else if (b.dataset.question) { chosen = b.dataset.question; render(); }
  else if (b.id === 'ask') send({ type: 'question', text: chosen });
  else if (b.id === 'edit') send({ type: 'edit' });
  else if (b.id === 'end') send({ type: 'end' });
  else if (b.id === 'next') send({ type: 'next', from: `${state.phase}:${state.round}` });
  else if (b.id === 'sendmatch') send({ type: 'guesses', guesses: picks });
  else if (b.id === 'cancel') closePicker();
  else if (b.dataset.answer) { picking = b.dataset.answer; paintPicker(); $('#picker').showModal(); }
  else if (b.dataset.who) {
    // Each person wrote one answer: picking them again moves them here.
    for (const k of Object.keys(picks)) if (picks[k] === b.dataset.who) delete picks[k];
    picks[picking] = b.dataset.who;
    closePicker();
    render();
    sendDraft();
  }
});
// This event arrives late: by then the next answer's sheet may already be open.
$('#picker').addEventListener('close', () => { if (!$('#picker').open) picking = null; });
