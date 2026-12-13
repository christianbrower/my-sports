import { LEAGUES, MY_TEAMS, DG_FAVORITE } from './config.js';
import * as api from './api.js';
import { pickHeadlines, withoutGambling, isGambling } from './news.js';

const $ = s => document.querySelector(s);
const view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const REFRESH_MS = 20000;
const state = { scoresLeague: 'nba', standingsLeague: 'nba', date: {}, week: {}, all: false, lastTab: 'teams' };
let token = 0, timer = null;

/* ---------- small helpers ---------- */

const sameDay = (a, b) => a.toDateString() === b.toDateString();
const fmtTime = d => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function fmtDay(d) {
  const now = new Date(), tom = new Date(now.getTime() + 864e5), yes = new Date(now.getTime() - 864e5);
  if (sameDay(d, now)) return 'Today';
  if (sameDay(d, tom)) return 'Tomorrow';
  if (sameDay(d, yes)) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}
function ago(d) {
  const m = Math.round((Date.now() - d) / 60000);
  if (m < 60) return Math.max(m, 1) + 'm ago';
  if (m < 1440) return Math.round(m / 60) + 'h ago';
  return Math.round(m / 1440) + 'd ago';
}
const ymd = d => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
const fromYmd = s => new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));
const clock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function statusText(g) {
  if (g.state === 'pre') return sameDay(g.date, new Date()) ? fmtTime(g.date) : `${fmtDay(g.date)} · ${fmtTime(g.date)}`;
  return g.detail;
}

// Team logos: ask for the version drawn for dark backgrounds, and fall back to the normal one if there isn't one.
const logo = (src, cls = 'logo') => src
  ? `<img class="${cls}" src="${esc(src.replace('/500/', '/500-dark/'))}" data-plain="${esc(src)}" alt="" loading="lazy">` : `<span class="${cls}"></span>`;
document.addEventListener('error', e => {
  const img = e.target;
  if (img.tagName === 'IMG' && img.dataset.plain && img.src !== img.dataset.plain) img.src = img.dataset.plain;
}, true);

function sideRow(s, g) {
  const decided = g.state === 'post';
  const cls = decided ? (s.winner ? 'win' : 'lose') : '';
  return `<div class="side ${cls}">${logo(s.logo)}
    <span class="tname">${s.rank ? `<i class="rank">${s.rank}</i>` : ''}${esc(s.name)}${s.mine ? '<i class="star">★</i>' : ''}</span>
    ${g.state === 'pre' ? `<span class="rec">${esc(s.record)}</span>` : `<span class="score">${esc(s.score)}</span>`}
  </div>`;
}

function gameCard(g) {
  return `<a class="game ${g.state === 'in' ? 'live' : ''}" href="#/game/${g.league}/${g.id}">
    <div class="sides">${sideRow(g.away, g)}${sideRow(g.home, g)}</div>
    <div class="status">${g.state === 'in' ? '<b class="dot"></b>' : ''}<span>${esc(statusText(g))}</span>
      ${g.state === 'pre' && g.tv ? `<small>${esc(g.tv)}</small>` : ''}</div>
  </a>`;
}

const chips = (cur, base) => `<div class="chips">${Object.entries(LEAGUES).map(([k, l]) =>
  `<a class="chip ${k === cur ? 'on' : ''}" href="#/${base}/${k}">${l.name}</a>`).join('')}</div>`;

const loading = () => '<div class="msg"><div class="spin"></div></div>';
const empty = t => `<div class="msg">${esc(t)}</div>`;

function fail(err) {
  console.error(err);
  view.innerHTML = `<div class="msg">Couldn’t load this right now.<br><button class="btn" id="retry">Try again</button></div>`;
  $('#retry').onclick = route;
}

function header(title, back) {
  $('#title').textContent = title;
  $('#back').hidden = !back;
}

function setTab(tab) {
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
}

