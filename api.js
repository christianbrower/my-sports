// Reads ESPN's public feeds and turns them into small, plain objects.
// Betting fields in the feeds (odds, pickcenter, againstTheSpread) are never read.

import { LEAGUES, isMine } from './config.js';

const BASE = 'https://site.api.espn.com/apis/';

async function get(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error('Feed returned ' + r.status);
  return r.json();
}

const site = (lg, rest) => `${BASE}site/v2/sports/${LEAGUES[lg].path}/${rest}`;

function toSide(lg, t) {
  const team = t.team || {};
  const score = t.score && typeof t.score === 'object' ? t.score.displayValue : t.score;
  const rank = t.curatedRank && t.curatedRank.current <= 25 ? t.curatedRank.current : null;
  return {
    id: String(team.id),
    abbr: team.abbreviation || '',
    name: team.shortDisplayName || team.name || team.displayName || team.location || '',
    logo: team.logo || (team.logos && team.logos[0] && team.logos[0].href) || '',
    score: score ?? '',
    winner: !!t.winner,
    rank,
    record: (t.records && t.records[0] && t.records[0].summary)
         || (t.record && t.record[0] && (t.record[0].summary || t.record[0].displayValue)) || '',
    lines: (t.linescores || []).map(l => l.displayValue ?? l.value ?? ''),
    mine: isMine(lg, team.id),
  };
}

export function toGame(lg, e) {
  const c = e.competitions[0];
  const st = (c.status || e.status || {}).type || {};
  const away = toSide(lg, c.competitors.find(x => x.homeAway === 'away') || c.competitors[0]);
  const home = toSide(lg, c.competitors.find(x => x.homeAway === 'home') || c.competitors[1]);
  const tv = (c.broadcasts && c.broadcasts[0] && (c.broadcasts[0].names?.[0] || c.broadcasts[0].media?.shortName)) || '';
  return {
    id: e.id, league: lg, date: new Date(e.date || c.date),
    state: st.state || 'pre', detail: st.shortDetail || st.detail || '',
    away, home, tv, mine: away.mine || home.mine,
    note: (c.notes && c.notes[0] && c.notes[0].headline) || '',
  };
}

export async function scoreboard(lg, opts = {}) {
  const p = new URLSearchParams();
  if (opts.date) p.set('dates', opts.date);
  if (opts.week) { p.set('week', opts.week.n); p.set('seasontype', opts.week.type); }
  if (lg === 'ncaam') { p.set('limit', '400'); if (opts.all) p.set('groups', '50'); }
  const d = await get(site(lg, 'scoreboard') + (p.toString() ? '?' + p : ''));
  return {
    games: (d.events || []).map(e => toGame(lg, e)),
    day: d.day && d.day.date,                                   // 'YYYY-MM-DD'
    week: d.week ? { n: d.week.number, type: d.season && d.season.type } : null,
  };
}

export async function teamSchedule(lg, id) {
  const d = await get(site(lg, `teams/${id}/schedule`));
  const t = d.team || {};
  return {
    team: {
      id: String(t.id), name: t.displayName || '', logo: t.logo || '', color: t.color || '',
      record: t.recordSummary || '', standing: t.standingSummary || '',
    },
    games: (d.events || []).map(e => toGame(lg, e)),
  };
}

export function toArticle(a) {
  const cats = a.categories || [];
  const idsOf = type => cats.filter(c => c.type === type)
    .map(c => (String(c.uid || '').match(/~t:(\d+)/) || [])[1]).filter(Boolean);
  return {
    id: a.id,
    type: a.type || '',                      // HeadlineNews, Story, Recap, Preview, Media
    headline: a.headline || '',
    description: a.description || '',
    published: new Date(a.published),
    teamIds: idsOf('team'),                  // every team this story is tagged with
    athleteCount: cats.filter(c => c.type === 'athlete').length,
    premium: !!a.premium,
    link: (a.links && a.links.web && a.links.web.href) || '',
  };
}

