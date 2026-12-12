import { download, exportZip, renderItemPng } from '../export/export';
import { safeFileName } from '../export/layout';
import { printDimensions } from '../export/print';
import type { Store } from '../model/store';
import { renderBadge } from '../render/render';
import { $, setBusy } from './dom';

export function initPrint(store: Store, run: (label: string, task: () => Promise<void>) => void) {
  const dialog = $<HTMLDialogElement>('printDialog');
  const form = $<HTMLFormElement>('printForm');
  const trim = $<HTMLInputElement>('trimMm');
  const bleed = $<HTMLInputElement>('bleedMm');
  const dpi = $<HTMLSelectElement>('printDpi');
  const canvas = $<HTMLCanvasElement>('printCanvas');
  const single = $<HTMLButtonElement>('printSingle');
  const batch = $<HTMLButtonElement>('printBatch');
  const spec = () => ({ trim: trim.valueAsNumber, bleed: bleed.valueAsNumber, dpi: Number(dpi.value) });

  function refresh() {
    const item = store.selected;
    if (!item) return;
    const options = spec();
    const { pixels, side, margin } = printDimensions(options, item.settings.style);
    const valid = form.checkValidity() && pixels <= 4096;
    single.disabled = !valid;
    batch.disabled = !valid || !store.exportItems.length;
    batch.hidden = store.items.length < 2;
    batch.textContent = `打包勾选项 (${store.exportItems.length})`;
    $('printProof').hidden = !valid;
    $('printQuality').textContent = '';
    $('printNote').textContent = '';
    if (!valid) {
      $('printSize').textContent = '请检查尺寸，含出血边长最多 4096 px';
      return;
    }
    $('printSize').textContent = `${Number(side.toFixed(1))} mm 方图 · ${pixels} × ${pixels} px · RGB`;
    $('trimGuide').style.inset = (100 * options.bleed / side) + '%';
    $('printNote').textContent = '保留构图、叠色和已开启的版权标。批量使用相同尺寸。' +
      ([item, ...store.exportItems].some(i => i.settings.style === 'acrylic')
        ? '亚克力保留透明边，出血区透明，正读图不含钻孔、刀线和白墨层。' : '方形满版输出，四角留给厂家裁切。');
    const low = [item, ...store.exportItems].some(i =>
      Math.min(i.naturalWidth, i.naturalHeight) < pixels * Math.max(1, i.settings.zoom / 100));
    if (low) $('printQuality').textContent = '当前或勾选的图片可能需要放大，建议换用高清原图。';
    renderBadge(canvas.getContext('2d')!, { src: item.preview, settings: item.settings, colors: item.colors,
      globals: store.globals, mark: store.mark, printOnly: true, artwork: true, bleed: margin }, canvas.width);
  }

  $('printOpen').onclick = () => {
    refresh();
    dialog.showModal();
  };
  $('printClose').onclick = () => dialog.close();
  form.oninput = refresh;
  form.onsubmit = e => {
    e.preventDefault();
    const item = store.selected;
    if (!item || single.disabled) return;
    const options = spec();
    const { pixels, side } = printDimensions(options, item.settings.style);
    const suffix = `_印刷图_${Number(side.toFixed(1))}mm_${options.dpi}dpi`;
    dialog.close();
    run('正在导出印刷图…', async () => {
      if (e.submitter === batch) {
        const blob = await exportZip(store.exportItems, store.globals, store.mark,
          (done, total) => setBusy(`正在打包印刷图 ${Math.min(total, done + 1)} / ${total}…`), options);
        download(blob, '方吧唧' + suffix + '.zip');
      } else {
        const blob = await renderItemPng(item, store.globals, store.mark, pixels, options);
        download(blob, safeFileName(item.name) + suffix + '.png');
      }
    });
  };
}
