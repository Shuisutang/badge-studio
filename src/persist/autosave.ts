/**
 * IndexedDB autosave. Everything stays in this browser profile: original image
 * blobs, per-image settings, global settings and the copyright logo. Nothing is
 * sent anywhere.
 */
import { migrateItemSettings, sanitizeGlobals } from '../model/defaults';
import type { GlobalSettings, ItemSettings } from '../model/types';

const DB = 'badge-studio';
const VERSION = 1;
const ITEMS = 'items';
const BLOBS = 'blobs';
const META = 'meta';
const ITEM_SCHEMA = 2;

export interface SavedItem {
  id: string;
  name: string;
  order: number;
  settings: ItemSettings;
  /** 2 = 旋转 is its own style. Missing on records saved by older versions. */
  schema?: number;
}
export interface RestoredItem extends SavedItem {
  blob: Blob;
}
export interface SavedMeta {
  globals: GlobalSettings;
  selectedId: string | null;
  markBlob: Blob | null;
  markName: string;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of [ITEMS, BLOBS, META]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;
const db = () => (dbPromise ??= open());
let persistedBlobs = new Map<string, Blob>();

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export class SaveConflict extends Error {}
let revision = 0;

/** Compare and write in the same transaction, including blob membership. */
export async function save(items: SavedItem[], blobs: Map<string, Blob>, meta: SavedMeta): Promise<void> {
  const d = await db();
  const tx = d.transaction([ITEMS, BLOBS, META], 'readwrite');
  const metadata = tx.objectStore(META);
  const check = metadata.get('revision');
  let conflict = false;
  check.onsuccess = () => {
    if ((check.result ?? 0) !== revision) {
      conflict = true;
      return;
    }
    const itemStore = tx.objectStore(ITEMS);
    const blobStore = tx.objectStore(BLOBS);
    itemStore.clear();
    for (const id of persistedBlobs.keys()) if (!blobs.has(id)) blobStore.delete(id);
    for (const item of items) {
      const blob = blobs.get(item.id);
      if (!blob) continue;
      if (persistedBlobs.get(item.id) !== blob) blobStore.put(blob, item.id);
      itemStore.put({ ...item, schema: ITEM_SCHEMA }, item.id);
    }
    metadata.put(meta, 'meta');
    metadata.put(revision + 1, 'revision');
  };
  await done(tx);
  if (conflict) throw new SaveConflict();
  revision++;
  persistedBlobs = blobs;
}

export async function load(): Promise<{ items: RestoredItem[]; meta: SavedMeta | null }> {
  const d = await db();
  const tx = d.transaction([ITEMS, BLOBS, META]);
  const itemsReq = tx.objectStore(ITEMS).getAll();
  const blobKeysReq = tx.objectStore(BLOBS).getAllKeys();
  const blobsReq = tx.objectStore(BLOBS).getAll();
  const revisionReq = tx.objectStore(META).get('revision');
  const metaReq = tx.objectStore(META).get('meta');
  await done(tx);
  revision = revisionReq.result ?? 0;
  const blobMap = new Map<string, Blob>();
  (blobKeysReq.result as string[]).forEach((k, i) => {
    const b = (blobsReq.result as unknown[])[i];
    if (b instanceof Blob) blobMap.set(k, b);
  });
  persistedBlobs = new Map(blobMap);
  const items: RestoredItem[] = ((itemsReq.result as SavedItem[]) ?? [])
    .filter((i) => i && typeof i.id === 'string' && blobMap.has(i.id))
    .map((i) => ({
      id: i.id,
      name: String(i.name ?? '图片'),
      order: Number(i.order) || 0,
      settings: migrateItemSettings(i.settings, Number(i.schema) || 1),
      blob: blobMap.get(i.id)!,
    }))
    .sort((a, b) => a.order - b.order);
  const m = metaReq.result as Partial<SavedMeta> | undefined;
  const meta: SavedMeta | null = m
    ? {
        globals: sanitizeGlobals(m.globals),
        selectedId: typeof m.selectedId === 'string' ? m.selectedId : null,
        markBlob: m.markBlob instanceof Blob ? m.markBlob : null,
        markName: typeof m.markName === 'string' ? m.markName : '',
      }
    : null;
  return { items, meta };
}

export async function wipe(): Promise<void> {
  const d = await db();
  const tx = d.transaction([ITEMS, BLOBS, META], 'readwrite');
  tx.objectStore(ITEMS).clear();
  tx.objectStore(BLOBS).clear();
  tx.objectStore(META).clear();
  await done(tx);
}
