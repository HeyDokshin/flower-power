// Reads the news feeds, scores each headline against lexicon.json and writes news.json for the page.
//   node scan.mjs           scan once and exit (this is what the GitHub Action runs every hour)
//   node scan.mjs --serve   local preview at http://127.0.0.1:4173, rescanning every hour
import http from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';

const PORT = 4173, HOUR = 36e5, PER_SOURCE = 60, here = f => new URL(f, import.meta.url);
const gnews = site => `https://news.google.com/rss/search?q=site:${site}+when:1d&hl=en-US&gl=US&ceid=US:en`;

// AP has no public feed and DW's does not always answer, so both fall back to Google News (headlines only).
const SOURCES = [
  { id: 'n1',    name: 'N1',    urls: ['https://n1info.rs/feed/'] },
  { id: 'danas', name: 'Danas', urls: ['https://www.danas.rs/feed/'] },
  { id: 'ap',    name: 'AP',    urls: [gnews('apnews.com')] },
  { id: 'dw',    name: 'DW',    urls: ['https://rss.dw.com/rdf/rss-en-all', gnews('dw.com')] },
  { id: 'aj',    name: 'Al Jazeera', urls: ['https://www.aljazeera.com/xml/rss/all.xml', gnews('aljazeera.com')] },
];

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const entities = s => s.replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10)))
                       .replace(/&(\w+);/g, (m, e) => ENT[e] ?? m);
const clean = s => entities(entities((s ?? '').replace(/<!\[CDATA\[|\]\]>/g, '')).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const tag = (xml, name) => xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1];

let news = { scanned: null, sources: [], items: [] };

async function scan() {
  const lex = JSON.parse(await readFile(here('lexicon.json'), 'utf8'));
  const all = group => Object.values(group).flat();
  const weigh = (entry, byDefault) => { const [text, weight] = entry.split('*'); return [text, +weight || byDefault]; };
  // Returns a word's weight, or 0 if the list does not cover it. "word." matches the whole word only, anything else
  // matches the start of a word (the longest matching start wins); "word*2" sets the weight, 1 if omitted.
  const matcher = list => {
    const exact = new Map(), stems = [];
    for (const [text, weight] of list.map(e => weigh(e, 1))) text.endsWith('.') ? exact.set(text.slice(0, -1), weight) : stems.push([text, weight]);
    stems.sort((a, b) => b[0].length - a[0].length);
    return w => w == null ? 0 : exact.get(w) ?? stems.find(([s]) => w.startsWith(s))?.[1] ?? 0;
  };
  const isNeg = matcher(all(lex.neg)), isPos = matcher(all(lex.pos)), isNot = matcher(all(lex.negate)),
        isStop = matcher(all(lex.stop)), isBreak = matcher(all(lex.break)), items = [],
        phrases = [[-1, lex.phrases.neg], [1, lex.phrases.pos]].flatMap(([sign, group]) =>
          all(group).map(p => weigh(p, 2)).map(([text, weight]) =>
            ({ sign, weight, name: text.replaceAll('.', ''), parts: text.split(' ').map(w => matcher([w])) })));

  // Scoring: phrases first (their words are not counted again), then single words in the light of their neighbours
  const score = words => {
    const used = words.map(() => false), negHits = [], posHits = [];
    let sum = 0;
    const add = (sign, weight, label) => { sum += sign * weight; (sign < 0 ? negHits : posHits).push(label); };
    for (const p of phrases) for (let i = 0; i + p.parts.length <= words.length; i++)
      if (p.parts.every((m, k) => !used[i + k] && m(words[i + k]))) { p.parts.forEach((_, k) => used[i + k] = true); add(p.sign, p.weight, p.name); }
    words.forEach((w, i) => {
      const neg = used[i] ? 0 : isNeg(w), weight = neg || (used[i] ? 0 : isPos(w)), sign = neg ? -1 : 1;
      if (!weight) return;
      const turns = j => !used[j] && (isStop(words[j]) || sign > 0 && isBreak(words[j])),
            flip = isNot(words[i - 1]) || isNot(words[i - 2]) || turns(i - 1) || turns(i - 2) || turns(i + 1);
      add(flip ? -sign : sign, weight, flip ? '¬' + w : w);                 // ¬ marks a word whose sign a neighbour flipped
    });
    return { tone: Math.max(-1, Math.min(1, sum / 2)), neg: negHits, pos: posHits };
  };

  await Promise.all(SOURCES.map(async src => {
    for (const url of src.urls) try {
      const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (news-reader)' }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(res.status);
      const found = (await res.text()).match(/<item[\s>][\s\S]*?<\/item>/g) ?? [];
      if (!found.length) throw new Error('empty feed');
      const google = url.includes('news.google.com');
      for (const xml of found.slice(0, PER_SOURCE)) {
        const title = clean(tag(xml, 'title')).replace(/ - (AP News|DW\.com|DW News|DW|Al Jazeera)$/, ''),
              text = title + ' ' + (google ? '' : clean(tag(xml, 'description')).slice(0, 300)),
              words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
        if (title.split(' ').length < 4) continue;                                   // fragments and section labels
        items.push({ s: src.id, t: title, u: clean(tag(xml, 'link')), d: new Date(clean(tag(xml, 'pubDate')) || Date.now()).toISOString(),
                     ...score(words) });
      }
      console.log(`${src.name}: ${Math.min(found.length, PER_SOURCE)} stories`);
      return;
    } catch (e) { console.log(`${src.name}: could not read ${new URL(url).host} (${e.message})`); }
  }));

  if (!items.length) { console.log('No feed answered — keeping the previous news.json'); return false; }
  news = { scanned: new Date().toISOString(), sources: SOURCES.map(({ id, name }) => ({ id, name })),
           items: items.sort((a, b) => b.d.localeCompare(a.d)) };
  await writeFile(here('news.json'), JSON.stringify(news));
  return true;
}

if (process.argv.includes('--serve')) {
  const TYPES = { html: 'text/html; charset=utf-8', json: 'application/json; charset=utf-8', webmanifest: 'application/manifest+json', png: 'image/png', js: 'text/javascript' },
        FILES = ['index.html', 'news.json', 'manifest.webmanifest', 'sw.js', 'logo.png', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
  http.createServer(async (req, res) => {
    const file = req.url.split('?')[0].slice(1) || 'index.html';
    try {
      if (!FILES.includes(file)) throw 0;
      res.writeHead(200, { 'content-type': TYPES[file.split('.').pop()], 'cache-control': 'no-store' }).end(await readFile(here(file)));
    } catch { res.writeHead(404).end(); }
  }).listen(PORT, '127.0.0.1', () => console.log(`Flower Power: http://127.0.0.1:${PORT}`));
  scan(); setInterval(scan, HOUR);
} else if (!await scan()) process.exitCode = 1;
