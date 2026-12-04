import { describe, expect, it } from 'vitest';
import generated from '../../src/music/ongeki-aliases.json';
import { applyOngekiAliases, parseOngekiCatalog, searchOngeki } from '../../src/music/ongeki';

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
  });
});
