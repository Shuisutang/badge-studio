import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import { IMG, openApp, pngSize, savedPath, upload } from './helpers';

const row = (o: Record<string, string>) => ({ date_added: '20200101', lunatic: '', lev_mas: '', lev_mas_i: '', lev_lnt: '', lev_lnt_i: '', version: 'ONGEKI', artist: '', ...o });
const DATA = [
  row({ id: '520100', title: 'ＧＯ！ＧＯ！ラブリズム♥', title_sort: 'GOGOラフリスム', artist: '片霧烈火オンザみんマンション', image_url: '5a9758493362722b.png', lev_mas: '11+', lev_mas_i: '11.8' }),
  row({ id: '950125', title: 'トリドリ⇒モリモリ！Lovely fruits☆', title_sort: 'トリトリモリモリLOVELYFRUITS', artist: '曲：やしきん', image_url: 'ef2d214b5e453e44.png', lunatic: '1', lev_lnt: '14', lev_lnt_i: '14.3', version: 'bright MEMORY Act.1' }),
  row({ id: '201370', title: '千本桜', title_sort: 'センホンサクラ', artist: '黒うさP', image_url: 'aaaaaaaaaaaaaaaa.png', lev_mas: '11+', lev_mas_i: '11.9' }),
  row({ id: '520210', title: '怒槌', title_sort: 'イカツチ', artist: '光吉猛修', image_url: 'bbbbbbbbbbbbbbbb.png', lev_mas: '14', lev_mas_i: '14.1' }),
  row({ id: '500090', title: 'Oshama Scramble!', title_sort: 'オシャマスクランブル', artist: 't+pazolite', image_url: 'cccccccccccccccc.png', lev_mas: '13+', lev_mas_i: '13.8' }),
];
const cors = { 'access-control-allow-origin': '*' };

async function mockOngeki(page: Page): Promise<string[]> {
  const requests: string[] = [];
  const image = { body: fs.readFileSync(IMG('art400.jpg')), contentType: 'image/png', headers: cors };
  await page.route('https://otoge-db.net/**', route => {
    requests.push(route.request().url());
    if (route.request().url().endsWith('/music-ex.json')) return route.fulfill({ json: DATA, headers: cors });
    return route.fulfill(image);
  });
  await page.route('https://assets2.lxns.net/**', route => {
    requests.push(route.request().url());
    return route.fulfill(image);
  });
  return requests;
}

