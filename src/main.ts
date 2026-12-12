import './styles.css';
import { bindCrop } from './ui/crop';
import { initPrint } from './ui/print';
import { EditHistory } from './model/history';
import { automaticTint, rgbToHex } from './color/color';
import { download, exportSheet, exportSingle, exportZip, ZIP_NAME } from './export/export';
import { decodeForEditing, decodeLogo } from './image/load';
import { baseName, isLowRes, looksLikeImage } from './image/sizing';
import { DEFAULT_GLOBALS } from './model/defaults';
import { makeItemSettings, newId, Store, type Change } from './model/store';
import type { BadgeItem, ItemSettings } from './model/types';
import * as autosave from './persist/autosave';
import { renderBadge } from './render/render';
import { Controls } from './ui/controls';
import { demoArtwork } from './ui/demo';
import { $, setBusy, toast } from './ui/dom';
import { Gallery } from './ui/gallery';
import { initSettingsSheet } from './ui/sheet';
import { Preview3D } from './ui/preview3d';
import { MusicSearch } from './ui/musicSearch';
import { Eyedropper } from './ui/eyedropper';
import { SheetLayoutControl } from './ui/sheetLayout';

const store = new Store();
const controls = new Controls(store);
const gallery = new Gallery(store, removeItem);
const preview3d = new Preview3D(store);
const previewCanvas = $<HTMLCanvasElement>('preview');
const previewCtx = previewCanvas.getContext('2d')!;
const eyedropper = new Eyedropper(previewCanvas, () => store.selected, () => paintNow());
controls.attachEyedropper(eyedropper);
bindCrop(previewCanvas, store, () => eyedropper.active);
$('foldGallery').onclick = () => {
  const folded = document.querySelector('.workspace')!.classList.toggle('folded');
  $('foldGallery').setAttribute('aria-expanded', String(!folded));
  $('foldGallery').textContent = folded ? '展开陈列' : '收起陈列';
};
const sheetLayoutUi = new SheetLayoutControl(store);

// ---------- preview ----------
let previewFrame = 0;
function schedulePreview(): void {
  if (!previewFrame) previewFrame = requestAnimationFrame(paintPreview);
}
function paintPreview(): void {
  previewFrame = 0;
  const it = store.selected;
  if (!it) {
    previewCtx.clearRect(0, 0, 960, 960);
    return;
  }
  if (eyedropper.active) {
    eyedropper.paintFlat(previewCtx, 960);
    return;
  }
  renderBadge(previewCtx, { src: it.preview, settings: it.settings, colors: it.colors, globals: store.globals, mark: store.mark }, 960);
}
/** For tests and debugging: paint synchronously. */
function paintNow(): void {
  if (previewFrame) cancelAnimationFrame(previewFrame);
  paintPreview();
}

