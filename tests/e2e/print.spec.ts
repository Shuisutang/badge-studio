import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { unzipSync } from 'fflate';
import { openApp, upload, savedPath, pngSize } from './helpers';

test('flat artwork has physical dimensions, solid corners and no lighting', async ({ page }) => {
  await openApp(page);
  await upload(page, ['red.png', 'green.png']);
  await page.locator('[data-style="tilted"]').click();
  await page.locator('#printOpen').click();
  await page.locator('#printDpi').selectOption('600');
  await expect(page.locator('#printSize')).toContainText('1512 × 1512');
  const pending = page.waitForEvent('download');
  await page.locator('#printSingle').click();
  const file = await savedPath(await pending);
  expect(pngSize(file)).toEqual({ width: 1512, height: 1512 });
  const bytes = fs.readFileSync(file);
  const density = bytes.indexOf('pHYs');
  expect(bytes.readUInt32BE(density + 4)).toEqual(23622);
  const samples = await page.evaluate(async encoded => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + encoded;
    await image.decode();
    const c = document.createElement('canvas');
    c.width = c.height = image.width;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    return [0, 300, 750, 1100, 1511].map(i => [...ctx.getImageData(i, i, 1, 1).data]);
  }, bytes.toString('base64'));
  expect(samples[0]![3]).toBe(255);
  expect(samples[0]).toEqual(samples[4]);
  expect(samples[1]).toEqual([215, 65, 88, 255]);
  expect(samples[2]).toEqual([240, 90, 113, 255]);
  expect(samples[3]).toEqual(samples[1]);
  await page.locator('#printOpen').click();
  await page.locator('#bleedMm').fill('0');
  await page.locator('#printDpi').selectOption('300');
  const zip = page.waitForEvent('download');
  await page.locator('#printBatch').click();
  const files = unzipSync(fs.readFileSync(await savedPath(await zip)));
  expect(Object.keys(files)).toEqual(['red_印刷图.png', 'green_印刷图.png']);
  expect(Buffer.from(files['red_印刷图.png']!).readUInt32BE(16)).toBe(685);
});

test('undo and redo deletion, then undo a batch edit', async ({ page }) => {
  await openApp(page);
  await upload(page, ['red.png', 'green.png']);
  await page.locator('[data-style="square"]').click();
  await page.locator('#applyAll').click();
  await page.locator('#deleteCurrent').click();
  await page.keyboard.press('Control+z');
  await expect(page.locator('.tile')).toHaveCount(2);
  await page.locator('#redo').click();
  await expect(page.locator('.tile')).toHaveCount(1);
  await page.locator('#undo').click();
  await page.locator('#undo').click();
  await expect(page.locator('.item-style-label').last()).toContainText('圆角');
});

test('stale tabs cannot overwrite newer artwork', async ({ page, context }) => {
  await openApp(page);
  await upload(page, ['red.png']);
  await page.evaluate(() => window.__badge!.saveNow());
  const other = await context.newPage();
  await openApp(other);
  await upload(page, ['green.png']);
  await page.evaluate(() => window.__badge!.saveNow());
  await other.locator('[data-style="square"]').click();
  await expect(other.locator('#saveState')).toContainText('暂停保存');
  await page.reload();
  await expect(page.locator('.tile')).toHaveCount(2);
});

test('mobile export opens the acrylic print preview and downloads a PNG', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, false);
  await upload(page, ['transparent.png']);
  await page.locator('[data-style="acrylic"]').click();
  await page.locator('#mobileExport').click();
  await page.locator('#printOpen').click();
  await expect(page.locator('#printNote')).toContainText('透明边');
  await expect(page.locator('#printSingle')).toBeInViewport();
  const pending = page.waitForEvent('download');
  await page.locator('#printSingle').click();
  expect(pngSize(await savedPath(await pending)).width).toBe(756);
});

test('a committed style survives an immediate reload', async ({ page }) => {
  await openApp(page);
  await upload(page, ['red.png']);
  await page.locator('[data-style="square"]').click();
  await page.reload();
  await expect(page.locator('[data-style="square"]')).toHaveAttribute('aria-pressed', 'true');
});