test('searching, importing and exporting an ongeki jacket; nothing official loads before the user picks', async ({ page }) => {
  const requests = await mockOngeki(page);
  await openApp(page, false);
  await page.locator('#emptySearchMusic').click();
  await expect(page.locator('#musicStatus')).toContainText('已读取');
  expect(requests).toHaveLength(0); // default tab is the other source; no ongeki traffic yet
  await page.locator('[data-music-game="ongeki"]').click();
  await expect(page.locator('#musicStatus')).toContainText('已读取 5 首音击歌曲');
  expect(requests).toHaveLength(1);
  expect(requests[0]).toBe('https://otoge-db.net/ongeki/data/music-ex.json');
  await expect(page.locator('.music-result')).toHaveCount(0); // no jackets until a query is typed
  await expect(page.locator('#musicNote a[href="https://otoge-db.net/"]')).toBeVisible();
  await expect(page.locator('#musicNote')).toContainText('曲库数据：OTOGE DB');

  await page.locator('#musicQuery').fill('ラブリズム');
  await expect(page.locator('.music-title')).toHaveText('ＧＯ！ＧＯ！ラブリズム♥');
  await expect(page.locator('.music-size')).toHaveText('MAS 11+（11.8）');
  await expect(page.locator('.music-hd')).toHaveText('高清：中二版');
  await page.locator('#musicQuery').fill('gogo');
  await expect(page.locator('.music-title').first()).toHaveText('ＧＯ！ＧＯ！ラブリズム♥');
  await page.locator('#musicQuery').fill('怒锤');
  await expect(page.locator('.music-title')).toHaveText('怒槌');
  await expect(page.locator('.music-alias')).toHaveText('别称：怒锤');
  await expect(page.locator('.music-hd')).toHaveText('高清：舞萌版');
  await page.locator('#musicQuery').fill('牛奶');
  await expect(page.locator('.music-title')).toHaveText('Oshama Scramble!');
  await expect(page.locator('.music-alias')).toHaveText('别称：牛奶');
  await expect(page.locator('.music-hd')).toHaveText('高清：舞萌版');
  await page.locator('#musicQuery').fill('fruits');
  await expect(page.locator('.music-size')).toHaveText('LUNATIC 14（14.3）');
  await expect(page.locator('.music-meta')).toContainText('bright MEMORY Act.1');
  await expect(page.locator('.music-hd')).toHaveText('高清：舞萌版');
  await page.locator('#musicQuery').fill('千本桜');
  await expect(page.locator('.music-title')).toHaveText('千本桜');
  await expect(page.locator('.music-hd')).toHaveCount(0);
  await page.locator('#musicQuery').fill('牛奶');
  await expect(page.locator('.music-art img')).toHaveCount(1);
  await expect.poll(() => page.locator('.music-art img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
  await expect.poll(() => page.locator('.music-art img').getAttribute('src')).toBe('https://assets2.lxns.net/maimai/jacket/363.png');
  await page.getByRole('button', { name: '导入 Oshama Scramble!', exact: true }).click();
  await expect(page.locator('#musicDialog')).not.toBeVisible();
  await expect(page.locator('.filename')).toHaveText('Oshama Scramble!');
  await expect(page.locator('#selection')).toContainText('原图 400×400');
  expect(requests.at(-1)).toBe('https://assets2.lxns.net/maimai/jacket/363.png');
  await expect(page.locator('#toast')).toContainText('舞萌高清曲绘');

  await page.locator('#resolution').selectOption('1200');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
  expect(pngSize(await savedPath(download))).toEqual({ width: 1200, height: 1200 });
  // The editor reads the jacket as a same-origin blob, so the preview canvas can always be read back.
  expect(await page.evaluate(() => { try { (document.getElementById('preview') as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 1, 1); return true; } catch { return false; } })).toBe(true);

  // Persisted work no longer depends on the network, and the catalog is reused from memory on re-open.
  await page.locator('#searchMusic').click();
  await expect(page.locator('#musicStatus')).toContainText('找到 1 首'); // dialog remembers the 音击 tab and query
  const catalogCalls = () => requests.filter(u => u.endsWith('/music-ex.json')).length;
  expect(catalogCalls()).toBe(1);
  await page.locator('[data-music-game="ongeki"]').click();
  await page.locator('[data-music-game="maimai"]').click();
  await page.locator('[data-music-game="ongeki"]').click();
  await expect(page.locator('#musicStatus')).toContainText('找到 1 首');
  expect(catalogCalls()).toBe(1);
  await expect(page.locator('#musicQuery')).toHaveAttribute('placeholder', /罗马字/);
});

test('an ongeki-only song uses the 190px OTOGE DB jacket and shows the low-res import hint', async ({ page }) => {
  const requests = await mockOngeki(page);
  await openApp(page, false);
  await page.locator('#emptySearchMusic').click();
  await page.locator('[data-music-game="ongeki"]').click();
  await expect(page.locator('#musicStatus')).toContainText('已读取 5 首音击歌曲');
  await page.locator('#musicQuery').fill('千本桜');
  await expect(page.locator('.music-title')).toHaveText('千本桜');
  await expect(page.locator('.music-hd')).toHaveCount(0);
  await expect.poll(() => page.locator('.music-art img').getAttribute('src')).toBe('https://otoge-db.net/ongeki/jacket/aaaaaaaaaaaaaaaa.png');
  await page.getByRole('button', { name: '导入 千本桜', exact: true }).click();
  await expect(page.locator('#musicDialog')).not.toBeVisible();
  await expect(page.locator('.filename')).toHaveText('千本桜');
  expect(requests.at(-1)).toBe('https://otoge-db.net/ongeki/jacket/aaaaaaaaaaaaaaaa.png');
  expect(requests.some(u => u.includes('assets2.lxns.net') && u.includes('aaaaaaaaaaaaaaaa'))).toBe(false);
  await expect(page.locator('#toast')).toContainText('可用「替换图片」换成高清图');
});

test('a failed LXNS jacket falls back to the OTOGE DB 190px file', async ({ page }) => {
  const requests = await mockOngeki(page);
  await page.route('https://assets2.lxns.net/maimai/jacket/363.png', route => {
    requests.push(route.request().url());
    return route.fulfill({ status: 503, headers: cors });
  });
  await openApp(page, false);
  await page.locator('#emptySearchMusic').click();
  await page.locator('[data-music-game="ongeki"]').click();
  await page.locator('#musicQuery').fill('牛奶');
  await expect(page.locator('.music-hd')).toHaveText('高清：舞萌版');
  await page.getByRole('button', { name: '导入 Oshama Scramble!', exact: true }).click();
  await expect(page.locator('#musicDialog')).not.toBeVisible();
  await expect(page.locator('.filename')).toHaveText('Oshama Scramble!');
  expect(requests).toContain('https://assets2.lxns.net/maimai/jacket/363.png');
  expect(requests.at(-1)).toBe('https://otoge-db.net/ongeki/jacket/cccccccccccccccc.png');
  await expect(page.locator('#toast')).toContainText('可用「替换图片」换成高清图');
});

test('ongeki failure shows a Chinese message, keeps the studio usable, and retry recovers', async ({ page }) => {
  let fail = true;
  await page.route('https://otoge-db.net/**', route => (fail ? route.abort('failed') : route.fulfill({ json: DATA, headers: cors })));
  await openApp(page, false);
  await upload(page, ['red.png']);
  await page.locator('#searchMusic').click();
  await page.locator('[data-music-game="ongeki"]').click();
  await expect(page.locator('#musicStatus')).toContainText('无法连接 OTOGE DB');
  await expect(page.locator('#musicStatus')).toContainText('也可以直接上传本地图片');
  await expect(page.locator('#musicRetry')).toBeVisible();
  await page.screenshot({ path: 'test-results/ongeki-failure.png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('#musicDialog')).not.toBeVisible();
  await upload(page, ['green.png']); // the rest of the studio still works
  await page.locator('#searchMusic').click();
  fail = false;
  await page.locator('#musicRetry').click();
  await expect(page.locator('#musicStatus')).toContainText('已读取 5 首音击歌曲');
  await expect(page.locator('#musicRetry')).toBeHidden();
});

test('a blocked or failing jacket request leaves the current artwork alone', async ({ page }) => {
  await mockOngeki(page);
  await openApp(page, false);
  await upload(page, ['blue.png']);
  await page.locator('#searchMusic').click();
  await page.locator('[data-music-game="ongeki"]').click();
  await page.locator('#musicQuery').fill('千本桜');
  await expect(page.locator('.music-title')).toHaveText('千本桜');
  await page.route('https://otoge-db.net/ongeki/jacket/**', route => route.fulfill({ status: 503, headers: cors }));
  await page.getByRole('button', { name: '导入 千本桜', exact: true }).click();
  await expect(page.locator('#musicStatus')).toContainText('503');
  await expect(page.locator('.filename')).toHaveText('blue');
});
