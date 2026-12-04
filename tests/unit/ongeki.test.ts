import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyOngekiAliases, canonRomaji, fetchOngekiJacket, levelLabel, loadOngekiCatalog, looseText, ongekiJacketUrl, parseOngekiCatalog, searchOngeki, toRomaji } from '../../src/music/ongeki';

const row = (o: Record<string, string>) => ({ date_added: '20200101', lunatic: '', lev_mas: '', lev_mas_i: '', lev_lnt: '', lev_lnt_i: '', version: 'ONGEKI', artist: '', ...o });
const DATA = [
  row({ id: '520100', title: 'ＧＯ！ＧＯ！ラブリズム♥', title_sort: 'GOGOラフリスム', artist: '片霧烈火オンザみんマンション', image_url: '5a9758493362722b.png', lev_mas: '11+', lev_mas_i: '11.8' }),
  row({ id: '601070', title: 'トリドリ⇒モリモリ！Lovely fruits☆', title_sort: 'トリトリモリモリLOVELYFRUITS', artist: '曲：やしきん', image_url: '2dfb6d5d0a411d0c.png', lev_mas: '12', version: 'SUMMER' }),
  row({ id: '950125', title: 'トリドリ⇒モリモリ！Lovely fruits☆', title_sort: 'トリトリモリモリLOVELYFRUITS', artist: '曲：やしきん', image_url: 'ef2d214b5e453e44.png', lunatic: '1', lev_lnt: '14', lev_lnt_i: '14.3' }),
  row({ id: '201370', title: '千本桜', title_sort: 'センホンサクラ', artist: '黒うさP', image_url: 'aaaaaaaaaaaaaaaa.png', lev_mas: '11+' }),
  row({ id: '520110', title: '心象蜃気楼', title_sort: 'シンシヨウシンキロウ', artist: 'Orangestar', image_url: 'bbbbbbbbbbbbbbbb.png', lev_mas: '12' }),
  row({ id: '300410', title: 'Energy Booster ～ 上海紅茶館', title_sort: 'ENERGYBOOSTERシヤンハイコウチヤカン', artist: '激戦の人', image_url: 'cccccccccccccccc.png', lev_mas: '12+' }),
  row({ id: '1', title: 'broken image', image_url: '../x.png' }),
  row({ id: '', title: 'no id', image_url: 'dddddddddddddddd.png' }),
];
const songs = parseOngekiCatalog(DATA);
const ids = (q: string) => searchOngeki(songs, q).map(m => m.song.id);

describe('OTOGE DB ongeki catalog', () => {
  it('keeps valid rows only and labels MAS / LUNATIC levels', () => {
    expect(songs).toHaveLength(6);
    expect(songs.find(s => s.id === '950125')?.lunatic).toBe(true);
    expect(levelLabel(songs[0]!)).toBe('MAS 11+（11.8）');
    expect(levelLabel(songs[2]!)).toBe('LUNATIC 14（14.3）');
    expect(() => parseOngekiCatalog({})).toThrow();
    expect(() => parseOngekiCatalog([null, { id: 'x' }])).toThrow();
  });
  it('builds jacket URLs only from plain file names', () => {
    expect(ongekiJacketUrl('5a9758493362722b.png')).toBe('https://otoge-db.net/ongeki/jacket/5a9758493362722b.png');
    expect(() => ongekiJacketUrl('../x.png')).toThrow();
    expect(() => ongekiJacketUrl('a/b.png')).toThrow();
  });
  it('normalises width, case, kana type, dakuten and symbols', () => {
    expect(looseText('ＧＯ！ＧＯ！ラブリズム♥')).toBe(looseText('go go らふりすむ'));
    expect(looseText('ｶﾞｷﾞ')).toBe('かき');
  });
  it('generates romaji from kana', () => {
    expect(toRomaji('ラブリズム')).toBe('raburizumu');
    expect(toRomaji('しゃ ちょう')).toBe('syatyo' + 'u');
    expect(toRomaji('がっこう')).toBe('gakkou');
    expect(toRomaji('ファイト')).toBe('haito');
    expect(canonRomaji('shinkirou')).toBe(canonRomaji('sinkiroo'));
    expect(canonRomaji('chiisai')).toBe(canonRomaji('tiisai'));
  });
  it('finds songs by title, reading, romaji and artist', () => {
    expect(ids('ラブリズム')[0]).toBe('520100');
    expect(ids('らぶりずむ')[0]).toBe('520100');
    expect(ids('gogo')[0]).toBe('520100');
    expect(ids('ＧＯＧＯ')[0]).toBe('520100');
    expect(ids('rabu')[0]).toBe('520100');
    expect(ids('センホン')[0]).toBe('201370');
    expect(ids('senbonzakura')[0]).toBe('201370');
    expect(ids('shinkirou')[0]).toBe('520110');
    expect(ids('orangestar')[0]).toBe('520110');
    expect(ids('千本')[0]).toBe('201370');
    expect(ids('片霧')[0]).toBe('520100');
    expect(ids('520100')[0]).toBe('520100');
    expect(ids('lovely fruits').sort()).toEqual(['601070', '950125']);
    expect(ids('energy booster 紅茶')[0]).toBe('300410');
  });
  it('lists the regular chart before the LUNATIC copy and tolerates small typos', () => {
    expect(ids('lovely fruits')).toEqual(['601070', '950125']);
    expect(ids('lovly')).toContain('601070');
    expect(ids('senbonsakra')).toContain('201370');
    expect(ids('zzzzzzz')).toEqual([]);
    expect(ids('♥♥')).toEqual([]);
  });
});

