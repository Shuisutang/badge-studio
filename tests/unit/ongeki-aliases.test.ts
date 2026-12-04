import { describe, expect, it } from 'vitest';
// @ts-expect-error the build script is untyped ESM that Vitest can import directly
import { mapJackets } from '../../scripts/build-ongeki-aliases.mjs';
import generated from '../../src/music/ongeki-aliases.json';
import { applyOngekiAliases, parseOngekiCatalog, parseOngekiHdJacket, searchOngeki } from '../../src/music/ongeki';

const row = (o: Record<string, string>) => ({ date_added: '20200101', lunatic: '', lev_mas: '12', lev_mas_i: '', lev_lnt: '', lev_lnt_i: '', version: 'ONGEKI', artist: '', image_url: 'aaaaaaaaaaaaaaaa.png', ...o });

describe('ongeki Chinese aliases', () => {
  it('ranks an exact alias first and reports which alias matched', () => {
    const songs = parseOngekiCatalog([
      row({ id: '1', title: 'Oshama Scramble!', artist: 't+pazolite' }),
      row({ id: '2', title: '怒槌', artist: '光吉猛修' }),
      row({ id: '3', title: 'exclusive', artist: 'nobody' }),
    ]);
    applyOngekiAliases(songs, { aliases: { 1: ['牛奶', '猫抓板'], 2: ['怒锤'] } }, { add: {}, remove: {} });
    expect(songs[2]!.aliases).toEqual([]);
    const milk = searchOngeki(songs, '牛奶');
    expect(milk[0]).toMatchObject({ song: { id: '1' }, alias: '牛奶', rank: 0 });
    expect(searchOngeki(songs, '怒锤')[0]).toMatchObject({ song: { id: '2' }, alias: '怒锤', rank: 0 });
    expect(searchOngeki(songs, '猫抓')[0]).toMatchObject({ song: { id: '1' }, alias: '猫抓板', rank: 1 });
    expect(searchOngeki(songs, '抓板')[0]).toMatchObject({ song: { id: '1' }, alias: '猫抓板', rank: 2 });
    expect(searchOngeki(songs, 'Oshama')[0]?.alias).toBeUndefined();
    expect(searchOngeki(songs, 'exclusive')).toHaveLength(1);
  });

  it('merges the hand-maintained add/remove hook', () => {
    const songs = parseOngekiCatalog([row({ id: '1', title: 'Oshama Scramble!' })]);
    applyOngekiAliases(songs, { aliases: { 1: ['牛奶', '坏别称'] } }, { add: { 1: ['手写'] }, remove: { 1: ['坏别称'] } });
    expect(songs[0]!.aliases).toEqual(['牛奶', '手写']);
    expect(searchOngeki(songs, '手写')[0]?.song.id).toBe('1');
    expect(searchOngeki(songs, '坏别称')).toEqual([]);
  });

  it('applies the generated LXNS table to well-known crossover songs and keeps ambiguous titles apart', () => {
    const songs = applyOngekiAliases(parseOngekiCatalog([
      row({ id: '520210', title: '怒槌', artist: '光吉猛修' }),
      row({ id: '500090', title: 'Oshama Scramble!', artist: 't+pazolite' }),
      row({ id: '520110', title: '心象蜃気楼', artist: 'Orangestar' }),
      row({ id: '601175', title: 'Singularity', artist: 'technoplanet' }),
      row({ id: '400330', title: 'Singularity', artist: 'ETIA.「Arcaea」' }),
      row({ id: '400760', title: 'Singularity', artist: 'SEGA SOUND STAFF「セガNET麻雀 MJ」' }),
    ]));
    expect(searchOngeki(songs, '怒锤')[0]?.song.id).toBe('520210');
    expect(searchOngeki(songs, '牛奶')[0]?.song.id).toBe('500090');
    expect(searchOngeki(songs, '心象蜃气楼')[0]?.song.id).toBe('520110');
    const singularity = searchOngeki(songs, '奇点');
    expect(singularity.map(m => m.song.id)).toEqual(['601175']);
    expect(generated.sources).toEqual(['lxns-maimai', 'lxns-chunithm']);
    expect(generated.songs).toBeGreaterThan(400);
    expect(generated.hdSongs).toBeGreaterThan(500);
    expect(generated.jackets['500090']).toEqual(['m', 363]);
    expect(generated.jackets['520210']).toEqual(['m', 779]);
    expect(generated.jackets['520100']).toEqual(['c', 79]);
    expect(generated.jackets['201370' as keyof typeof generated.jackets]).toBeUndefined();
    expect(generated.jackets['601175']).toEqual(['c', 2485]);
    expect(generated.jackets['400330' as keyof typeof generated.jackets]).toBeUndefined();
  });

  it('attaches a precomputed HD jacket and parses compact entries', () => {
    expect(parseOngekiHdJacket(['m', 363])).toEqual({ game: 'maimai', id: 363 });
    expect(parseOngekiHdJacket(['c', 79])).toEqual({ game: 'chunithm', id: 79 });
    expect(parseOngekiHdJacket({ game: 'maimai', id: 1 })).toEqual({ game: 'maimai', id: 1 });
    expect(parseOngekiHdJacket(['x', 1])).toBeUndefined();
    const songs = applyOngekiAliases(parseOngekiCatalog([
      row({ id: '500090', title: 'Oshama Scramble!', artist: 't+pazolite' }),
      row({ id: '201370', title: '千本桜', artist: '黒うさP' }),
    ]), { aliases: {}, jackets: { '500090': ['m', 363] } }, { add: {}, remove: {} });
    expect(songs[0]!.hdJacket).toEqual({ game: 'maimai', id: 363 });
    expect(songs[1]!.hdJacket).toBeUndefined();
  });
});

describe('LXNS jacket mapping', () => {
  it('prefers maimai over CHUNITHM and uses artist to split shared titles', () => {
    const ongeki = [
      { id: '500090', title: 'Oshama Scramble!', artist: 't+pazolite', image_url: 'cccccccccccccccc.png' },
      { id: '601175', title: 'Singularity', artist: 'technoplanet', image_url: 'dddddddddddddddd.png' },
      { id: '400330', title: 'Singularity', artist: 'ETIA.「Arcaea」', image_url: 'eeeeeeeeeeeeeeee.png' },
      { id: '9', title: 'exclusive', artist: 'nobody', image_url: 'ffffffffffffffff.png' },
    ];
    const { map } = mapJackets(
      ongeki,
      [{ id: 363, title: 'Oshama Scramble!', artist: 't+pazolite' }, { id: 100363, title: 'Oshama Scramble!', artist: 't+pazolite' }],
      [],
      [
        { id: 333, title: 'Oshama Scramble!', artist: 't+pazolite' },
        { id: 2485, title: 'Singularity', artist: 'technoplanet' },
      ],
      [],
    );
    expect(map.get('500090')).toEqual({ game: 'maimai', id: 363 });
    expect(map.get('601175')).toEqual({ game: 'chunithm', id: 2485 });
    expect(map.has('400330')).toBe(false);
    expect(map.has('9')).toBe(false);
  });
});