function syncHeader(): void {
  const it = store.selected;
  const n = store.items.length;
  $('selection').textContent = it
    ? `${it.name} · ${store.selectedIndex + 1} / ${n}${it.isDemo ? ' · 上传自己的图片开始制作' : ` · 原图 ${it.naturalWidth}×${it.naturalHeight}`}`
    : '上传图片，开始制作样机';
  const hasArtwork = !!it;
  document.querySelector<HTMLElement>('.side')!.hidden = !it;
  document.querySelector('.layout')!.classList.toggle('is-empty', !it);
  $('previewEmpty').hidden = !!it;
  previewCanvas.hidden = !it;
  $('previewActions').hidden = !it;
  $('cropBar').hidden = !it;
  $('foldGallery').hidden = !it;
  $('gallery').classList.toggle('single', n < 2);
  $('gallery').hidden = !it;
  $('view3d').hidden = !it;
  $('prevItem').hidden = $('nextItem').hidden = n < 2;
  $('uploadLabel').textContent = hasArtwork ? '替换图片' : '上传图片';
  $('uploadIcon').textContent = hasArtwork ? '↻' : '＋';
  $('uploadHint').textContent = hasArtwork ? '替换当前选中的图片，保留款式设置' : '支持多张图片，也可以拖入或粘贴';
  $('drop').setAttribute('aria-controls', hasArtwork ? 'replacementFile' : 'files');
  $('addImages').hidden = !hasArtwork;
  document.querySelector('.upload-panel')!.classList.toggle('has-artwork', hasArtwork);
  document.querySelector('.workspace')!.classList.toggle('is-empty', !it);
  const low = $('lowRes');
  const res = store.globals.resolution;
  const isLow = !!it && !it.isDemo && isLowRes(it.naturalWidth, it.naturalHeight, res);
  low.hidden = !isLow;
  if (isLow) low.textContent = `⚠ 原图较小，导出 ${res}px 可能偏糊`;
  const inSheet = store.exportItems.length;
  $('toggleAllExport').textContent = n && inSheet === n ? '全部移出拼图' : '全部加入拼图';
  $('sheet').textContent = `▦ 导出展示拼图${n > 1 ? `（${inSheet}）` : ''}`;
  for (const id of ['view3d', 'printOpen', 'download', 'sheet', 'zipAll', 'moveLeft', 'moveRight', 'clearAll', 'prevItem', 'nextItem', 'deleteCurrent', 'toggleAllExport'])
    ($(id) as HTMLButtonElement).disabled = !it;
  ($('prevItem') as HTMLButtonElement).disabled = n < 2;
  ($('nextItem') as HTMLButtonElement).disabled = n < 2;
  ($('moveLeft') as HTMLButtonElement).disabled = !it || store.selectedIndex <= 0;
  ($('moveRight') as HTMLButtonElement).disabled = !it || store.selectedIndex >= n - 1;
}

store.subscribe((c: Change) => {
  switch (c.kind) {
    case 'item':
      if (c.id === store.selected?.id) {
        if (!c.live) controls.syncItem();
        schedulePreview();
      }
      if (!c.live) {
        gallery.schedule();
        syncHeader();
      }
      break;
    case 'globals':
      gallery.setBackground(store.globals.bg);
      controls.syncGlobals();
      if (store.selected) controls.syncItem();
      schedulePreview();
      if (!c.live) {
        gallery.bumpGlobals();
        gallery.schedule();
      }
      syncHeader();
      break;
    case 'mark':
      gallery.bumpMark();
      gallery.schedule();
      controls.syncGlobals();
      schedulePreview();
      break;
    case 'list':
      gallery.sync();
      controls.syncItem();
      schedulePreview();
      syncHeader();
      break;
    case 'selection':
      gallery.syncSelection();
      controls.syncItem();
      schedulePreview();
      syncHeader();
      break;
  }
  if (!('live' in c && c.live)) {
    if (!restoring && !history.applying) history.record(c.kind === 'selection');
    if (!history.applying) scheduleSave();
    sheetLayoutUi.schedule();
  }
});

// ---------- loading ----------
function newItem(name: string, blob: Blob | null, decoded: Awaited<ReturnType<typeof decodeForEditing>>, settings?: ItemSettings, id?: string): BadgeItem {
  return {
    id: id ?? newId(),
    name,
    isDemo: false,
    naturalWidth: decoded.naturalWidth,
    naturalHeight: decoded.naturalHeight,
    blob,
    preview: decoded.preview,
    thumb: decoded.thumb,
    colors: decoded.colors,
    settings: settings ?? makeItemSettings({ overlayCustom: rgbToHex(automaticTint(decoded.colors)) }),
    version: 0,
  };
}