/** Re-run `fn` quietly while games are live and the app is on screen. */
function keepFresh(fn, alive) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!alive()) return;
    if (document.hidden) return keepFresh(fn, alive);
    fn(true).catch(() => keepFresh(fn, alive));
  }, REFRESH_MS);
}

/* ---------- My Teams ---------- */

function storyList(list) {
  if (!list.length) return '<p class="quiet">No big news right now.</p>';
  return list.map(a => `<details class="story">
      <summary>${esc(a.headline)}<time>${ago(a.published)}</time></summary>
      ${a.description ? `<p>${esc(a.description)}</p>` : ''}
      ${a.link ? `<a class="more" href="${esc(a.link)}" target="_blank" rel="noopener noreferrer">Full story on ESPN ↗</a>` : ''}
    </details>`).join('');
}

async function teamsView(alive) {
  header('My Teams');
  const load = async quiet => {
    if (!quiet) view.innerHTML = loading();
    const cards = await Promise.all(MY_TEAMS.map(async t => {
      const [sch, nw] = await Promise.allSettled([api.teamSchedule(t.league, t.id), api.news(t.league, t.id)]);
      const games = sch.status === 'fulfilled' ? sch.value.games : [];
      const live = games.find(g => g.state === 'in');
      const last = games.filter(g => g.state === 'post').pop();
      const next = games.find(g => g.state === 'pre');
      const stories = nw.status === 'fulfilled' ? pickHeadlines(withoutGambling(nw.value), t) : [];
      const near = live ? 0 : Math.min(...[last, next].filter(Boolean).map(g => Math.abs(g.date - Date.now())), 9e15);
      return { t, info: sch.status === 'fulfilled' ? sch.value.team : null, live, last, next, stories, near };
    }));
    if (!alive()) return;
    cards.sort((a, b) => a.near - b.near);          // whoever is playing (or closest to it) comes first
    let college = [];
    try { college = withoutGambling(await api.news('ncaam', null, 40)).filter(a => (a.type === 'HeadlineNews' || a.type === 'Story') && !a.premium).slice(0, 3); } catch (e) { /* optional */ }   // big-picture stories, not every game recap
    if (!alive()) return;
    view.innerHTML = cards.map(c => {
      const i = c.info;
      const games = [c.live, !c.live && c.last, c.next].filter(Boolean);
      return `<section class="card team" style="--team:#${esc(i && i.color || '3b82f6')}">
        <div class="thead">${logo(i && i.logo, 'biglogo')}
          <div><h2>${esc(i ? i.name : c.t.name)}</h2>
          <p>${esc([i && i.record, i && i.standing].filter(Boolean).join(' · ')) || LEAGUES[c.t.league].name}</p></div></div>
        ${games.length ? games.map(g => `<div class="lbl">${g.state === 'in' ? 'Live now' : g.state === 'post' ? 'Last game · ' + fmtDay(g.date) : 'Next game'}</div>${gameCard(g)}`).join('')
          : '<p class="quiet">No games on the schedule right now.</p>'}
        <div class="lbl">Headlines</div>${storyList(c.stories)}
      </section>`;
    }).join('') + (college.length ? `<section class="card"><div class="thead"><div><h2>College Basketball</h2><p>Top stories</p></div></div>${storyList(college)}</section>` : '')
      + '<p class="foot">Scores and news from ESPN’s public feeds. No ads, no betting lines.</p>';
    if (cards.some(c => c.live)) keepFresh(load, alive);
  };
  await load(false);
}

/* ---------- Scores ---------- */

