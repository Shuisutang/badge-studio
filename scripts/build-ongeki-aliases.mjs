/**
 * Build a compact ongeki alias table from public maimai / CHUNITHM alias lists.
 *
 * Sources (no tokens, public GETs only):
 *   - LXNS 落雪 舞萌 DX   GET https://maimai.lxns.net/api/v0/maimai/song/list
 *                         GET https://maimai.lxns.net/api/v0/maimai/alias/list
 *   - LXNS 落雪 中二节奏  GET https://maimai.lxns.net/api/v0/chunithm/song/list
 *                         GET https://maimai.lxns.net/api/v0/chunithm/alias/list
 *   - OTOGE DB            GET https://otoge-db.net/ongeki/data/music-ex.json
 *
 * Diving-fish (水鱼) exposes a public song list but no public alias endpoint
 * (probed music_alias / alias / alias/list → 404). It is skipped.
 *
 * Mapping: normalised title (NFKC, case, kana width, punctuation). When the
 * same title belongs to more than one work, the artist string is used to
 * disambiguate. LUNATIC charts share a title with the regular chart and inherit
 * the same aliases. Ongeki-only songs simply get no entry.
 *
 * Manual overrides: src/music/ongeki-aliases.manual.json  { "add": { id: [] }, "remove": { id: [] } }
 *
 * Usage: node scripts/build-ongeki-aliases.mjs
 */
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public/data/ongeki-aliases.json');
const OUT_SRC = join(ROOT, 'src/music/ongeki-aliases.json');
const MANUAL = join(ROOT, 'src/music/ongeki-aliases.manual.json');

const LXNS = 'https://maimai.lxns.net/api/v0';
const URLS = {
  ongeki: 'https://otoge-db.net/ongeki/data/music-ex.json',
  maiSongs: `${LXNS}/maimai/song/list`,
  maiAliases: `${LXNS}/maimai/alias/list`,
  chuSongs: `${LXNS}/chunithm/song/list`,
  chuAliases: `${LXNS}/chunithm/alias/list`,
};
const DF_PROBES = [
  'https://www.diving-fish.com/api/maimaidxprober/music_alias',
  'https://www.diving-fish.com/api/maimaidxprober/alias',
  'https://www.diving-fish.com/api/maimaidxprober/alias/list',
];

const SMALL = { ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お', っ: 'つ', ゃ: 'や', ゅ: 'ゆ', ょ: 'よ', ゎ: 'わ' };
const STOP = new Set(['cv', 'feat', 'ft', 'vs', 'and', 'the', 'from', 'prod', 'ver', 'remix', 'cover', 'original', 'sega', 'song', 'music', '曲', '歌', 'より']);

/** Keep in sync with looseText() in src/music/ongeki.ts. */
export function looseText(value) {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u3099\u309a]/g, '')
    .normalize('NFC')
    .replace(/[ぁぃぅぇぉっゃゅょゎ]/g, c => SMALL[c] ?? c)
    .replace(/[\p{P}\p{Z}\p{S}\p{C}\s]/gu, '');
}

function artistParts(value) {
  const loose = looseText(value);
  const parts = new Set();
  for (const raw of value.normalize('NFKC').toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 2 || STOP.has(raw)) continue;
    const t = looseText(raw);
    if (t.length >= 2) parts.add(t);
  }
  return { loose, parts };
}

function artistsCompatible(a, b) {
  const A = artistParts(a), B = artistParts(b);
  if (!A.loose || !B.loose) return false;
  if (A.loose === B.loose || A.loose.includes(B.loose) || B.loose.includes(A.loose)) return true;
  for (const t of A.parts) if (B.parts.has(t)) return true;
  return false;
}

async function getJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function readList(data, key) {
  const rows = data && typeof data === 'object' ? data[key] : null;
  if (!Array.isArray(rows)) throw new Error(`missing ${key} array`);
  return rows;
}

function indexSource(songs, aliasRows, source) {
  const aliases = new Map();
  for (const row of aliasRows) {
    const id = row && Number.isFinite(row.song_id) ? row.song_id : null;
    if (id == null || !Array.isArray(row.aliases)) continue;
    aliases.set(id, row.aliases.filter(s => typeof s === 'string' && s.trim()));
  }
  const byTitle = new Map();
  for (const row of songs) {
    if (!row || typeof row.title !== 'string' || !Number.isFinite(row.id)) continue;
    const title = looseText(row.title);
    if (!title) continue;
    const rec = { source, id: row.id, title: row.title, artist: typeof row.artist === 'string' ? row.artist : '', aliases: aliases.get(row.id) ?? [] };
    const list = byTitle.get(title);
    if (list) list.push(rec);
    else byTitle.set(title, [rec]);
  }
  return byTitle;
}