let loading = false;
async function loadFiles(list: Iterable<File>): Promise<void> {
  const files = Array.from(list);
  const images = files.filter(looksLikeImage);
  const skipped = files.length - images.length;
  if (!images.length) {
    if (skipped) toast('没有可用的图片文件（支持 JPG / PNG / WebP / GIF）');
    return;
  }
  if (loading || locked) {
    toast('上一批还在读取，请稍等');
    return;
  }
  loading = true;
  const failed: string[] = [];
  const loaded: BadgeItem[] = [];
  let firstBatch = true;
  const flush = () => {
    if (!loaded.length) return;
    store.add(loaded.splice(0), firstBatch);
    firstBatch = false;
  };
  try {
    for (let i = 0; i < images.length; i++) {
      const f = images[i]!;
      setBusy(`正在读取 ${i + 1} / ${images.length}…`);
      try {
        const decoded = await decodeForEditing(f);
        loaded.push(newItem(baseName(f.name), f, decoded));
      } catch {
        failed.push(f.name);
      }
      // Add in batches so a big drop shows progress instead of a frozen page.
      if (loaded.length >= 8) flush();
    }
    flush();
  } finally {
    setBusy(null);
    loading = false;
  }
  const msgs: string[] = [];
  if (failed.length) msgs.push(`${failed.length} 个文件无法读取：${failed.slice(0, 3).join('、')}${failed.length > 3 ? ' 等' : ''}`);
  if (skipped) msgs.push(`跳过 ${skipped} 个非图片文件`);
  if (msgs.length) toast(msgs.join('；'), 5000);
}

function removeItem(id: string): void {
  store.remove(id);
  if (!store.selected) $('emptyUpload').focus();
}

$<HTMLInputElement>('files').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  if (input.files) void loadFiles(input.files).finally(() => (input.value = ''));
});

$('emptyUpload').addEventListener('click', () => $<HTMLInputElement>('files').click());
$('addImages').addEventListener('click', () => $<HTMLInputElement>('files').click());
$('loadDemo').addEventListener('click', addDemo);

new MusicSearch(async (file, signal) => {
  if (loading || locked) throw new Error('还有图片正在读取，请稍等');
  loading = true;
  setBusy('正在导入曲绘…');
  try {
    const decoded = await decodeForEditing(file);
    if (signal.aborted) {
      for (const drawable of [decoded.preview, decoded.thumb])
        if (drawable.source instanceof ImageBitmap) drawable.source.close();
      signal.throwIfAborted();
    }
    store.add([newItem(baseName(file.name), file, decoded)], true);
  } finally {
    loading = false;
    setBusy(null);
  }
});

let replacementTarget: string | null = null;
$('drop').addEventListener('click', () => {
  const it = store.selected;
  if (it) {
    replacementTarget = it.id;
    $<HTMLInputElement>('replacementFile').click();
  } else {
    $<HTMLInputElement>('files').click();
  }
});
$('replacementFile').addEventListener('cancel', () => (replacementTarget = null));
$<HTMLInputElement>('replacementFile').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  const id = replacementTarget ?? store.selected?.id;
  replacementTarget = null;
  if (!file || !id) { input.value = ''; return; }
  void replaceImage(file, id).finally(() => (input.value = ''));
});

async function replaceImage(file: File, id: string): Promise<void> {
  if (loading || locked) { toast('上一张图片还在读取，请稍等'); return; }
  if (!looksLikeImage(file)) { toast('请选择 JPG / PNG / WebP / GIF 图片'); return; }
  loading = true;
  setBusy('正在更换图片…');
  try {
    const decoded = await decodeForEditing(file);
    store.replace(id, newItem(baseName(file.name), file, decoded));
  } catch {
    toast('图片无法读取，已保留原来的图片');
  } finally {
    loading = false;
    setBusy(null);
  }
}

// Fix (B8): handle drops anywhere on the page. v16 only listened on the upload
// box, so dropping elsewhere made the browser open the file and lose all work.
const overlay = $('dropOverlay');
let dragDepth = 0;
const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  overlay.hidden = false;
  $('drop').classList.add('dragging');
  $('previewBg').classList.add('dragging');
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = hasFiles(e) ? 'copy' : 'none';
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) {
    overlay.hidden = true;
    $('drop').classList.remove('dragging');
    $('previewBg').classList.remove('dragging');
  }
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  overlay.hidden = true;
  $('drop').classList.remove('dragging');
  $('previewBg').classList.remove('dragging');
  if (e.dataTransfer?.files.length) void loadFiles(e.dataTransfer.files);
});
// Edge Super Drag guard (v16): internal drags never start.
document.addEventListener('dragstart', (e) => e.preventDefault(), true);

