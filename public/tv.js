import { $, esc, plural, names, ranked, nextLabel, canEnd, grouped, countdown, autoReload, AWARDS, paint, connect, stayAwake } from './shared.js';

let state = null, join = null;
const timer = countdown($('#timer'));

const net = connect('/ws/tv', {
  onStatus: (ok) => { $('#offline').hidden = ok; },
  onMessage: (msg) => { if (msg.type === 'state') { ({ state, join } = msg); render(); } },
});
stayAwake();
autoReload(['/tv', '/tv.js', '/shared.js', '/style.css'], () => !$('#player').open && ['lobby', 'ask', 'stats', 'final'].includes(state?.phase));

const host = (s) => s.players.find((p) => p.id === s.hostId);
const bubble = (text, cls = '') => `<p class="bubble ${cls}" dir="auto">${esc(text)}</p>`;
const cols = (n) => (n <= 4 ? 2 : n <= 6 ? 3 : n <= 8 ? 4 : 5);
const awards = (list) => `<ul class="awards">${list.map((a) => `<li><span class="faces">${a.who.slice(0, 4).map((w) => w.emoji).join('')}</span><div><h3>${AWARDS[a.key][0]}</h3><p><b>${esc(names(a.who))}</b> ${AWARDS[a.key][1](a.n)}</p></div></li>`).join('')}</ul>`;
const percent = (r) => (r.total ? Math.round((r.right / r.total) * 100) : 0);

const screens = {
  lobby: () => `<div class="lobby">
    <div><h1>Who said that?</h1>
      <p class="lead">Everyone answers the same question. Then you guess who wrote what.</p></div>
    <div class="join">${join.qr
      ? `<div class="qr">${join.qr}</div><div><p>Scan to join, or open</p><p class="url">${esc(join.url.replace('https://', ''))}</p>${join.note ? `<p class="note">${esc(join.note)}</p>` : ''}</div>`
      : `<div class="qr wait"></div><p>Getting your join link ready. This takes a few seconds.</p>`}</div>
  </div>`,
  ask: (s) => { const h = s.players.find((p) => p.id === s.chooserId); return `<div class="ask"><p class="bigface">${h?.emoji ?? ''}</p><h1><bdi>${esc(h?.name)}</bdi> is picking ${s.round ? 'the next question' : 'the first question'}</h1></div>`; },
  answer: (s) => `<div class="ask"><h1 class="q ${s.question.length > 70 ? 'long' : ''}" dir="auto">${esc(s.question)}</h1>
    <p class="lead">Answer on your phone. Nobody sees who wrote it yet.</p></div>`,
  match: (s) => { const g = grouped(s.answers); return `<div class="cards" style="--cols:${cols(g.length)}">${g.map((a) => `<div class="card">${bubble(a[0].text)}${a.length > 1 ? `<p class="times">${a.length} people said this</p>` : ''}</div>`).join('')}</div>`; },
  reveal: (s) => `<div class="cards reveal" style="--cols:${cols(s.results.cards.length)}">${s.results.cards.map((c, i) => `<div class="card" style="--i:${i}">${bubble(c.text)}
      <div class="author"><span class="face">${c.author.emoji}</span><div><b dir="auto">${esc(c.author.name)}</b>
      <p>${c.right.length ? `Spotted by ${c.right.map((r) => r.emoji).join('')}` : 'Fooled everyone'}</p></div></div></div>`).join('')}</div>`,
  stats: (s) => {
    const list = ranked(s.players), max = Math.max(1, ...list.map((p) => p.score));
    return `<div class="stats"><section><h2>Scores</h2>
      <ol class="board">${list.map((p) => `<li>
        <span class="rank">${p.rank}</span><span class="face">${p.emoji}</span><span class="who" dir="auto">${esc(p.name)}</span>
        <span class="bar" title="${esc(p.name)}: ${plural(p.score, 'point')}, ${p.gained} from this question"><i style="width:${((p.score - p.gained) / max) * 100}%"></i><i class="new" style="width:${(p.gained / max) * 100}%"></i></span>
        <span class="pts">${p.score}</span><span class="gain">${p.gained ? `+${p.gained}` : ''}</span></li>`).join('')}</ol>
      <p class="legend"><i></i>Earlier questions <i class="new"></i>This question</p></section>
      <section><p class="hero"><b>${percent(s.results)}%</b> of all guesses were right</p>${awards(s.results.awards)}</section></div>`;
  },
  final: (s) => {
    const list = ranked(s.players), first = list.filter((p) => p.rank === 1);
    const top = first.length && first[0].score > 0;
    return `<div class="final"><section><p class="crown">${top ? first.slice(0, 4).map((p) => p.emoji).join('') : '🤷'}</p>
      <h1>${top ? `${esc(names(first))} ${first.length > 1 ? 'win' : 'wins'}!` : 'Nobody scored'}</h1>
      <ol class="places">${list.map((p) => `<li><span>${p.rank}</span> ${p.emoji} <b dir="auto">${esc(p.name)}</b> <em>${p.score}</em></li>`).join('')}</ol></section>
      <section><p class="hero"><b>${percent(s.accuracy)}%</b> of all guesses were right</p>${awards(s.awards)}</section></div>`;
  },
};

