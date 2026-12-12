import type { BadgeItem } from '../model/types';
import type { Store } from '../model/store';
import { ACRYLIC_ART_BASE, ACRYLIC_FACE, BADGE_FACE, DESIGN, artPanelGeometry, panRange, tinRing } from '../render/geometry';
import { ACRYLIC_LIGHT } from '../render/lighting';
import { $ } from './dom';

export function cropRange(it: BadgeItem, ringSize: number) {
  const acrylic = it.settings.style === 'acrylic';
  const face = acrylic ? ACRYLIC_FACE : BADGE_FACE;
  const ring = acrylic ? ACRYLIC_LIGHT.border : tinRing(it.settings.style, ringSize);
  const box = { x: 0, y: 0, w: face.w - 2 * ring, h: face.h - 2 * ring };
  const panel = artPanelGeometry(it.settings.style, it.settings.rotation,
    it.settings.artSize * (acrylic ? ACRYLIC_ART_BASE : 1), box, 0,
    acrylic ? face.w - 8 : face.w, it.settings.zoom);
  return panRange(it.preview.width, it.preview.height,
    { x: 0, y: 0, w: panel.panelW, h: panel.panelH },
    { ...it.settings, zoom: Math.max(100, it.settings.zoom) });
}

export function bindCrop(canvas: HTMLCanvasElement, store: Store, picking: () => boolean) {
  const points = new Map<number, PointerEvent>();
  let origin: PointerEvent | undefined;
  let start = store.selected?.settings;
  let startDistance = 0;
  let changedId: string | null = null;
  let wheelTimer = 0;

  function distance() {
    const [a, b] = points.values();
    return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
  }

  function commit() {
    clearTimeout(wheelTimer);
    const id = changedId;
    changedId = null;
    if (id) store.updateItem(id, {});
  }

  function zoomBy(delta: number, live = false) {
    const item = store.selected;
    if (!item || picking()) return;
    const zoom = Math.max(75, Math.min(180, item.settings.zoom + delta));
    if (zoom === item.settings.zoom) return;
    if (live) changedId = item.id;
    store.updateItem(item.id, { zoom }, live);
    $('cropValue').textContent = zoom + '%';
  }

  $('zoomLess').onclick = () => zoomBy(-5);
  $('zoomMore').onclick = () => zoomBy(5);
  $('cropReset').onclick = () => $('resetCrop').click();
  canvas.addEventListener('dblclick', () => {
    if (!picking()) $('resetCrop').click();
  });
  canvas.addEventListener('wheel', e => {
    if (picking() || e.ctrlKey || points.size || !e.deltaY) return;
    e.preventDefault();
    zoomBy(-Math.sign(e.deltaY) * 3, true);
    clearTimeout(wheelTimer);
    wheelTimer = window.setTimeout(commit, 180);
  }, { passive: false });
  document.addEventListener('pointerdown', () => {
    if (!points.size && changedId) commit();
  }, true);
  document.addEventListener('keydown', () => {
    if (!points.size && changedId) commit();
  }, true);

  canvas.addEventListener('pointerdown', e => {
    if (!store.selected || picking() || e.button !== 0 || points.size >= 2) return;
    canvas.setPointerCapture(e.pointerId);
    points.set(e.pointerId, e);
    origin = e;
    start = store.selected.settings;
    startDistance = distance();
  });
  canvas.addEventListener('pointermove', e => {
    const item = store.selected;
    if (!points.has(e.pointerId) || !item || !start || !origin || picking()) return;
    points.set(e.pointerId, e);
    if (points.size === 2) {
      if (startDistance > 0) zoomBy(Math.round(start.zoom * distance() / startDistance) - item.settings.zoom, true);
      return;
    }
    const range = cropRange(item, store.globals.ring);
    const scale = DESIGN / canvas.getBoundingClientRect().width;
    const dx = (e.clientX - origin.clientX) * scale;
    const dy = (e.clientY - origin.clientY) * scale;
    const angle = start.style === 'tilted' ? start.rotation * Math.PI / 180 : 0;
    const x = dx * Math.cos(angle) + dy * Math.sin(angle);
    const y = dy * Math.cos(angle) - dx * Math.sin(angle);
    const offsetX = range.x > 0.5 ? Math.round(start.offsetX + 100 * x / range.x) : start.offsetX;
    const offsetY = range.y > 0.5 ? Math.round(start.offsetY + 100 * y / range.y) : start.offsetY;
    if (offsetX === item.settings.offsetX && offsetY === item.settings.offsetY) return;
    changedId = item.id;
    store.updateItem(item.id, { offsetX, offsetY }, true);
  });
  function release(e: PointerEvent) {
    if (!points.delete(e.pointerId)) return;
    origin = points.values().next().value;
    start = store.selected?.settings;
    if (!points.size) commit();
  }
  canvas.addEventListener('lostpointercapture', release);
}
