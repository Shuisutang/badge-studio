/**
 * O.N.G.E.K.I. song data from OTOGE DB (https://otoge-db.net), a public static JSON catalog.
 * The browser reads it directly (CORS is open); jackets are fetched only after the user picks a song.
 */
import { fetchJacket, jacketUrl, type MusicGame } from './lxns';
import generatedAliases from './ongeki-aliases.json';
import manualAliases from './ongeki-aliases.manual.json';

export interface OngekiSong {
  id: string;
  title: string;
  /** Reading used for sorting; the source strips dakuten, so it is only a loose hint. */
  sort: string;
  artist: string;
  /** Jacket file name on the OTOGE DB jacket path. */
  image: string;
  mas: string;
  masConst: string;
  lnt: string;
  lntConst: string;
  version: string;
  added: string;
  lunatic: boolean;
  aliases: string[];
  /** Precomputed LXNS maimai/CHUNITHM jacket when this title also exists there. */
  hdJacket?: OngekiHdJacket;
}
export interface OngekiHdJacket { game: MusicGame; id: number }
export type OngekiJacketSource = MusicGame | 'otoge-db';
export interface OngekiJacketResult { file: File; source: OngekiJacketSource }
export interface OngekiMatch { song: OngekiSong; rank: number; alias?: string }
export interface OngekiCatalog { songs: OngekiSong[]; stale: boolean }

const BASE = 'https://otoge-db.net/ongeki';
const DATA_URL = `${BASE}/data/music-ex.json`;
const CACHE_KEY = 'badge-studio:ongeki-catalog:v1';
const CACHE_FRESH_MS = 12 * 3600_000;
const TIMEOUT_MS = 15_000;
const IMAGE_NAME = /^[0-9A-Za-z_-]{1,64}\.(?:png|jpe?g|webp)$/;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/* ---------------------------------------------------------------- text normalisation */

