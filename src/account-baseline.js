(() => {
  'use strict';

  const storeName = 'manifests';

  function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('harugyeol-account-baselines', 1);
      let blocked = false;
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onblocked = () => { blocked = true; reject(); };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        db.onversionchange = () => db.close();
        resolve(db);
      };
    });
  }

  function result(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  // A missing merge baseline must never prevent the diary itself from being saved.
  async function access(userId, mode, fallback, operation) {
    if (typeof userId !== 'string' || !userId) return fallback;
    let db;
    try {
      db = await open();
      const tx = db.transaction(storeName, mode);
      const done = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      const [value] = await Promise.all([operation(tx.objectStore(storeName)), done]);
      return value;
    } catch {
      return fallback;
    } finally {
      db?.close();
    }
  }

  async function read(userId, revision) {
    if (!Number.isSafeInteger(revision) || revision < 0) return null;
    return access(userId, 'readonly', null, async store => {
      const saved = await result(store.get(userId));
      return saved?.revision === revision && window.validAccountManifest(saved.data) ? saved.data : null;
    });
  }

  async function write(userId, revision, data) {
    if (!Number.isSafeInteger(revision) || revision < 0 || !window.validAccountManifest(data)) return false;
    return access(userId, 'readwrite', false, async store => {
      const previous = await result(store.get(userId));
      if (previous && previous.revision > revision) return false;
      await result(store.put({revision, data}, userId));
      return true;
    });
  }

  function clear(userId) {
    return access(userId, 'readwrite', false, async store => {
      await result(store.delete(userId));
      return true;
    });
  }

  window.HaruBaseline = Object.freeze({read, write, clear});
})();