describe('catalog cache and failure', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  });
  it('fetches once, caches a slim copy, and falls back to it when the network fails', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(DATA)));
    vi.stubGlobal('fetch', fetchMock);
    const first = await loadOngekiCatalog(true);
    expect(first.songs).toHaveLength(6);
    expect(await loadOngekiCatalog()).toBe(await loadOngekiCatalog());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect([...store.values()][0]!.length).toBeLessThan(JSON.stringify(DATA).length);
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const offline = await loadOngekiCatalog(true); // forced refresh fails → local copy is reported as possibly old
    expect(offline.stale).toBe(true);
    store.set('badge-studio:ongeki-catalog:v1', store.get('badge-studio:ongeki-catalog:v1')!.replace(/"t":\d+/, '"t":1'));
    const stale = await loadOngekiCatalog(true);
    expect(stale).toMatchObject({ stale: true });
    expect(stale.songs).toHaveLength(6);
    fetchMock.mockResolvedValue(new Response(JSON.stringify(DATA)));
    expect((await loadOngekiCatalog(true)).stale).toBe(false);
    fetchMock.mockClear();
    store.set('badge-studio:ongeki-catalog:v1', store.get('badge-studio:ongeki-catalog:v1')!.replace(/"t":\d+/, `"t":${Date.now()}`));
    vi.resetModules();
    const fresh = await import('../../src/music/ongeki');
    expect((await fresh.loadOngekiCatalog()).songs).toHaveLength(6);
    expect(fetchMock).not.toHaveBeenCalled(); // young cache: no request
  });
  it('reports a Chinese error when there is no network and no cache', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(loadOngekiCatalog(true)).rejects.toThrow('无法连接 OTOGE DB');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 503 })));
    await expect(loadOngekiCatalog(true)).rejects.toThrow('503');
  });
  it('gives up after 15 seconds with a retryable Chinese message', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => {
        init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      })));
      const result = loadOngekiCatalog(true).then(() => 'ok', (e: Error) => e.message);
      await vi.advanceTimersByTimeAsync(14_900);
      let settled = false;
      void result.then(() => { settled = true; });
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      expect(await result).toContain('超时');
    } finally { vi.useRealTimers(); }
  });
});

describe('ongeki HD jacket fetch', () => {
  it('uses a mapped LXNS jacket and falls back to OTOGE DB when LXNS fails', async () => {
    const [oshama, senbon] = applyOngekiAliases(parseOngekiCatalog([
      row({ id: '500090', title: 'Oshama Scramble!', artist: 't+pazolite', image_url: 'cccccccccccccccc.png' }),
      row({ id: '201370', title: '千本桜', artist: '黒うさP', image_url: 'aaaaaaaaaaaaaaaa.png' }),
    ]), { aliases: {}, jackets: { '500090': ['m', 363] } }, { add: {}, remove: {} });
    const fetchMock = vi.fn(async (url: string | URL) => {
      const href = String(url);
      if (href === 'https://assets2.lxns.net/maimai/jacket/363.png')
        return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } });
      if (href.includes('otoge-db.net/ongeki/jacket/'))
        return new Response(new Uint8Array([4, 5, 6]), { headers: { 'content-type': 'image/png' } });
      throw new Error(`unexpected ${href}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const hd = await fetchOngekiJacket(oshama!, new AbortController().signal);
    expect(hd.source).toBe('maimai');
    expect(hd.file.size).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockImplementation(async (url: string | URL) => {
      const href = String(url);
      if (href.includes('assets2.lxns.net')) return new Response('nope', { status: 503 });
      if (href.includes('otoge-db.net/ongeki/jacket/'))
        return new Response(new Uint8Array([4, 5, 6]), { headers: { 'content-type': 'image/png' } });
      throw new Error(`unexpected ${href}`);
    });
    const fallback = await fetchOngekiJacket(oshama!, new AbortController().signal);
    expect(fallback.source).toBe('otoge-db');
    expect(fallback.file.size).toBe(3);

    const only = await fetchOngekiJacket(senbon!, new AbortController().signal);
    expect(only.source).toBe('otoge-db');
    expect(fetchMock.mock.calls.some((c: unknown[]) => String(c[0]).includes('assets2.lxns.net') && only.source === 'otoge-db')).toBe(true);
  });

  it('does not fall back when the user cancels an LXNS fetch', async () => {
    const [oshama] = applyOngekiAliases(parseOngekiCatalog([
      row({ id: '500090', title: 'Oshama Scramble!', image_url: 'cccccccccccccccc.png' }),
    ]), { aliases: {}, jackets: { '500090': ['m', 363] } }, { add: {}, remove: {} });
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })));
    const controller = new AbortController();
    const pending = fetchOngekiJacket(oshama!, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
