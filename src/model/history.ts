import { decodeForEditing, decodeLogo } from '../image/load';
import type { Store } from './store';
import type { BadgeItem } from './types';

function snapshot(store: Store) {
  return {
    items: store.items.map(item => ({ ...item })),
    selectedId: store.selectedId,
    globals: store.globals,
    markBlob: store.markBlob,
    markName: store.markName,
  };
}

type Snapshot = ReturnType<typeof snapshot>;

// Settings are replaced on edits. Deleted/replaced bitmaps are closed by Store
// and decoded from their original blobs only when that edit is undone.
export class EditHistory {
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private current: Snapshot;
  applying = false;

  constructor(private store: Store) {
    this.current = snapshot(store);
  }

  reset() {
    this.past = [];
    this.future = [];
    this.current = snapshot(this.store);
    this.refresh();
  }

  private refresh() {
    document.querySelector<HTMLButtonElement>('#undo')!.disabled = !this.past.length;
    document.querySelector<HTMLButtonElement>('#redo')!.disabled = !this.future.length;
    document.querySelector<HTMLElement>('.history-tools')!.hidden = !this.past.length && !this.future.length;
  }

  record(selection: boolean) {
    if (selection) {
      this.current.selectedId = this.store.selectedId;
      return;
    }
    this.past.push(this.current);
    if (this.past.length > 30) this.past.shift();
    this.future = [];
    this.current = snapshot(this.store);
    this.refresh();
  }

  async step(redo: boolean) {
    const source = redo ? this.future : this.past;
    const target = source.at(-1);
    if (!target) return false;
    this.applying = true;
    try {
      const items: BadgeItem[] = [];
      const live = new Map(this.store.items.map(item => [item.id, item]));
      for (const saved of target.items) {
        const active = live.get(saved.id);
        const image = active && active.blob === saved.blob ? active : saved;
        const decoded = saved.blob && image.preview.source instanceof ImageBitmap && !image.preview.source.width
          ? await decodeForEditing(saved.blob) : image;
        items.push({ ...saved, preview: decoded.preview, thumb: decoded.thumb, version: (active?.version ?? 0) + 1 });
      }
      if (target.markBlob !== this.store.markBlob) {
        const logo = target.markBlob ? await decodeLogo(target.markBlob) : null;
        this.store.setMark(logo, target.markName, target.markBlob);
      }
      this.store.hydrate(items, target.globals, target.selectedId);
      source.pop();
      (redo ? this.past : this.future).push(this.current);
      this.current = snapshot(this.store);
      this.refresh();
      return true;
    } finally {
      this.applying = false;
    }
  }
}
