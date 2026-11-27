/**
 * Keeps the photo picked in the order form across a page reload.
 *
 * Android often discards the tab while the gallery is open, or soon after
 * the customer switches apps. The text fields came back from the localStorage
 * draft, but the photo did not, and session replays (Nov 2026) showed
 * customers having to pick it again, some of them leaving at that point. A
 * File is too big for localStorage, so it goes to IndexedDB, which stores
 * Blobs as they are.
 *
 * Every call fails quietly: private windows and some in-app browsers refuse
 * IndexedDB, and the form must work the same without it.
 */

const DB_NAME = "afrobirthday";
const STORE = "drafts";
const KEY = "order-photo";
/** A draft older than this is a different order, not an interrupted one. */
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

type StoredPhoto = { blob: Blob; name: string; type: string; savedAt: number };

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onabort = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function savePhotoDraft(file: File): Promise<void> {
  const value: StoredPhoto = { blob: file, name: file.name, type: file.type, savedAt: Date.now() };
  await withStore("readwrite", (store) => store.put(value, KEY));
}

export async function loadPhotoDraft(): Promise<File | null> {
  const value = (await withStore("readonly", (store) => store.get(KEY))) as StoredPhoto | null | undefined;
  if (!value?.blob) return null;
  if (Date.now() - value.savedAt > MAX_AGE_MS) {
    await clearPhotoDraft();
    return null;
  }
  try {
    return new File([value.blob], value.name || "photo.jpg", { type: value.type || value.blob.type });
  } catch {
    return null;
  }
}

export async function clearPhotoDraft(): Promise<void> {
  await withStore("readwrite", (store) => store.delete(KEY));
}