async function scoresView(lg, alive) {
  if (!LEAGUES[lg]) lg = state.scoresLeague;
  state.scoresLeague = lg;
  header('Scores');
  const L = LEAGUES[lg];
  const load = async quiet => {
    if (!quiet) view.innerHTML = chips(lg, 'scores') + loading();
    const sb = await api.scoreboard(lg, { date: state.date[lg], week: state.week[lg], all: state.all });
    if (!alive()) return;
    let label, shown;
    if (L.nav === 'week') {
      shown = state.week[lg] || sb.week;
      label = shown ? (shown.type === 3 ? 'Playoffs · ' : shown.type === 1 ? 'Preseason · ' : '') + 'Week ' + shown.n : 'This week';
    } else {
      shown = state.date[lg] || (sb.day ? sb.day.replace(/-/g, '') : ymd(new Date()));
      label = fmtDay(fromYmd(shown));
    }
    const mine = sb.games.filter(g => g.mine), rest = sb.games.filter(g => !g.mine);
    const y = quiet ? window.scrollY : 0;
    view.innerHTML = chips(lg, 'scores') + `<div class="datebar">
        <button class="nav" id="prev" aria-label="Earlier">‹</button>
        <button class="when" id="today">${esc(label)}</button>
        <button class="nav" id="next" aria-label="Later">›</button></div>`
      + (lg === 'ncaam' ? `<div class="seg"><button data-all="0" class="${state.all ? '' : 'on'}">Top 25</button><button data-all="1" class="${state.all ? 'on' : ''}">All games</button></div>` : '')
      + (sb.games.length ? '' : empty('No games.'))
      + (mine.length ? `<div class="lbl">My teams</div>${mine.map(gameCard).join('')}<div class="lbl">Everyone else</div>` : '')
      + rest.map(gameCard).join('');
    if (quiet) window.scrollTo(0, y);
    const step = n => {
      if (L.nav === 'week') {
        const w = shown || { n: 1, type: 2 };
        state.week[lg] = { n: Math.min(Math.max(w.n + n, 1), w.type === 2 ? 18 : 5), type: w.type };
      } else {
        const d = fromYmd(shown); d.setDate(d.getDate() + n); state.date[lg] = ymd(d);
      }
      route();
    };
    $('#prev').onclick = () => step(-1);
    $('#next').onclick = () => step(1);
    $('#today').onclick = () => { delete state.date[lg]; delete state.week[lg]; route(); };
    view.querySelectorAll('.seg button').forEach(b => b.onclick = () => { state.all = b.dataset.all === '1'; route(); });
    if (sb.games.some(g => g.state === 'in')) keepFresh(load, alive);
  };
  await load(false);
}

/* ---------- Standings ---------- */

const COLS = {
  nba: [['W', 'wins'], ['L', 'losses'], ['PCT', 'winPercent'], ['GB', 'gamesBehind'], ['STRK', 'streak']],
  nfl: [['W', 'wins'], ['L', 'losses'], ['T', 'ties'], ['PCT', 'winPercent'], ['PF', 'pointsFor'], ['PA', 'pointsAgainst']],
  mlb: [['W', 'wins'], ['L', 'losses'], ['PCT', 'winPercent'], ['GB', 'gamesBehind'], ['STRK', 'streak']],
};