document.addEventListener('paste', (e) => {
  const t = e.target as HTMLElement;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  const files = Array.from(e.clipboardData?.files ?? []).filter(looksLikeImage);
  if (files.length) {
    e.preventDefault();
    void loadFiles(files.map((f, i) => (f.name && f.name !== 'image.png' ? f : new File([f], `粘贴图片-${Date.now()}-${i + 1}.png`, { type: f.type }))));
  }
});

// ---------- copyright logo ----------
$<HTMLInputElement>('markLogo').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  if (!/^image\/(png|webp|jpeg)$/.test(f.type)) {
    toast('版权图标请使用 PNG / WebP / JPG');
    return;
  }
  try {
    const d = await decodeLogo(f);
    store.setMark(d, f.name, f);
    store.updateGlobals({ markMode: 'logo', copyrightEnabled: true });
  } catch {
    toast('无法读取版权图标：' + f.name);
  }
});
$('clearMarkLogo').addEventListener('click', () => store.setMark(null));

// ---------- actions ----------
async function busy<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  if (locked || loading || restoring) {
    toast('请等待当前操作完成');
    return;
  }
  lockEditor(true);
  setBusy(label);
  try {
    return await fn();
  } catch (err) {
    toast('导出失败：' + (err instanceof Error ? err.message : String(err)), 5000);
    return undefined;
  } finally {
    setBusy(null);
    lockEditor(false);
  }
}
initPrint(store, busy);
$('download').addEventListener('click', () => {
  const it = store.selected;
  if (it) void busy(`正在导出 ${store.globals.resolution}px…`, () => exportSingle(it, store.globals, store.mark));
});
function exportList(): BadgeItem[] | null {
  const items = store.exportItems;
  if (!items.length) {
    toast('拼图列表是空的：在陈列里勾选「拼图」');
    return null;
  }
  return items;
}
$('sheet').addEventListener('click', () => {
  const items = exportList();
  if (items) void busy('正在生成展示拼图…', () => exportSheet(items, store.globals, store.mark));
});
$('zipAll').addEventListener('click', () => {
  const items = exportList();
  if (!items) return;
  void busy('正在打包…', async () => {
    const blob = await exportZip(items, store.globals, store.mark, (d, t) => setBusy(`正在打包 ${Math.min(d + 1, t)} / ${t}…`));
    download(blob, ZIP_NAME);
  });
});
$('applyAll').addEventListener('click', () => {
  const it = store.selected;
  if (!it) return;
  const n = store.applyStyleToAll(it.id);
  toast(n ? `已应用到其他 ${n} 张（叠色和位置保持各自的）` : '只有一张图片');
});
$('prevItem').addEventListener('click', () => store.selectOffset(-1));
$('nextItem').addEventListener('click', () => store.selectOffset(1));
$('moveLeft').addEventListener('click', () => store.selected && store.move(store.selected.id, -1));
$('moveRight').addEventListener('click', () => store.selected && store.move(store.selected.id, 1));
$('deleteCurrent').addEventListener('click', () => store.selected && removeItem(store.selected.id));
$('toggleAllExport').addEventListener('click', () => {
  const allIn = store.items.every((i) => i.settings.exported);
  store.setAllExported(!allIn);
});
$('clearAll').addEventListener('click', () => {
  const real = store.items.filter((i) => !i.isDemo).length;
  if (real && !confirm(`清空全部 ${real} 张图片？本机自动保存的内容也会一起删除。`)) return;
  store.clear();
  $('emptyUpload').focus();
});