export async function news(lg, teamId, limit = 15) {
  const q = teamId ? `news?team=${teamId}&limit=${limit}` : `news?limit=${limit}`;
  const d = await get(site(lg, q));
  return (d.articles || []).map(toArticle);
}

export async function summary(lg, id) {
  const s = await get(site(lg, `summary?event=${id}`));
  const hc = s.header.competitions[0];
  const game = toGame(lg, { id, date: hc.date, competitions: [hc] });
  const videos = (s.videos || []).map(v => {
    const src = (v.links && v.links.source) || {};
    return {
      title: v.headline || '', seconds: v.duration || 0, thumb: v.thumbnail || '',
      mp4: src.href || (src.HD && src.HD.href) || (v.links?.mobile?.source?.href) || '',
      hls: (src.HLS && src.HLS.href) || '',     // adjusts quality to the connection; iPhones play it natively
    };
  }).filter(v => v.mp4 || v.hls);
  // Full game highlights first, then the single plays.
  videos.sort((a, b) => /highlights/i.test(b.title) - /highlights/i.test(a.title));
  const box = (s.boxscore && s.boxscore.players) || [];
  const teamStats = (s.boxscore && s.boxscore.teams) || [];
  return {
    game, videos,
    box: box.map(p => ({
      team: p.team.displayName || p.team.abbreviation,
      groups: (p.statistics || []).map(g => ({
        label: g.text || g.name || g.type || '',
        cols: g.labels || g.names || [],
        rows: (g.athletes || []).map(a => ({
          name: a.athlete.shortName || a.athlete.displayName || '',
          pos: a.athlete.position?.abbreviation || '',
          stats: a.stats || [], dnp: !!a.didNotPlay, starter: !!a.starter,
        })),
        totals: g.totals || [],
      })),
    })),
    teamStats: teamStats.map(t => ({
      abbr: t.team.abbreviation,
      stats: (t.statistics || []).map(x => ({ label: x.label || x.name, value: x.displayValue })),
    })),
    recap: s.article ? { headline: s.article.headline || '', story: s.article.story || '' } : null,
    venue: s.gameInfo?.venue?.fullName || '',
    tv: (s.broadcasts || []).map(b => b.media?.shortName).filter(Boolean).join(', '),
  };
}

export async function standings(lg) {
  if (LEAGUES[lg].standings === 'rankings') {
    const d = await get(site(lg, 'rankings'));
    const r = (d.rankings || [])[0];
    return {
      kind: 'rankings', title: r ? r.name : 'Rankings',
      rows: r ? r.ranks.map(x => ({
        rank: x.current, prev: x.previous, record: x.recordSummary || '',
        name: x.team.location || x.team.name, logo: x.team.logo || x.team.logos?.[0]?.href || '',
      })) : [],
    };
  }
  const d = await get(`${BASE}v2/sports/${LEAGUES[lg].path}/standings${LEAGUES[lg].standings}`);
  const groups = [];
  (function walk(node) {
    if (node.standings && node.standings.entries) {
      groups.push({
        name: node.name,
        rows: node.standings.entries.map(e => {
          const s = {};
          (e.stats || []).forEach(x => { s[x.name || x.type] = x.displayValue; });
          return {
            id: String(e.team.id), name: e.team.shortDisplayName || e.team.displayName,
            logo: e.team.logos?.[0]?.href || '', s, mine: isMine(lg, e.team.id),
          };
        }).sort((a, b) => (parseFloat(b.s.winPercent) || 0) - (parseFloat(a.s.winPercent) || 0)
                       || (parseInt(a.s.playoffSeed) || 99) - (parseInt(b.s.playoffSeed) || 99)),
      });
    }
    (node.children || []).forEach(walk);
  })(d);
  return { kind: 'table', groups };
}

export async function discGolf() {
  const r = await fetch('data/discgolf.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('Disc golf data missing');
  return r.json();
}