const SMALL_KANA: Record<string, string> = { ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お', っ: 'つ', ゃ: 'や', ゅ: 'ゆ', ょ: 'よ', ゎ: 'わ' };

/** Full-width → half-width, katakana → hiragana, case-folded; keeps dakuten. */
function fold(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** Loose form for matching: also drops dakuten, accents, small-kana size, symbols and spaces. */
export function looseText(value: string): string {
  return fold(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u3099\u309a]/g, '')
    .normalize('NFC')
    .replace(/[ぁぃぅぇぉっゃゅょゎ]/g, c => SMALL_KANA[c] ?? c)
    .replace(/[\p{P}\p{Z}\p{S}\p{C}\s]/gu, '');
}

const KANA = (
  'あa いi うu えe おo かka きki くku けke こko さsa しsi すsu せse そso たta ちti つtu てte とto なna にni ぬnu ねne のno ' +
  'はha ひhi ふhu へhe ほho まma みmi むmu めme もmo やya ゆyu よyo らra りri るru れre ろro わwa ゐi ゑe をo んn ' +
  'がga ぎgi ぐgu げge ごgo ざza じzi ずzu ぜze ぞzo だda ぢzi づzu でde どdo ばba びbi ぶbu べbe ぼbo ぱpa ぴpi ぷpu ぺpe ぽpo ゔvu'
).split(' ').reduce<Record<string, string>>((m, p) => { m[p[0]!] = p.slice(1); return m; }, {});
const SMALL_VOWEL: Record<string, string> = { ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o' };
const SMALL_Y: Record<string, string> = { ゃ: 'ya', ゅ: 'yu', ょ: 'yo' };

/** Lightweight kana → Nihon-shiki-style romaji. Kanji are skipped; Latin letters and digits pass through. */
export function toRomaji(value: string): string {
  const text = fold(value);
  let out = '';
  let geminate = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const next = text[i + 1] ?? '';
    if (ch === 'っ') { geminate = true; continue; }
    if (ch === 'ー') { out += out.slice(-1); continue; }
    let syllable = KANA[ch];
    if (syllable !== undefined) {
      const y = SMALL_Y[next];
      const v = SMALL_VOWEL[next];
      if (y && syllable.length === 2 && syllable.endsWith('i')) {
        // きゃ → kya, しゃ → sya, じゃ → zya
        syllable = syllable.slice(0, -1) + y; i++;
      } else if (v) {
        // ふぁ → ha, てぃ → ti, うぃ → wi, ゔぁ → va
        syllable = (syllable.length === 1 ? 'w' : syllable.slice(0, -1)) + v; i++;
      }
      if (geminate && /^[a-z]/.test(syllable) && syllable[0] !== 'n') syllable = syllable[0] + syllable;
      geminate = false;
      out += syllable;
      continue;
    }
    geminate = false;
    if (/[a-z0-9]/.test(ch)) out += ch;
    else if (/[\u0300-\u036f]/.test(ch)) continue;
    else if (/[\u00c0-\u024f]/.test(ch)) out += ch.normalize('NFD')[0] ?? '';
  }
  return out;
}

/** Collapse Hepburn / Kunrei / long-vowel spelling differences so "shi", "si" and "ou"/"o" meet. */
export function canonRomaji(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
    .replace(/sh(?=[aueo])/g, 'sy').replace(/shi/g, 'si').replace(/sy(?=e)/g, 's')
    .replace(/ch(?=[aueo])/g, 'ty').replace(/chi/g, 'ti').replace(/ty(?=e)/g, 't')
    .replace(/tsu/g, 'tu').replace(/dzu/g, 'zu')
    .replace(/j(?=[aueo])/g, 'zy').replace(/ji/g, 'zi')
    .replace(/f/g, 'h').replace(/v/g, 'b')
    .replace(/nn/g, 'n').replace(/wo/g, 'o')
    .replace(/ou|oo/g, 'o').replace(/uu/g, 'u');
}

/** Dakuten-insensitive romaji, for the (dakuten-stripped) title_sort reading. */
function unvoice(romaji: string): string {
  return romaji.replace(/g/g, 'k').replace(/z/g, 's').replace(/d/g, 't').replace(/[bp]/g, 'h');
}

/* ---------------------------------------------------------------- catalog parsing and cache */

interface Keys { title: string; sort: string; artist: string; roma: string; romaLoose: string; all: string }
const keyCache = new WeakMap<OngekiSong, Keys>();
function keysOf(song: OngekiSong): Keys {
  let keys = keyCache.get(song);
  if (!keys) {
    const titleR = canonRomaji(toRomaji(song.title));
    const sortR = canonRomaji(toRomaji(song.sort));
    keys = {
      title: looseText(song.title),
      sort: looseText(song.sort),
      artist: looseText(song.artist),
      roma: titleR + '|' + sortR,
      romaLoose: unvoice(titleR) + '|' + unvoice(sortR),
      all: '',
    };
    keys.all = `${keys.title}|${keys.sort}|${keys.artist}|${keys.roma}|${song.id}|${song.aliases.map(looseText).join('|')}`;
    keyCache.set(song, keys);
  }
  return keys;
}

export function parseOngekiCatalog(data: unknown): OngekiSong[] {
  if (!Array.isArray(data)) throw new Error('OTOGE DB 曲库格式有变化，请稍后重试');
  const songs: OngekiSong[] = [];
  const seen = new Set<string>();
  for (const row of data as unknown[]) {
    if (!isRecord(row)) continue;
    const id = str(row.id);
    const title = str(row.title);
    const image = str(row.image_url);
    if (!id || !title || !IMAGE_NAME.test(image) || seen.has(id)) continue;
    seen.add(id);
    songs.push({
      id, title, image,
      sort: str(row.title_sort),
      artist: str(row.artist),
      mas: str(row.lev_mas),
      masConst: str(row.lev_mas_i),
      lnt: str(row.lev_lnt),
      lntConst: str(row.lev_lnt_i),
      version: str(row.version),
      added: str(row.date_added),
      lunatic: str(row.lunatic) === '1' || (!!str(row.lev_lnt) && !str(row.lev_mas)),
      aliases: [],
    });
  }
  if (!songs.length) throw new Error('OTOGE DB 曲库暂时为空，请稍后重试');
  return songs;
}

interface CacheEntry { v: 1; t: number; songs: OngekiSong[] }

function readCache(): CacheEntry | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const entry = JSON.parse(raw) as unknown;
    if (!isRecord(entry) || entry.v !== 1 || typeof entry.t !== 'number' || !Array.isArray(entry.songs)) return null;
    const songs = parseOngekiCatalog((entry.songs as OngekiSong[]).map(s => ({
      id: s.id, title: s.title, image_url: s.image, title_sort: s.sort, artist: s.artist, lev_mas: s.mas, lev_mas_i: s.masConst,
      lev_lnt: s.lnt, lev_lnt_i: s.lntConst, version: s.version, date_added: s.added, lunatic: s.lunatic ? '1' : '',
    })));
    return { v: 1, t: entry.t, songs };
  } catch { return null; }
}