async function standingsView(lg, alive) {
  if (!LEAGUES[lg]) lg = state.standingsLeague;
  state.standingsLeague = lg;
  header('Standings');
  view.innerHTML = chips(lg, 'standings') + loading();
  const d = await api.standings(lg);
  if (!alive()) return;
  let html = chips(lg, 'standings');
  if (d.kind === 'rankings') {
    html += `<section class="card"><div class="lbl">${esc(d.title)}</div><table class="tbl"><tbody>${d.rows.map(r => {
      const mv = r.prev && r.prev !== r.rank ? (r.prev > r.rank ? `<i class="up">▲${r.prev - r.rank}</i>` : `<i class="down">▼${r.rank - r.prev}</i>`) : '';
      return `<tr><td class="num">${r.rank}</td><td class="tm">${logo(r.logo)}${esc(r.name)} ${mv}</td><td class="num">${esc(r.record)}</td></tr>`;
    }).join('')}</tbody></table></section>`;
  } else {
    const cols = COLS[lg];
    html += d.groups.map(g => `<section class="card"><div class="lbl">${esc(g.name)}</div><table class="tbl">
      <thead><tr><th></th>${cols.map(c => `<th>${c[0]}</th>`).join('')}</tr></thead>
      <tbody>${g.rows.map(r => `<tr class="${r.mine ? 'mine' : ''}"><td class="tm">${logo(r.logo)}${esc(r.name)}</td>${cols.map(c => `<td class="num">${esc(r.s[c[1]] ?? '–')}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></section>`).join('') || empty('No standings yet.');
  }
  view.innerHTML = html;
}

/* ---------- Game detail ---------- */

/** Keep only plain paragraphs from a recap, and drop any that talk about betting. */
function plainStory(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let parts = [...doc.body.querySelectorAll('p, h2, h3')].map(el => [el.tagName === 'P' ? 'p' : 'h3', el.textContent]);
  if (!parts.length) parts = doc.body.textContent.split(/\n\s*\n/).map(t => ['p', t]);   // some recaps are plain text
  return parts.map(([tag, raw]) => {
    const text = raw.replace(/\s+/g, ' ').trim();
    return !text || isGambling(text) ? '' : `<${tag}>${esc(text)}</${tag}>`;
  }).join('');
}

function boxHtml(box) {
  return box.map(t => `<h3 class="bt">${esc(t.team)}</h3>` + t.groups.filter(g => g.rows.length).map(g => `
    <div class="scroll"><table class="tbl box"><thead><tr><th class="tm">${esc(g.label)}</th>${g.cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${g.rows.map(r => `<tr><td class="tm">${esc(r.name)} <small>${esc(r.pos)}</small></td>${
      r.dnp || !r.stats.length ? `<td class="dnp" colspan="${g.cols.length}">Did not play</td>` : r.stats.map(s => `<td class="num">${esc(s)}</td>`).join('')}</tr>`).join('')}
      ${g.totals.length ? `<tr class="tot"><td class="tm">Team</td>${g.totals.map(s => `<td class="num">${esc(s)}</td>`).join('')}</tr>` : ''}
    </tbody></table></div>`).join('')).join('');
}

async function gameView(lg, id, alive) {
  header(LEAGUES[lg] ? LEAGUES[lg].name : 'Game', true);
  if (!LEAGUES[lg]) return void (view.innerHTML = empty('Game not found.'));
  let section = null;
  view.innerHTML = loading();
  const load = async quiet => {
    const s = await api.summary(lg, id);
    if (!alive()) return;
    const g = s.game;
    const tabs = [
      s.videos.length && ['highlights', 'Highlights'],
      s.box.length && ['box', 'Box Score'],
      s.teamStats.some(t => t.stats.length) && ['team', 'Team Stats'],
      s.recap && s.recap.story && ['recap', 'Recap'],
    ].filter(Boolean);
    if (!tabs.some(t => t[0] === section)) section = tabs.length ? tabs[0][0] : null;
    const n = Math.max(g.away.lines.length, g.home.lines.length);
    const lineRow = t => `<tr><td class="tm">${esc(t.abbr)}</td>${Array.from({ length: n }, (_, i) => `<td class="num">${esc(t.lines[i] ?? '')}</td>`).join('')}<td class="num"><b>${esc(t.score)}</b></td></tr>`;
    const big = t => `<div class="bigteam ${g.state === 'post' && !t.winner ? 'lose' : ''}">${logo(t.logo, 'biglogo')}<span>${esc(t.abbr)}</span><small>${esc(t.record)}</small></div>`;
    const head = `<section class="card hero">
      <div class="heroRow">${big(g.away)}
        <div class="mid">${g.state === 'pre' ? `<b class="vs">${esc(fmtTime(g.date))}</b><span>${esc(fmtDay(g.date))}</span>`
          : `<b class="final">${esc(g.away.score)} – ${esc(g.home.score)}</b><span class="${g.state === 'in' ? 'livetxt' : ''}">${esc(g.detail)}</span>`}</div>
        ${big(g.home)}</div>
      ${n ? `<div class="scroll"><table class="tbl line"><thead><tr><th></th>${Array.from({ length: n }, (_, i) => `<th>${i + 1}</th>`).join('')}<th>T</th></tr></thead><tbody>${lineRow(g.away)}${lineRow(g.home)}</tbody></table></div>` : ''}
      ${[s.venue, s.tv].filter(Boolean).length ? `<p class="quiet center">${esc([s.venue, s.tv].filter(Boolean).join(' · '))}</p>` : ''}
    </section>`;
    const seg = tabs.length > 1 ? `<div class="seg wide">${tabs.map(t => `<button data-s="${t[0]}" class="${t[0] === section ? 'on' : ''}">${t[1]}</button>`).join('')}</div>` : '';
    let body = '';
    if (section === 'highlights') body = `<div class="vids">${s.videos.map(v => `<figure class="vid" data-src="${esc(v.mp4)}" data-hls="${esc(v.hls)}" data-poster="${esc(v.thumb)}">
        <div class="frame">${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy">` : ''}<b class="play">▶</b>${v.seconds ? `<i>${clock(v.seconds)}</i>` : ''}</div>
        <figcaption>${esc(v.title)}</figcaption></figure>`).join('')}</div>`;
    else if (section === 'box') body = `<section class="card">${boxHtml(s.box)}</section>`;
    else if (section === 'team') {
      const [a, h] = s.teamStats;
      body = `<section class="card"><table class="tbl cmp"><thead><tr><th>${esc(a.abbr)}</th><th></th><th>${esc(h ? h.abbr : '')}</th></tr></thead><tbody>${a.stats.map((x, i) =>
        `<tr><td class="num">${esc(x.value)}</td><td class="mid">${esc(x.label)}</td><td class="num">${esc(h && h.stats[i] ? h.stats[i].value : '')}</td></tr>`).join('')}</tbody></table></section>`;
    } else if (section === 'recap') body = `<section class="card prose"><h2>${esc(s.recap.headline)}</h2>${plainStory(s.recap.story)}</section>`;
    else body = empty(g.state === 'pre' ? 'Stats and highlights show up here once the game starts.' : 'Nothing more for this game yet.');

    // While a clip is playing, only freshen the score so the video isn't interrupted.
    const watching = quiet && view.querySelector('video');
    if (watching) view.querySelector('.hero').outerHTML = head;
    else {
      const y = quiet ? window.scrollY : 0;
      view.innerHTML = head + seg + `<div id="body">${body}</div>`;
      if (quiet) window.scrollTo(0, y);
      view.querySelectorAll('.seg button').forEach(b => b.onclick = () => { section = b.dataset.s; load(true); });
      view.querySelectorAll('.vid').forEach(f => f.onclick = () => {
        if (f.querySelector('video')) return;
        view.querySelectorAll('video').forEach(v => v.pause());
        const v = document.createElement('video');
        const useHls = f.dataset.hls && v.canPlayType('application/vnd.apple.mpegurl');
        Object.assign(v, { src: useHls || !f.dataset.src ? f.dataset.hls : f.dataset.src, poster: f.dataset.poster, controls: true, autoplay: true, playsInline: true });
        f.querySelector('.frame').replaceChildren(v);
      });
    }
    if (g.state === 'in') keepFresh(load, alive);
  };
  await load(false);
}

/* ---------- Disc golf ---------- */

async function discGolfView(alive) {
  header('Disc Golf');
  view.innerHTML = loading();
  const d = await api.discGolf();
  if (!alive()) return;
  const fav = (d.rankings.mpo || []).find(p => p.pdga === DG_FAVORITE.pdga);
  const mv = p => p.move > 0 ? `<i class="up">▲${p.move}</i>` : p.move < 0 ? `<i class="down">▼${-p.move}</i>` : '';
  const table = (list, n) => `<table class="tbl"><tbody>${list.slice(0, n).map(p =>
    `<tr class="${p.pdga === DG_FAVORITE.pdga ? 'mine' : ''}"><td class="num">${p.rank}</td><td class="tm">${esc(p.name)} ${mv(p)}</td><td class="num">${esc(p.points)}</td></tr>`).join('')}</tbody></table>`;
  const isFav = v => v.title.toLowerCase().includes(DG_FAVORITE.name.split(' ').pop().toLowerCase());
  const vids = [...d.videos].sort((a, b) => isFav(b) - isFav(a));
  let showAll = false;
  const draw = () => {
    view.innerHTML = `<section class="card team" style="--team:#22c55e">
        <div class="thead"><div class="disc">${fav ? '#' + fav.rank : '★'}</div><div><h2>${esc(DG_FAVORITE.name)}</h2>
        <p>${fav ? `World ranking #${fav.rank} · ${esc(fav.points)} pts` : 'Outside the current top 100'}</p></div></div>
      </section>
      <div class="lbl">Videos</div>
      <div class="vids">${vids.slice(0, 8).map(v => `<figure class="vid" data-yt="${esc(v.id)}">
        <div class="frame"><img src="${esc(v.thumb)}" alt="" loading="lazy"><b class="play">▶</b></div>
        <figcaption>${esc(v.title)}<small>${esc(v.channel)} · ${ago(new Date(v.published))}</small></figcaption></figure>`).join('')}</div>
      <section class="card"><div class="lbl">World rankings · Men (MPO) <small>${esc(d.rankings.date || '')}</small></div>${table(d.rankings.mpo || [], showAll ? 100 : 15)}
        <button class="btn ghost" id="moreRank">${showAll ? 'Show top 15' : 'Show top 100'}</button></section>
      <section class="card"><div class="lbl">World rankings · Women (FPO)</div>${table(d.rankings.fpo || [], 10)}</section>
      <section class="card"><div class="lbl">News</div>${d.news.slice(0, 6).map(a => `<details class="story">
        <summary>${esc(a.title)}<time>${ago(new Date(a.date))}</time></summary>
        ${a.summary ? `<p>${esc(a.summary)}</p>` : ''}<a class="more" href="${esc(a.link)}" target="_blank" rel="noopener noreferrer">Full story on Ultiworld ↗</a></details>`).join('')}</section>
      <p class="foot">Rankings from PDGA, videos from JomezPro and Disc Golf Pro Tour. Checked ${ago(new Date(Math.min(...['rankings', 'videos', 'news'].map(k => new Date((d.fresh && d.fresh[k]) || d.updated)))))}.</p>`;
    $('#moreRank').onclick = () => { showAll = !showAll; draw(); };
    view.querySelectorAll('.vid').forEach(f => f.onclick = () => {
      if (f.querySelector('iframe')) return;
      const fr = document.createElement('iframe');
      fr.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(f.dataset.yt)}?autoplay=1&playsinline=1&rel=0`;
      fr.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      fr.allowFullscreen = true;
      fr.referrerPolicy = 'strict-origin-when-cross-origin';
      f.querySelector('.frame').replaceChildren(fr);
    });
  };
  draw();
}

/* ---------- Router ---------- */

async function route() {
  clearTimeout(timer);
  const my = ++token;
  const alive = () => my === token;
  const [, page = 'teams', a, b] = location.hash.split('/');
  if (page !== 'game') { state.lastTab = page; window.scrollTo(0, 0); }
  setTab(state.lastTab);
  try {
    if (page === 'scores') await scoresView(a, alive);
    else if (page === 'standings') await standingsView(a, alive);
    else if (page === 'dg') await discGolfView(alive);
    else if (page === 'game') { window.scrollTo(0, 0); await gameView(a, b, alive); }
    else await teamsView(alive);
  } catch (err) { if (alive()) fail(err); }
}

$('#back').onclick = () => (history.length > 1 ? history.back() : (location.hash = '#/' + state.lastTab));
window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !view.querySelector('video, iframe')) route(); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
route();