function uniqueAliases(values, titleLoose) {
  const seen = new Set();
  const out = [];
  for (const raw of values) {
    const text = String(raw).trim();
    const key = looseText(text);
    if (!key || key === titleLoose || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

function mergeManual(map, manual) {
  const add = manual?.add && typeof manual.add === 'object' ? manual.add : {};
  const remove = manual?.remove && typeof manual.remove === 'object' ? manual.remove : {};
  for (const [id, list] of Object.entries(add)) {
    if (!Array.isArray(list)) continue;
    const cur = map.get(id) ?? [];
    map.set(id, uniqueAliases([...cur, ...list], ''));
  }
  for (const [id, list] of Object.entries(remove)) {
    if (!Array.isArray(list)) continue;
    const drop = new Set(list.map(looseText));
    const cur = map.get(id);
    if (!cur) continue;
    const next = cur.filter(a => !drop.has(looseText(a)));
    if (next.length) map.set(id, next);
    else map.delete(id);
  }
}

export function mapAliases(ongekiRows, maiSongs, maiAliases, chuSongs, chuAliases) {
  const mai = indexSource(maiSongs, maiAliases, 'maimai');
  const chu = indexSource(chuSongs, chuAliases, 'chunithm');
  const ongekiByTitle = new Map();
  for (const row of ongekiRows) {
    if (!row || typeof row.id !== 'string' || typeof row.title !== 'string') continue;
    const title = looseText(row.title);
    if (!title) continue;
    const rec = { id: row.id, title: row.title, artist: typeof row.artist === 'string' ? row.artist : '', titleLoose: title };
    const list = ongekiByTitle.get(title);
    if (list) list.push(rec);
    else ongekiByTitle.set(title, [rec]);
  }

  const map = new Map();
  const stats = { ongeki: ongekiRows.length, matched: 0, withAliases: 0, skippedAmbiguous: 0 };
  for (const [title, ongekiGroup] of ongekiByTitle) {
    const cands = [...(mai.get(title) ?? []), ...(chu.get(title) ?? [])];
    if (!cands.length) continue;
    const sourceArtists = new Set(cands.map(c => looseText(c.artist) || `#${c.source}:${c.id}`));
    const ongekiArtists = new Set(ongekiGroup.map(o => looseText(o.artist) || o.id));
    const needsArtist = sourceArtists.size > 1 || ongekiArtists.size > 1;
    for (const song of ongekiGroup) {
      const matched = needsArtist ? cands.filter(c => artistsCompatible(song.artist, c.artist)) : cands;
      if (needsArtist && !matched.length) {
        if (cands.some(c => c.aliases.length)) stats.skippedAmbiguous++;
        continue;
      }
      stats.matched++;
      const aliases = uniqueAliases(matched.flatMap(c => c.aliases), title);
      if (aliases.length) {
        stats.withAliases++;
        map.set(song.id, aliases);
      }
    }
  }
  return { map, stats };
}

async function probeDivingFish() {
  for (const url of DF_PROBES) {
    try {
      const res = await fetch(url, { method: 'GET', headers: { accept: 'application/json' } });
      if (res.ok) return { available: true, url };
    } catch { /* try the next probe */ }
  }
  return { available: false };
}

async function main() {
  const [ongeki, maiSongs, maiAliases, chuSongs, chuAliases, divingFish] = await Promise.all([
    getJson(URLS.ongeki),
    getJson(URLS.maiSongs),
    getJson(URLS.maiAliases),
    getJson(URLS.chuSongs),
    getJson(URLS.chuAliases),
    probeDivingFish(),
  ]);
  if (!Array.isArray(ongeki)) throw new Error('OTOGE DB catalog is not an array');
  const { map, stats } = mapAliases(
    ongeki,
    readList(maiSongs, 'songs'),
    readList(maiAliases, 'aliases'),
    readList(chuSongs, 'songs'),
    readList(chuAliases, 'aliases'),
  );
  if (existsSync(MANUAL)) mergeManual(map, JSON.parse(readFileSync(MANUAL, 'utf8')));

  const aliases = {};
  for (const id of [...map.keys()].sort()) aliases[id] = map.get(id);
  const sources = ['lxns-maimai', 'lxns-chunithm'];
  if (divingFish.available) sources.push('diving-fish');
  const payload = {
    v: 1,
    generated: new Date().toISOString().slice(0, 10),
    sources,
    songs: Object.keys(aliases).length,
    aliases,
  };
  const json = `${JSON.stringify(payload)}\n`;
  writeFileSync(OUT, json);
  writeFileSync(OUT_SRC, json);
  const bytes = Buffer.byteLength(json);
  console.log(JSON.stringify({
    ...stats,
    songsWithAliases: payload.songs,
    bytes,
    written: [OUT, OUT_SRC],
    sources,
    divingFish: divingFish.available ? divingFish.url : 'no public alias endpoint (skipped)',
    examples: Object.entries(aliases).slice(0, 5).map(([id, a]) => ({ id, aliases: a.slice(0, 5) })),
  }, null, 2));
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) await main();