function writeCache(songs: OngekiSong[]): void {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ v: 1, t: Date.now(), songs })); } catch { /* quota or private mode: memory cache only */ }
}

async function fetchWithTimeout<T>(url: string, read: (r: Response) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(abort, TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error(`OTOGE DB 暂时无法访问（${response.status}）`);
    return await read(response);
  } catch (error) {
    if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
    if (controller.signal.aborted) throw new Error('连接 OTOGE DB 超时（15 秒），国内网络有时较慢，请重试');
    if (error instanceof TypeError) throw new Error('无法连接 OTOGE DB，请检查网络（国内可能需要稍等或换网络）后重试');
    if (error instanceof SyntaxError) throw new Error('OTOGE DB 曲库格式有变化，请稍后重试');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

let memory: Promise<OngekiCatalog> | null = null;

/**
 * Memory cache per page, plus a localStorage copy of a slim projection (~0.3 MB instead of 1.7 MB).
 * A copy younger than 12 h is used without a request; an older one is a fallback when the network fails.
 */
export function loadOngekiCatalog(refresh = false): Promise<OngekiCatalog> {
  if (refresh) memory = null;
  if (!memory) {
    const cached = refresh ? null : readCache();
    const pending: Promise<OngekiCatalog> = cached && Date.now() - cached.t < CACHE_FRESH_MS
      ? Promise.resolve({ songs: applyOngekiAliases(cached.songs), stale: false })
      : fetchWithTimeout(DATA_URL, async r => parseOngekiCatalog(await r.json() as unknown))
        .then(songs => { writeCache(songs); return { songs: applyOngekiAliases(songs), stale: false }; })
        .catch((error: unknown) => {
          const fallback = cached ?? readCache();
          if (fallback) return { songs: applyOngekiAliases(fallback.songs), stale: true };
          throw error;
        });
    memory = pending;
    void pending.catch(() => { if (memory === pending) memory = null; });
  }
  return memory;
}


/* ---------------------------------------------------------------- aliases (built at compile time from public LXNS lists) */

export interface OngekiAliasBank {
  aliases?: Record<string, string[]>;
  jackets?: Record<string, unknown>;
  add?: Record<string, string[]>;
  remove?: Record<string, string[]>;
}

export function parseOngekiHdJacket(raw: unknown): OngekiHdJacket | undefined {
  if (Array.isArray(raw) && (raw[0] === 'm' || raw[0] === 'c' || raw[0] === 'maimai' || raw[0] === 'chunithm') && typeof raw[1] === 'number' && Number.isSafeInteger(raw[1]) && raw[1] > 0)
    return { game: raw[0] === 'c' || raw[0] === 'chunithm' ? 'chunithm' : 'maimai', id: raw[1] };
  if (isRecord(raw) && (raw.game === 'maimai' || raw.game === 'chunithm' || raw.game === 'm' || raw.game === 'c') && typeof raw.id === 'number' && Number.isSafeInteger(raw.id) && raw.id > 0)
    return { game: raw.game === 'chunithm' || raw.game === 'c' ? 'chunithm' : 'maimai', id: raw.id };
}

export function ongekiHdLabel(hd: OngekiHdJacket): string {
  return hd.game === 'maimai' ? '高清：舞萌版' : '高清：中二版';
}

export function ongekiHdJacketUrl(hd: OngekiHdJacket): string {
  return jacketUrl(hd.game, hd.id);
}

function uniqued(values: string[], titleLoose = ''): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const text = raw.trim();
    const key = looseText(text);
    if (!key || key === titleLoose || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

/** Attach prebuilt + hand-maintained aliases. Safe to call more than once. Does not fetch anything. */
export function applyOngekiAliases(
  songs: OngekiSong[],
  generated: OngekiAliasBank = generatedAliases,
  manual: OngekiAliasBank = manualAliases,
): OngekiSong[] {
  const map = new Map<string, string[]>();
  const bank = generated.aliases ?? generated.add ?? {};
  for (const [id, list] of Object.entries(bank)) if (Array.isArray(list)) map.set(id, uniqued(list));
  for (const [id, list] of Object.entries(manual.add ?? {})) if (Array.isArray(list)) map.set(id, uniqued([...(map.get(id) ?? []), ...list]));
  for (const [id, list] of Object.entries(manual.remove ?? {})) {
    if (!Array.isArray(list)) continue;
    const drop = new Set(list.map(looseText));
    const cur = map.get(id);
    if (!cur) continue;
    const next = cur.filter(a => !drop.has(looseText(a)));
    if (next.length) map.set(id, next); else map.delete(id);
  }
  const jackets = new Map<string, OngekiHdJacket>();
  for (const [id, raw] of Object.entries(generated.jackets ?? {})) {
    const hd = parseOngekiHdJacket(raw);
    if (hd) jackets.set(id, hd);
  }
  for (const song of songs) {
    song.aliases = map.get(song.id) ?? [];
    song.hdJacket = jackets.get(song.id);
  }
  return songs;
}

/* ---------------------------------------------------------------- search */

/** True when `needle` occurs in `haystack` with at most `k` insertions, deletions or substitutions (Sellers). */
function approxIncludes(haystack: string, needle: string, k: number): boolean {
  const m = needle.length;
  let column = Array.from({ length: m + 1 }, (_, i) => i);
  for (const c of haystack) {
    const next = [0];
    for (let i = 1; i <= m; i++) next[i] = Math.min(column[i]! + 1, next[i - 1]! + 1, column[i - 1]! + (needle[i - 1] === c ? 0 : 1));
    column = next;
    if (column[m]! <= k) return true;
  }
  return false;
}

/**
 * Ranks: 0 exact alias · 1 alias prefix · 2 alias contains · 3 ID · 4 title exact ·
 * 5 title prefix · 6 title contains · 7 reading · 7.5 romaji prefix · 8 romaji contains ·
 * 9 artist · 10 romaji ignoring dakuten · 11 every word · 12 one or two typos.
 */
export function searchOngeki(songs: readonly OngekiSong[], query: string): OngekiMatch[] {
  const q = looseText(query);
  if (!q) return [];
  const ascii = /^[\x20-\x7e\u0300-\u036f\u00c0-\u024f\u2018\u2019]+$/.test(query.normalize('NFKC'));
  const r = ascii ? canonRomaji(query) : '';
  const words = query.normalize('NFKC').split(/\s+/).map(looseText).filter(Boolean);
  const wordRomaji = ascii ? query.normalize('NFKC').split(/\s+/).map(canonRomaji).filter(Boolean) : [];
  const exact: OngekiMatch[] = [];
  const fuzzy: OngekiMatch[] = [];
  for (const song of songs) {
    const k = keysOf(song);
    const aliasExact = song.aliases.find(a => looseText(a) === q);
    const aliasPrefix = aliasExact ? undefined : song.aliases.find(a => looseText(a).startsWith(q));
    const aliasContains = aliasExact || aliasPrefix ? undefined : song.aliases.find(a => looseText(a).includes(q));
    const alias = aliasExact ?? aliasPrefix ?? aliasContains;
    let rank = -1;
    if (aliasExact) rank = 0;
    else if (aliasPrefix) rank = 1;
    else if (aliasContains) rank = 2;
    else if (song.id === query.trim()) rank = 3;
    else if (k.title === q) rank = 4;
    else if (k.title.startsWith(q)) rank = 5;
    else if (k.title.includes(q)) rank = 6;
    else if (k.sort.includes(q)) rank = 7;
    else if (r.length >= 2 && k.roma.split('|').some(part => part.startsWith(r))) rank = 7.5;
    else if (r.length >= 2 && k.roma.includes(r)) rank = 8;
    else if (k.artist.includes(q)) rank = 9;
    else if (r.length >= 3 && k.romaLoose.includes(unvoice(r))) rank = 10;
    if (rank >= 0) { exact.push({ song, rank, alias }); continue; }
    if (words.length > 1 && words.every((w, i) => k.all.includes(w) || (wordRomaji[i] ? k.roma.includes(wordRomaji[i]!) : false))) fuzzy.push({ song, rank: 11, alias });
  }
  let out = exact.concat(fuzzy);
  const needle = ascii ? r : q;
  if (!out.length && needle.length >= 4) {
    const k = needle.length > 9 ? 2 : 1;
    for (const song of songs) {
      const keys = keysOf(song);
      const stacks = ascii ? [keys.title, keys.roma.split('|')[0]!, keys.roma.split('|')[1]!] : [keys.title, keys.sort];
      if (stacks.some(h => h && approxIncludes(h, needle, k))) out.push({ song, rank: 12 });
    }
  }
  out = out.sort((a, b) => a.rank - b.rank || Number(a.song.lunatic) - Number(b.song.lunatic) || b.song.added.localeCompare(a.song.added) || a.song.id.localeCompare(b.song.id));
  return out;
}

/** "MAS 11+ (11.8) · LUNATIC 14 (14.3)" — whichever of the two exists. */
export function levelLabel(song: OngekiSong): string {
  const part = (name: string, level: string, c: string) => `${name} ${level}${c ? `（${c}）` : ''}`;
  const parts: string[] = [];
  if (song.mas) parts.push(part('MAS', song.mas, song.masConst));
  if (song.lnt) parts.push(part('LUNATIC', song.lnt, song.lntConst));
  return parts.join(' · ') || '难度未收录';
}

/* ---------------------------------------------------------------- jackets */

export function ongekiJacketUrl(image: string): string {
  if (!IMAGE_NAME.test(image)) throw new Error('无效的曲绘文件名');
  return `${BASE}/jacket/${image}`;
}

function jacketFile(song: OngekiSong, blob: Blob): File {
  if (!blob.type.startsWith('image/')) throw new Error('这首歌暂时没有可用曲绘，请换一首试试');
  if (blob.size > 12 * 1024 * 1024) throw new Error('资源过大，请改用本地图片');
  const name = song.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim() || song.id;
  return new File([blob], `${name}.png`, { type: blob.type });
}

/**
 * Prefer a precomputed LXNS maimai (400) / CHUNITHM (300) jacket when one exists;
 * fall back to the OTOGE DB 190px file if there is no mapping or the LXNS fetch fails.
 * The editor only ever sees a same-origin blob, so exports stay untainted.
 * Official / catalog jackets are fetched only when the user picks a song.
 */
export async function fetchOngekiJacket(song: OngekiSong, signal: AbortSignal): Promise<OngekiJacketResult> {
  if (song.hdJacket) {
    try {
      const file = await fetchJacket(song.hdJacket.game, {
        id: song.hdJacket.id,
        title: song.title,
        artist: song.artist,
        aliases: [],
        jacketId: song.hdJacket.id,
      }, signal);
      return { file, source: song.hdJacket.game };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
    }
  }
  const blob = await fetchWithTimeout(ongekiJacketUrl(song.image), r => r.blob(), signal);
  return { file: jacketFile(song, blob), source: 'otoge-db' };
}
