import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { openApp, savedPath, settle, upload } from './helpers';

test('film changes only the 3D surface, including after reload', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openApp(page, false);
  await upload(page, ['square.png']);
  const preview = () => page.locator('#preview').evaluate(c => (c as HTMLCanvasElement).toDataURL());
  const download = async (button: string) => {
    if (button === '#printSingle') await page.locator('#printOpen').click();
    const pending = page.waitForEvent('download');
    await page.locator(button).click();
    return fs.readFileSync(await savedPath(await pending));
  };
  const original = await preview();
  const print = await download('#printSingle');
  const png = await download('#download');
  await expect(page.locator('.film-options')).toBeHidden();
  await page.locator('#view3d').click();
  await page.waitForFunction(() => window.__badge!.preview3d.info?.frames);
  const stage = page.locator('#m3dStage canvas');
  const shots = new Set<string>();
  for (const finish of ['standard', 'matte', 'gloss', 'holo']) {
    const before = await page.evaluate(() => window.__badge!.preview3d.info!.frames);
    await page.locator(`[data-finish="${finish}"]`).click();
    await page.waitForFunction(n => window.__badge!.preview3d.info!.frames > n, before);
    shots.add((await stage.screenshot()).toString('base64'));
  }
  expect(shots.size).toBe(4);
  await page.locator('#finishStrength').press('End');
  await expect(page.locator('#finishStrength-v')).toHaveText('100%');
  await page.locator('#m3dClose').click();
  await settle(page);
  expect(await preview()).toBe(original);
  expect(png.equals(await download('#download'))).toBe(true);
  expect(print.equals(await download('#printSingle'))).toBe(true);
  await page.reload();
  await page.locator('#view3d').click();
  await expect(page.locator('[data-finish="holo"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#finishStrength')).toHaveValue('100');
});

test('acrylic ignores saved film and preserves individual tin finishes on batch apply', async ({ page }) => {
  await openApp(page, false);
  await upload(page, ['square.png', 'red.png']);
  await page.evaluate(async () => {
    const { store, saveNow } = window.__badge!;
    store.updateItem(store.selected!.id, { style: 'acrylic', finish: 'holo', finishStrength: 90 });
    await saveNow();
  });
  await page.reload();
  await page.locator('#applyAll').click();
  await page.locator('#view3d').click();
  await page.waitForSelector('#modal3d[data-ready]');
  await expect(page.locator('.m3d-film')).toBeHidden();
  await expect(page.locator('.m3d-note')).toBeHidden();
  expect(await page.evaluate(() => window.__badge!.preview3d.input()?.finishStrength)).toBe(0);
  await page.locator('#m3dClose').click();
  await page.locator('[data-style="rounded"]').click();
  await page.locator('#view3d').click();
  await expect(page.locator('[data-finish="holo"]')).toBeVisible();
  await expect(page.locator('[data-finish="holo"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#m3dClose').click();
  await page.locator('#nextItem').click();
  await expect(page.locator('[data-style="acrylic"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.__badge!.store.selected!.settings.finish)).toBe('standard');
});

test('drag on the preview, undo the gesture and fold the gallery', async ({ page }) => {
  await openApp(page, false);
  await upload(page, ['wide.jpg']);
  const canvas = page.locator('#preview');
  const bounds = (await canvas.boundingBox())!;
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 70, y, { steps: 8 });
  await page.mouse.up();
  const offset = () => page.evaluate(() => window.__badge!.store.selected!.settings.offsetX);
  await expect.poll(offset).toBeGreaterThan(0);
  await page.keyboard.press('Control+z');
  await expect.poll(offset).toBe(0);
  await page.locator('#foldGallery').click();
  await expect(page.locator('#gallery')).toBeHidden();
  await page.locator('#foldGallery').click();
  await expect(page.locator('#gallery')).toBeVisible();
});
