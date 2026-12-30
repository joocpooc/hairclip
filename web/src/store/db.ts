// IndexedDB: editable originals + rendered containers. No external library.
import type { Orientation } from '../core/constants';

export type ItemType = 'photo' | 'gif' | 'draw' | 'pixel' | 'text';

export interface Item {
  id: number;            // u32, also the id on the clip
  name: string;
  type: ItemType;
  orientation: Orientation;
  created: number;
  updated: number;
  order: number;
  favourite: boolean;
  source: unknown;       // editor state (may include Blobs)
  rendered: Uint8Array;  // HCL1 container
  thumb: Blob;
  sentCrc?: number;      // crc32 of `rendered` last confirmed on the clip
}

const DB_NAME = 'hairclip';
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('items', { keyPath: 'id' });
      db.createObjectStore('kv');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function store(name: 'items' | 'kv', mode: IDBTransactionMode = 'readonly') {
  return (await open()).transaction(name, mode).objectStore(name);
}

type Listener = () => void;
const listeners = new Set<Listener>();
export const onItemsChanged = (l: Listener) => { listeners.add(l); return () => listeners.delete(l); };
const changed = () => listeners.forEach((l) => l());

export const db = {
  async items(): Promise<Item[]> {
    const all = await req((await store('items')).getAll()) as Item[];
    return all.sort((a, b) => a.order - b.order);
  },
  async get(id: number): Promise<Item | undefined> {
    return req((await store('items')).get(id)) as Promise<Item | undefined>;
  },
  async put(item: Item) { await req((await store('items', 'readwrite')).put(item)); changed(); },
  async putMany(items: Item[]) {
    const s = await store('items', 'readwrite');
    await Promise.all(items.map((i) => req(s.put(i))));
    changed();
  },
  async delete(id: number) { await req((await store('items', 'readwrite')).delete(id)); changed(); },
  async getKV<T>(key: string, fallback: T): Promise<T> {
    const v = await req((await store('kv')).get(key));
    return (v ?? fallback) as T;
  },
  async setKV(key: string, value: unknown) { await req((await store('kv', 'readwrite')).put(value, key)); },
  async nextOrder() { const all = await db.items(); return all.length ? Math.max(...all.map((i) => i.order)) + 1 : 0; },
};

export function newId(): number {
  const a = new Uint32Array(1);
  do crypto.getRandomValues(a); while (a[0] === 0 || a[0] === 0xffffffff);
  return a[0];
}
