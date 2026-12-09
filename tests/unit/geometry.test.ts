import { describe, expect, it } from 'vitest';
import { TILT_PRESET } from '../../src/model/defaults';
import { STYLE_ART_BASE, TILT_PANEL_K, acrylicHoleCenter, artPanelGeometry, fitRect, panRange } from '../../src/render/geometry';

const box = { x: 100, y: 100, w: 600, h: 600 };
const P = { fit: 'cover' as const, zoom: 100, offsetX: 0, offsetY: 0 };

describe('fitRect', () => {
  it('covers and centres by default', () => {
    expect(fitRect(1000, 3000, box, P)).toEqual({ x: 100, y: 100 - 600, w: 600, h: 1800 });
  });
  it('±100 aligns the image edge with the box edge: no gap, top reachable (B2)', () => {
    const top = fitRect(1000, 3000, box, { ...P, offsetY: 100 })!;
    expect(top.y).toBe(box.y);
    const bottom = fitRect(1000, 3000, box, { ...P, offsetY: -100 })!;
    expect(bottom.y + bottom.h).toBe(box.y + box.h);
  });
  it('a square image at 100% cannot be panned into a gap', () => {
    const r = fitRect(800, 800, box, { ...P, offsetX: 100, offsetY: -100 })!;
    expect(r).toEqual({ x: 100, y: 100, w: 600, h: 600 });
    expect(panRange(800, 800, box, P)).toEqual({ x: 0, y: 0 });
    expect(panRange(800, 800, box, { ...P, zoom: 150 }).x).toBe(150);
  });
  it('contain fits inside and pans within the empty space', () => {
    const r = fitRect(3000, 1000, box, { ...P, fit: 'contain' })!;
    expect(r.w).toBe(600);
    expect(r.h).toBe(200);
    const up = fitRect(3000, 1000, box, { ...P, fit: 'contain', offsetY: -100 })!;
    expect(up.y).toBe(box.y);
  });
  it('rejects degenerate sizes', () => {
    expect(fitRect(0, 10, box, P)).toBeNull();
  });
});

describe('artPanelGeometry', () => {
  it('uses the per-style baseline at 0° / 100% (圆角 95%, 亚克力 unchanged)', () => {
    const g = artPanelGeometry('rounded', 0, 100, box, 40);
    expect(g).toMatchObject({ deg: 0, panelW: 570, panelH: 570, corner: 40 });
    const a = artPanelGeometry('acrylic', 0, 100, box, 40);
    expect(a.panelW).toBeCloseTo(600);
    expect(STYLE_ART_BASE).toEqual({ rounded: 0.95, square: 0.95, tilted: 0.98, acrylic: 1 });
  });
  it('auto-shrinks a tilted panel so corners stay inside', () => {
    const g = artPanelGeometry('tilted', -12, 100, box, 40, 724);
    expect(g.panelW).toBeLessThan(600 * TILT_PANEL_K);
    expect(g.corner).toBe(1);
  });
  it('lets the user oversize on purpose (>100%)', () => {
    expect(artPanelGeometry('tilted', 20, 110, box, 40).panelW).toBeCloseTo(660 * TILT_PANEL_K * 0.98);
  });
  it('only the 旋转 style rotates (and sits slightly smaller)', () => {
    expect(artPanelGeometry('rounded', -3, 100, box, 40).deg).toBe(0);
    const t = artPanelGeometry('tilted', TILT_PRESET, 100, box, 40, 724);
    expect(t.deg).toBe(TILT_PRESET);
    expect(t.panelW).toBeCloseTo(600 * TILT_PANEL_K * 0.98);
  });
  it('never rotates square or acrylic', () => {
    expect(artPanelGeometry('square', 20, 100, box, 1).deg).toBe(0);
    expect(artPanelGeometry('acrylic', -30, 100, box, 0).deg).toBe(0);
  });
  it('zoom below 100 shrinks the panel like art size, while zooming in keeps its boundary', () => {
    for (const style of ['rounded', 'square', 'tilted', 'acrylic'] as const) {
      expect(artPanelGeometry(style, -12, 100, box, 40, 724, 75))
        .toEqual(artPanelGeometry(style, -12, 75, box, 40, 724));
      expect(artPanelGeometry(style, -12, 100, box, 40, 724, 150))
        .toEqual(artPanelGeometry(style, -12, 100, box, 40, 724));
    }
  });
  it('hole centre matches the official-proportion probe', () => {
    const h = acrylicHoleCenter(960);
    expect([h.x, h.y]).toEqual([174, 770]);
  });
});
