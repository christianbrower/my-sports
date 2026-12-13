// Gathers disc golf rankings, videos and headlines into data/discgolf.json.
// These sources can't be read from a phone browser directly, so this runs on a timer instead.
// If one source fails, the previous copy of that section is kept.
//   node scripts/build-discgolf.mjs

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'discgolf.json');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const CHANNELS = [
  { name: 'JomezPro', id: 'UCmGyCEbHfY91NFwHgioNLMQ' },
  { name: 'Disc Golf Pro Tour', id: 'UCw0WzNn6m2Na6ZW7rKqWI3g' },
];
const GAMBLING = /\b(odds|bets?|betting|sportsbooks?|parlays?|wager|draftkings|fanduel|fantasy)\b/i;

const text = async url => {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.text();
};
const decode = s => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;|&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
const tag = (xml, name) => (xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)) || [])[1] || '';

async function rankings() {
  const index = await text('https://www.pdga.com/world-rankings');
  const out = { date: decode((index.match(/class="rankdate">([^<]+)</) || [])[1] || '') };
  for (const div of ['mpo', 'fpo']) {
    const link = (index.match(new RegExp(`href="(/${div}-world-rankings-[^"]+)"`)) || [])[1];
    if (!link) throw new Error('no ' + div + ' rankings link');
    const page = await text('https://www.pdga.com' + link);
    const rows = [...page.matchAll(/<tr>\s*<td class="rankcell">([\s\S]*?)<\/tr>/g)].map(m => {
      const row = m[1];
      const dir = (row.match(/rankchg (\w+)"/) || [])[1] || '';
      const by = +((row.match(/rankchgvalue">(\d+)</) || [])[1] || 0);
      const who = row.match(/href="\/player\/(\d+)">([^<]+)</) || [];
      return {
        rank: +((row.match(/class="rank">(\d+)</) || [])[1] || 0),
        name: decode(who[2] || ''), pdga: who[1] || '',
        points: (row.match(/<\/td>\s*<td>([\d.]+)<\/td>/) || [])[1] || '',
        move: /up/.test(dir) ? by : /down/.test(dir) ? -by : 0,
      };
    }).filter(p => p.rank && p.name);
    if (rows.length < 5) throw new Error('could not read ' + div + ' rankings');
    out[div] = rows.slice(0, 100);
  }
  return out;
}

async function videos() {
  const all = [];
  for (const ch of CHANNELS) {
    const xml = await text('https://www.youtube.com/feeds/videos.xml?channel_id=' + ch.id);
    for (const e of xml.split('<entry>').slice(1)) {
      const id = tag(e, 'yt:videoId'), title = decode(tag(e, 'title'));
      if (!id || /\/shorts\//.test(e) || /24\/7|#shorts/i.test(title) || GAMBLING.test(title)) continue;   // full videos only
      all.push({ id, title, channel: ch.name, published: tag(e, 'published'), thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` });
    }
  }
  if (!all.length) throw new Error('no videos');
  return all.sort((a, b) => b.published.localeCompare(a.published)).slice(0, 16);
}

async function news() {
  const xml = await text('https://discgolf.ultiworld.com/feed/');
  const items = xml.split('<item>').slice(1).map(i => {
    const first = (tag(i, 'description').match(/<p>([\s\S]*?)<\/p>/) || [])[1] || '';
    return { title: decode(tag(i, 'title')), link: decode(tag(i, 'link')), date: new Date(decode(tag(i, 'pubDate'))).toISOString(), summary: decode(first) };
  }).filter(a => a.title && /^https:\/\//.test(a.link) && !GAMBLING.test(a.title + ' ' + a.summary));
  if (!items.length) throw new Error('no news');
  return items.slice(0, 10);
}

let old = { rankings: { mpo: [], fpo: [] }, videos: [], news: [] };
try { old = JSON.parse(await readFile(OUT, 'utf8')); } catch { /* first run */ }

// `fresh` records when each source last answered, so a source that has stopped responding is visible.
const now = new Date().toISOString();
const data = { updated: now, fresh: { ...(old.fresh || {}) } };
for (const [key, fn] of Object.entries({ rankings, videos, news })) {
  try { data[key] = await fn(); data.fresh[key] = now; console.log('ok  ', key); }
  catch (err) { data[key] = old[key]; console.warn('kept', key, '-', err.message); }
}
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(data, null, 1));
console.log(`MPO ${data.rankings.mpo.length}, FPO ${data.rankings.fpo.length}, videos ${data.videos.length}, news ${data.news.length}`);
