export interface KV {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
}

const done = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });

/** Open a tiny string key-value store. Rejects when IndexedDB is missing or `open` fails; the
 * caller turns that into a null KV so the app still runs (with the save warning). */
export function openKV(dbName = 'embroidery-maker', store = 'kv'): Promise<KV> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(dbName, 1);
    } catch (e) {
      reject(e instanceof Error ? e : new Error('IndexedDB open failed'));
      return;
    }
    req.onupgradeneeded = () => {
      req.result.createObjectStore(store);
    };
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB open blocked'));
    req.onsuccess = () => {
      const db = req.result;
      // Let another tab upgrade the database instead of blocking it behind this connection.
      db.onversionchange = () => db.close();
      resolve({
        async get(key) {
          const v = await done(db.transaction(store, 'readonly').objectStore(store).get(key));
          return typeof v === 'string' ? v : undefined;
        },
        set(key, value) {
          return new Promise<void>((res, rej) => {
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).put(value, key);
            tx.oncomplete = () => res();
            tx.onerror = () => rej(tx.error ?? new Error('IndexedDB write failed'));
            tx.onabort = () => rej(tx.error ?? new Error('IndexedDB write aborted'));
          });
        },
      });
    };
  });
}
