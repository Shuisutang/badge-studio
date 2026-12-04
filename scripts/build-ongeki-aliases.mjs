/**
 * Build a compact ongeki alias table and LXNS HD-jacket map from public
 * maimai / CHUNITHM lists.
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
 * the same aliases and jacket. Ongeki-only songs simply get no entry.
 * Jackets prefer maimai (400px) over CHUNITHM (300px) when both match.
 *
 * Manual overrides: src/music/ongeki-aliases.manual.json  { "add": { id: [] }, "remove": { id: [] } }
 *
 * Usage: node scripts/build-ongeki-aliases.mjs
 * Optional: ONGEKI_MISSING_HD=/path/to.json writes the songs with no HD jacket.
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
const IMAGE_NAME = /^[0-9A-Za-z_-]{1,64}\.(?:png|jpe?g|webp)$/;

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

/** Keep in sync with jacketId rules in src/music/lxns.ts. */
export function lxnsJacketId(source, row) {
  let id = row.id;
  if (source === 'maimai' && id > 10000 && id < 100000) id %= 10000;
  if (source === 'chunithm' && Array.isArray(row.difficulties)) {
    const origin = row.difficulties.find(d => d && typeof d === 'object' && Number.isSafeInteger(d.origin_id) && d.origin_id > 0);
    if (origin) id = origin.origin_id;
  }
  return id;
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
    const rec = {
      source,
      id: row.id,
      title: row.title,
      artist: typeof row.artist === 'string' ? row.artist : '',
      aliases: aliases.get(row.id) ?? [],
      jacketId: lxnsJacketId(source, row),
    };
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

/**
 * For each ongeki song that title-matches (and, when needed, artist-matches) a
 * maimai or CHUNITHM work, the list of matched source records.
 */
export function matchCrossovers(ongekiRows, maiSongs, maiAliases, chuSongs, chuAliases) {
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

  const matches = new Map();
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
      matches.set(song.id, { titleLoose: title, matched });
    }
  }
  return { matches, stats };
}

export function mapAliases(ongekiRows, maiSongs, maiAliases, chuSongs, chuAliases) {
  const { matches, stats } = matchCrossovers(ongekiRows, maiSongs, maiAliases, chuSongs, chuAliases);
  const map = new Map();
  for (const [id, { titleLoose, matched }] of matches) {
    const aliases = uniqueAliases(matched.flatMap(c => c.aliases), titleLoose);
    if (aliases.length) {
      stats.withAliases++;
      map.set(id, aliases);
    }
  }
  return { map, stats };
}

/** Prefer maimai 400px over CHUNITHM 300px when both games match. */
export function mapJackets(ongekiRows, maiSongs, maiAliases, chuSongs, chuAliases) {
  const { matches, stats } = matchCrossovers(ongekiRows, maiSongs, maiAliases, chuSongs, chuAliases);
  const map = new Map();
  for (const [id, { matched }] of matches) {
    const mai = matched.find(c => c.source === 'maimai');
    const chu = matched.find(c => c.source === 'chunithm');
    const rec = mai ?? chu;
    if (rec) map.set(id, { game: rec.source, id: rec.jacketId });
  }
  return { map, stats };
}

function isLunatic(row) {
  return String(row?.lunatic ?? '') === '1' || (!!String(row?.lev_lnt ?? '').trim() && !String(row?.lev_mas ?? '').trim());
}

function writeMissingHd(path, ongekiRows, jackets) {
  const songs = [];
  for (const row of ongekiRows) {
    if (!row || typeof row.id !== 'string' || typeof row.title !== 'string') continue;
    if (!IMAGE_NAME.test(String(row.image_url ?? '').trim())) continue;
    if (jackets.has(row.id)) continue;
    const wiki = typeof row.wikiwiki_url === 'string' && row.wikiwiki_url.trim() ? row.wikiwiki_url.trim() : null;
    songs.push({
      id: row.id,
      title: row.title,
      artist: typeof row.artist === 'string' ? row.artist : '',
      version: typeof row.version === 'string' ? row.version : '',
      image_url: String(row.image_url).trim(),
      wikiwiki_url: wiki,
      lunatic: isLunatic(row),
    });
  }
  const values = [...jackets.values()];
  const payload = {
    generated: new Date().toISOString().slice(0, 10),
    totalSongs: ongekiRows.filter(r => r && typeof r.id === 'string' && typeof r.title === 'string' && IMAGE_NAME.test(String(r.image_url ?? '').trim())).length,
    hdSongs: jackets.size,
    hdMaimai: values.filter(j => j.game === 'maimai').length,
    hdChunithm: values.filter(j => j.game === 'chunithm').length,
    missingHdSongs: songs.length,
    songs,
  };
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`);
  return payload;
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
  const maiSongRows = readList(maiSongs, 'songs');
  const maiAliasRows = readList(maiAliases, 'aliases');
  const chuSongRows = readList(chuSongs, 'songs');
  const chuAliasRows = readList(chuAliases, 'aliases');
  const { map, stats } = mapAliases(ongeki, maiSongRows, maiAliasRows, chuSongRows, chuAliasRows);
  const { map: jacketMap } = mapJackets(ongeki, maiSongRows, maiAliasRows, chuSongRows, chuAliasRows);
  if (existsSync(MANUAL)) mergeManual(map, JSON.parse(readFileSync(MANUAL, 'utf8')));

  const aliases = {};
  for (const id of [...map.keys()].sort()) aliases[id] = map.get(id);
  const jackets = {};
  for (const id of [...jacketMap.keys()].sort()) {
    const rec = jacketMap.get(id);
    jackets[id] = [rec.game === 'maimai' ? 'm' : 'c', rec.id];
  }
  const sources = ['lxns-maimai', 'lxns-chunithm'];
  if (divingFish.available) sources.push('diving-fish');
  const payload = {
    v: 2,
    generated: new Date().toISOString().slice(0, 10),
    sources,
    songs: Object.keys(aliases).length,
    hdSongs: Object.keys(jackets).length,
    aliases,
    jackets,
  };
  const json = `${JSON.stringify(payload)}\n`;
  writeFileSync(OUT, json);
  writeFileSync(OUT_SRC, json);
  const bytes = Buffer.byteLength(json);
  const missingPath = process.env.ONGEKI_MISSING_HD;
  const missing = missingPath ? writeMissingHd(missingPath, ongeki, jacketMap) : null;
  console.log(JSON.stringify({
    ...stats,
    songsWithAliases: payload.songs,
    hdSongs: payload.hdSongs,
    hdMaimai: missing ? missing.hdMaimai : [...jacketMap.values()].filter(j => j.game === 'maimai').length,
    hdChunithm: missing ? missing.hdChunithm : [...jacketMap.values()].filter(j => j.game === 'chunithm').length,
    missingHdSongs: missing ? missing.missingHdSongs : ongeki.length - jacketMap.size,
    bytes,
    written: [OUT, OUT_SRC],
    missingHd: missingPath || undefined,
    sources,
    divingFish: divingFish.available ? divingFish.url : 'no public alias endpoint (skipped)',
    examples: Object.entries(aliases).slice(0, 5).map(([id, a]) => ({ id, aliases: a.slice(0, 5) })),
  }, null, 2));
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) await main();