// ---------- autosave ----------
let saveSequence = 0;
let restoring = true;
function scheduleSave(): void {
  if (restoring) return;
  void saveNow();
}
async function saveNow(): Promise<void> {
  const sequence = ++saveSequence;
  $('saveState').textContent = '正在保存…';
  const real = store.items.filter((i) => !i.isDemo && i.blob);
  const blobs = new Map(real.map((i) => [i.id, i.blob!] as const));
  try {
    await autosave.save(
      real.map((i, order) => ({ id: i.id, name: i.name, order, settings: i.settings })),
      blobs,
      { globals: store.globals, selectedId: store.selected?.id ?? null, markBlob: store.markBlob, markName: store.markName },
    );
    if (sequence !== saveSequence) return;
    $('saveState').textContent = real.length ? `已自动保存 ${real.length} 张（仅本机）` : '自动保存在本机';
  } catch (err) {
    if (sequence !== saveSequence) return;
    const message = err instanceof autosave.SaveConflict
      ? '另一标签页已更新存档，本页暂停保存。请先导出作品再刷新。'
      : '本机自动保存不可用';
    $('saveState').textContent = message;
    toast(message, 6000);
  }
}

function addDemo(): void {
  const { drawable, colors } = demoArtwork();
  store.add(
    [
      {
        id: newId(),
        name: '示例插画',
        isDemo: true,
        naturalWidth: 860,
        naturalHeight: 860,
        blob: null,
        preview: drawable,
        thumb: drawable,
        colors,
        settings: makeItemSettings({ overlayCustom: rgbToHex(automaticTint(colors)) }),
        version: 0,
      },
    ],
    true,
  );
}

async function restore(): Promise<void> {
  try {
    const { items, meta } = await autosave.load();
    if (meta) store.updateGlobals(meta.globals);
    if (meta?.markBlob) {
      try {
        store.setMark(await decodeLogo(meta.markBlob), meta.markName, meta.markBlob);
      } catch {
        /* ignore a broken logo */
      }
    }
    if (items.length) {
      const restored: BadgeItem[] = [];
      for (let i = 0; i < items.length; i++) {
        setBusy(`正在恢复上次的作品 ${i + 1} / ${items.length}…`);
        const s = items[i]!;
        try {
          restored.push(newItem(s.name, s.blob, await decodeForEditing(s.blob), s.settings, s.id));
        } catch {
          /* skip unreadable */
        }
      }
      if (restored.length) {
        store.hydrate(restored, meta?.globals ?? { ...DEFAULT_GLOBALS }, meta?.selectedId ?? null);
        toast(`已恢复上次的 ${restored.length} 张图片`);
        return;
      }
    }
  } catch {
    $('saveState').textContent = '本机自动保存不可用';
  } finally {
    setBusy(null);
  }
}

const history = new EditHistory(store);
let locked = false;
function lockEditor(active: boolean) {
  locked = active;
  document.querySelector<HTMLElement>('main')!.inert = active;
  document.querySelector<HTMLElement>('.history-tools')!.inert = active;
}

async function stepHistory(redo: boolean) {
  if (locked || restoring || loading || preview3d.isOpen || eyedropper.active || document.querySelector('dialog[open]')) return;
  lockEditor(true);
  try {
    if (await history.step(redo)) scheduleSave();
  } catch {
    toast('无法恢复图片，请重试');
  } finally {
    lockEditor(false);
  }
}
$('undo').onclick = () => void stepHistory(false);
$('redo').onclick = () => void stepHistory(true);
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
  if ((e.target as HTMLElement).closest('input:not([type=range]),textarea,[contenteditable]')) return;
  e.preventDefault();
  void stepHistory(e.shiftKey);
});

initSettingsSheet();

controls.syncGlobals();
controls.syncItem();
syncHeader();
lockEditor(true);
void restore().finally(() => {
  lockEditor(false);
  history.reset();
  restoring = false;
  document.documentElement.dataset.ready = '1';
});

// Test hook (no secrets; only used by the e2e suite).
declare global {
  interface Window {
    __badge?: { store: Store; paintNow: () => void; saveNow: () => Promise<void>; preview3d: Preview3D; sheetLayout: SheetLayoutControl };
  }
}
window.__badge = { store, paintNow, saveNow, preview3d, sheetLayout: sheetLayoutUi };