function status(s) {
  const wait = s.players.filter((p) => p.waiting);
  if (s.phase === 'lobby') {
    return s.players.length ? `${s.players.length} of ${s.maxPlayers} players in. ${names([host(s)])} is the host.` : '';
  }
  const doing = { answer: 'to answer', match: 'to match' }[s.phase];
  return wait.length ? `Waiting for ${names(wait, 4)} ${doing}` : 'Everyone is done!';
}

function render() {
  const s = state;
  timer.set(s.timeLeft);
  document.body.dataset.phase = s.phase;
  const inRound = ['answer', 'match', 'reveal', 'stats'].includes(s.phase);
  paint($('#head'), s.phase === 'lobby' ? '' : `
    <p class="step">${inRound ? `Question ${s.round}` : s.phase === 'ask' ? `Question ${s.round + 1}` : 'Final results'}</p>
    ${['match', 'reveal', 'stats'].includes(s.phase) ? `<h1 class="${s.question.length > 70 ? 'long' : ''}" dir="auto">${s.phase === 'match' ? '<small>Who said what?</small>' : ''}${esc(s.question)}</h1>` : '<span></span>'}
    ${join.qr ? `<div class="mini">${join.qr}</div>` : ''}`);
  paint($('#main'), screens[s.phase](s));

  $('#people').hidden = !['lobby', 'answer', 'match'].includes(s.phase);
  paint($('#status'), esc(status(s)));
  roster(s);

  const ready = s.phase !== 'lobby' || s.players.length >= s.minPlayers;
  paint($('#controls'), `
    <button id="full">Full screen</button>
    ${s.phase === 'ask' ? '<button id="skip">Skip to next player</button>' : ''}
    ${canEnd(s) ? '<button id="end">End game</button>' : ''}
    ${nextLabel(s) ? `<button id="next" class="main" ${ready ? '' : 'disabled'}>${nextLabel(s)}</button>` : ''}`);
  fit();
}

// Shrink the middle of the screen until it fits, for big groups and long answers.
function fit() {
  const main = $('#main'), box = main.firstElementChild;
  if (!box) return;
  let zoom = 1;
  box.style.zoom = zoom;
  while (zoom > 0.4 && box.getBoundingClientRect().height > main.clientHeight) box.style.zoom = zoom -= 0.05;
}
addEventListener('resize', fit);
document.fonts.ready.then(fit);
document.fonts.addEventListener('loadingdone', fit);

// Keep each player's chip in place so only real changes animate.
function roster(s) {
  const ul = $('#roster');
  ul.classList.toggle('small', s.phase === 'match');
  const keep = new Set(s.players.map((p) => p.id));
  for (const li of [...ul.children]) if (!keep.has(li.dataset.id)) li.remove();
  for (const p of s.players) {
    let li = ul.querySelector(`[data-id="${p.id}"]`);
    if (!li) {
      li = document.createElement('li');
      li.dataset.id = p.id;
      li.title = 'Click to make host or remove';
      li.innerHTML = `<span class="face"></span><b dir="auto">${esc(p.name)}</b><span class="mark"></span>`;
      ul.append(li);
    }
    paint($('.face', li), p.emoji);
    const mode = s.phase === 'lobby' ? (p.connected ? '' : 'away') : p.done ? 'done' : p.waiting ? 'busy' : 'away';
    li.className = mode;
    paint($('.mark', li), { done: '✓', busy: '<i></i><i></i><i></i>', away: 'away', '': '' }[mode]);
  }
}

const skip = () => net.send({ type: 'skip' });
const next = () => net.send({ type: 'next', from: `${state.phase}:${state.round}` });
document.addEventListener('click', (e) => {
  const b = e.target.closest('button'), li = e.target.closest('#roster li');
  if (b?.id === 'next') next();
  else if (b?.id === 'full') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  else if (b?.id === 'skip') skip();
  else if (b?.id === 'end') net.send({ type: 'end' });
  else if (b?.dataset.act) { if (b.dataset.act !== 'close') net.send({ type: b.dataset.act, id: b.dataset.id }); $('#player').close(); }
  else if (li) {
    const p = state.players.find((x) => x.id === li.dataset.id);
    if (!p) return;
    paint($('#player'), `<h2>${p.emoji} <bdi>${esc(p.name)}</bdi></h2>${p.id === state.hostId ? '<p>Is the host</p>' : `<button data-act="host" data-id="${p.id}">Make host</button>`}
      <button data-act="remove" data-id="${p.id}">Remove from game</button><button data-act="close">Cancel</button>`);
    $('#player').showModal();
  }
});
