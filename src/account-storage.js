(() => {
  'use strict';

  const guestPhotoDB = 'harugyeol-reference-photos';
  const keyPattern = /^(?:(?:three-b-diary\.v1\.day\.|harugyeol\.weekly-note\.)\d{4}-\d{2}-\d{2}|harugyeol\.monthly-note\.\d{4}-(?:0[1-9]|1[0-2]))$/;
  const chunkSize = 1024 * 1024;
  const guest = Object.freeze({root: 'harugyeol.guest-sync/', generation: '', guest: true});
  let active = guest;
  let bound = false;

  function token() {
    return Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
  }

  function currentGeneration(root) { return localStorage.getItem(root + 'active') || 'initial'; }
  function generationBase(scope) { return scope.guest ? scope.root : scope.root + 'g/' + scope.generation + '/'; }
  function recordPrefix(scope) { return scope.guest ? '' : generationBase(scope) + 'record/'; }
  function photoName(scope) { return scope.guest ? guestPhotoDB : generationBase(scope) + 'photos'; }
  function changed() { return new Error('기록이 다른 창에서 바뀌었어요. 새로 열린 기록을 확인한 뒤 다시 시도해 주세요.'); }

  function bind(userId) {
    if (userId != null && (typeof userId !== 'string' || !userId)) throw new TypeError('계정을 확인해 주세요.');
    const root = userId == null ? guest.root : 'harugyeol.account/' + encodeURIComponent(userId) + '/';
    if (bound && root !== active.root) throw new Error('계정을 전환하려면 하루결을 다시 열어 주세요.');
    if (!bound && userId != null) active = {root, generation: currentGeneration(root), guest: false};
    if (!bound) {
      const scope = active;
      try {
        // Reclaim an unpublished stage left by a terminated browser process.
        if (keysWithPrefix(generationBase(scope) + 'record-stage/').length) {
          withScopeLock(scope, () => cleanStages(scope)).catch(() => {});
        }
      } catch { /* Guest mode may have only IndexedDB available. */ }
    }
    bound = true;
  }

  function assertCurrent(scope) {
    if (!scope.guest && currentGeneration(scope.root) !== scope.generation) throw changed();
  }

  function keysWithPrefix(prefix) {
    const keys = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key != null && key.startsWith(prefix)) keys.push(key);
    }
    return keys;
  }

  // A whole import becomes visible with one localStorage.setItem. If a tab is
  // closed before the legacy per-record keys are materialized, this published
  // journal remains authoritative. Later edits override its entries individually.
  let cachedBatchBase, cachedBatch;
  function recordBatch(scope) {
    const base = generationBase(scope);
    for (;;) {
      const id = localStorage.getItem(base + 'record-batch');
      if (id === null) return null;
      if (cachedBatchBase === base && cachedBatch?.id === id) return cachedBatch;
      const raw = localStorage.getItem(base + 'record-stage/' + id);
      if (raw !== null) {
        cachedBatch = {id, values: JSON.parse(raw)};
        cachedBatchBase = base;
        return cachedBatch;
      }
      if (localStorage.getItem(base + 'record-batch') === id) throw changed();
    }
  }

  function editPrefix(scope, batch) {
    return generationBase(scope) + 'record-edit/' + batch.id + '/';
  }

  function readRecord(scope, key, batch) {
    if (batch && Object.hasOwn(batch.values, key)) {
      const edit = localStorage.getItem(editPrefix(scope, batch) + key);
      return edit === null ? batch.values[key] : JSON.parse(edit);
    }
    return localStorage.getItem(recordPrefix(scope) + key);
  }

  function currentRecord(scope, key) {
    for (;;) {
      const batch = recordBatch(scope);
      const value = readRecord(scope, key, batch);
      if (localStorage.getItem(generationBase(scope) + 'record-batch') === (batch?.id ?? null)) return value;
    }
  }

  function recordKeys(scope, batch = recordBatch(scope)) {
    assertCurrent(scope);
    const prefix = recordPrefix(scope);
    const keys = keysWithPrefix(prefix).map(key => key.slice(prefix.length)).filter(key => keyPattern.test(key));
    if (!batch) return keys.sort();
    return [...new Set(keys.concat(Object.keys(batch.values)))].filter(key => readRecord(scope, key, batch) !== null).sort();
  }

  function emptyStamp(scope) { return scope.guest || scope.generation === 'initial' ? '0' : scope.generation + ':0'; }
  function newStamp(scope) { return (scope.guest ? 'guest' : scope.generation) + ':' + token(); }
  function stamp(scope) { return localStorage.getItem(generationBase(scope) + 'stamp') || emptyStamp(scope); }
  function state(scope) {
    assertCurrent(scope);
    const base = generationBase(scope);
    const value = stamp(scope);
    return {revision: Number(localStorage.getItem(base + 'revision') || 0), stamp: value,
      dirty: value !== (localStorage.getItem(base + 'clean') || emptyStamp(scope))};
  }

  function requireAccount() {
    if (active.guest) throw new Error('로그인한 계정을 확인해 주세요.');
    assertCurrent(active);
    return active;
  }

  // Each writer announces itself before inspecting the generation fence. The
  // short synchronous swap sets that fence before checking for existing writers.
  // An interrupted writer leaves its pre-write stamp dirty for the next sync.
  const markerLifetime = 120_000;
  function liveMarkers(base) {
    return keysWithPrefix(base + 'writing/').some(key => Number(localStorage.getItem(key)) > Date.now());
  }

  function beginWrite(scope) {
    assertCurrent(scope);
    const base = generationBase(scope);
    const writing = base + 'writing/' + token();
    const extend = () => localStorage.setItem(writing, String(Date.now() + markerLifetime));
    extend();
    try {
      assertCurrent(scope);
      if (Number(localStorage.getItem(base + 'fence')) > Date.now()) throw changed();
      localStorage.setItem(base + 'stamp', newStamp(scope));
    } catch (error) {
      localStorage.removeItem(writing);
      throw error;
    }
    return {extend, finish() {
      try { localStorage.setItem(base + 'stamp', newStamp(scope)); }
      finally {
        localStorage.removeItem(writing);
        window.dispatchEvent(new Event('harugyeol:data-change'));
      }
    }};
  }

  function writeRecord(key, value) {
    if (!keyPattern.test(key)) throw new TypeError('저장할 기록의 날짜를 확인해 주세요.');
    const scope = active;
    assertCurrent(scope);
    if (currentRecord(scope, key) === value) return;
    let marker;
    try { marker = beginWrite(scope); }
    catch (error) {
      if (!scope.guest || error.name !== 'QuotaExceededError') throw error;
      if (Number(localStorage.getItem(generationBase(scope) + 'fence')) > Date.now()) throw changed();
    }
    try {
      const batch = recordBatch(scope);
      if (batch && Object.hasOwn(batch.values, key)) {
        const edit = editPrefix(scope, batch) + key;
        if (value === batch.values[key]) localStorage.removeItem(edit);
        else localStorage.setItem(edit, JSON.stringify(value));
      } else {
        const physical = recordPrefix(scope) + key;
        if (value === null) localStorage.removeItem(physical);
        else localStorage.setItem(physical, value);
      }
    } finally { marker?.finish(); }
  }

  const records = Object.freeze({
    keys: () => recordKeys(active),
    getItem(key) {
      assertCurrent(active);
      return keyPattern.test(key) ? currentRecord(active, key) : null;
    },
    setItem: (key, value) => writeRecord(key, String(value)),
    removeItem: key => writeRecord(key, null)
  });

  function logicalKey(physical) {
    if (typeof physical !== 'string') return null;
    if (physical.startsWith(generationBase(active) + 'record-edit/')) {
      const batch = recordBatch(active);
      if (!batch || !physical.startsWith(editPrefix(active, batch))) return null;
      const key = physical.slice(editPrefix(active, batch).length);
      return keyPattern.test(key) ? key : null;
    }
    const prefix = recordPrefix(active);
    const key = physical.startsWith(prefix) ? physical.slice(prefix.length) : '';
    return keyPattern.test(key) ? key : null;
  }

  function photoMutation(name, write) {
    const scope = active;
    const run = () => writePhotos(scope, name, write);
    return !scope.guest && navigator.locks
      ? navigator.locks.request(scope.root + 'swap', {mode: 'shared'}, run)
      : run();
  }

  async function writePhotos(scope, name, write) {
    assertCurrent(scope);
    if (name !== photoName(scope)) throw changed();
    let marker;
    try { marker = beginWrite(scope); }
    catch (error) {
      // Guest photos historically work on browsers that permit IndexedDB but block localStorage.
      if (scope.guest && ['SecurityError', 'QuotaExceededError'].includes(error.name)) return write();
      throw error;
    }
    const timer = setInterval(marker.extend, markerLifetime / 3);
    try { return await write(); }
    finally { clearInterval(timer); marker.finish(); }
  }

  function assertStable(scope, expectedStamp) {
    assertCurrent(scope);
    if (stamp(scope) !== expectedStamp || liveMarkers(generationBase(scope))) throw changed();
  }

  async function digest(blob) {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function fileParts(blob) {
    const parts = [];
    for (let offset = 0; offset < blob.size; offset += chunkSize) {
      const piece = blob.slice(offset, offset + chunkSize);
      parts.push({hash: await digest(piece), size: piece.size});
    }
    return parts;
  }

  // Originals are immutable. Store the hashes alongside newly added account
  // photos so editing one sentence does not rehash the whole photo library.
  async function preparePhotos(name, photos) {
    if (active.guest || !crypto.subtle) return photos;
    assertCurrent(active);
    if (name !== photoName(active)) throw changed();
    const prepared = [];
    for (const {name, blob} of photos) prepared.push({name, blob, parts: await fileParts(blob)});
    return prepared;
  }

  function validate(data) {
    if (!window.validAccountManifest(data)) throw new Error('기록이나 사진 목록의 형식을 확인할 수 없어요.');
    for (const [key, text] of Object.entries(data.records)) {
      if (key.startsWith('three-b-diary.v1.day.')) window.DiaryData.hasContent(JSON.parse(text));
    }
  }

  async function snapshot(options = {}) {
    const scope = options.guest ? guest : active;
    const before = state(scope).stamp;
    assertStable(scope, before);
    const saved = {};
    const batch = recordBatch(scope);
    for (const key of recordKeys(scope, batch)) saved[key] = readRecord(scope, key, batch);
    const {folders, photoMetadata, photos} = await window.PhotoLibrary.exportRaw(photoName(scope));
    const chunks = new Map();
    const originals = [];
    for (const {id, name, blob, parts} of photos) {
      const hashes = [];
      let offset = 0;
      for (const part of parts || await fileParts(blob)) {
        if (!Number.isSafeInteger(part.size) || part.size <= 0 || part.size > 2 * chunkSize) {
          throw new Error('사진 조각의 크기를 확인할 수 없어요.');
        }
        if (!chunks.has(part.hash)) chunks.set(part.hash, blob.slice(offset, offset + part.size));
        offset += part.size;
        hashes.push(part.hash);
      }
      if (offset !== blob.size) throw new Error('사진 조각의 크기가 원본과 달라요.');
      originals.push({id, name, type: blob.type, size: blob.size, chunks: hashes});
    }
    assertStable(scope, before);
    const data = {version: 1, records: saved, folders, photoMetadata, originals};
    validate(data);
    return {stamp: before, data, chunks};
  }

  async function hasGuestData() {
    if (recordKeys(guest).length) return true;
    return window.PhotoLibrary.hasGuestChanges();
  }

  async function reassemble(originals, readChunk) {
    const photos = [];
    const pieces = new Map();
    for (const file of originals) {
      let bytes = 0;
      const parts = [];
      for (const hash of file.chunks) {
        if (!pieces.has(hash)) {
          const piece = await readChunk(hash);
          const blob = piece instanceof Blob ? piece : new Blob([piece]);
          if (!blob.size || blob.size > 2 * chunkSize || await digest(blob) !== hash) {
            throw new Error('원본과 일치하지 않는 사진 조각을 받았어요.');
          }
          pieces.set(hash, blob);
        }
        const part = pieces.get(hash);
        bytes += part.size;
        if (bytes > file.size) throw new Error('사진의 크기가 원본과 달라요.');
        parts.push(part);
      }
      if (bytes !== file.size) throw new Error('사진 조각이 모두 도착하지 않았어요.');
      const blob = new Blob(parts, {type: file.type});
      if (blob.type !== file.type) throw new Error('사진 파일의 형식을 확인할 수 없어요.');
      photos.push({id: file.id, name: file.name, blob,
        parts: file.chunks.map((hash, i) => ({hash, size: parts[i].size}))});
    }
    return photos;
  }

  function dropGeneration(scope) {
    for (const key of keysWithPrefix(generationBase(scope))) localStorage.removeItem(key);
    // A view may still have a connection. Its onversionchange handler releases
    // that connection and obsolete pages reject further writes to this database.
    indexedDB.deleteDatabase(photoName(scope));
  }

  function collectRetired(scope) {
    const generations = scope.root + 'g/';
    for (const key of keysWithPrefix(generations)) {
      const match = /^([a-f0-9]{32}|initial)\/(retired|staging)$/.exec(key.slice(generations.length));
      if (!match) continue;
      const generation = match[1];
      const current = currentGeneration(scope.root);
      if (generation === current) continue;
      const old = {...scope, generation};
      if (match[2] === 'staging') {
        // A staged restore can publish only while its parent is current. This
        // also collects restores interrupted by a browser crash on clean logout.
        const parent = localStorage.getItem(key);
        if (parent && parent !== current && !localStorage.getItem(generationBase(old) + 'retired')) dropGeneration(old);
        continue;
      }
      const clean = localStorage.getItem(generationBase(old) + 'clean') || emptyStamp(old);
      const oldStamp = stamp(old);
      const discarded = localStorage.getItem(generationBase(old) + 'discard');
      if ((oldStamp === clean || oldStamp === discarded) && !liveMarkers(generationBase(old))) dropGeneration(old);
    }
  }

  function swap(scope, next, expectedStamp, replaceDirty) {
    const change = () => {
      const base = generationBase(scope);
      assertCurrent(scope);
      localStorage.setItem(base + 'fence', String(Date.now() + markerLifetime));
      try {
        assertStable(scope, expectedStamp);
        if (!replaceDirty && state(scope).dirty) throw changed();
        localStorage.removeItem(base + 'staging');
        localStorage.setItem(base + 'retired', '1');
        localStorage.setItem(scope.root + 'active', next.generation);
        active = next;
      } finally { localStorage.removeItem(base + 'fence'); }
    };
    return withScopeLock(scope, change);
  }

  function withScopeLock(scope, change) {
    if (navigator.locks) return navigator.locks.request(scope.root + 'swap', change);
    // Older WebViews still serialize read-write transactions in one object store
    // across tabs. This DB contains only a lock store, never records or images.
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('harugyeol-account-coordination', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('locks');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('locks', 'readwrite');
        let failure, value;
        tx.objectStore('locks').get(scope.root).onsuccess = () => {
          try { value = change(); } catch (error) { failure = error; tx.abort(); }
        };
        tx.oncomplete = () => { db.close(); resolve(value); };
        tx.onabort = () => { db.close(); reject(failure || tx.error); };
      };
    });
  }

  function staleImport() {
    return new DOMException('기록이 바뀌었어요. 가져올 내용을 다시 확인해 주세요.', 'StaleImportError');
  }

  function isImportKey(key) {
    if (typeof key !== 'string' || !keyPattern.test(key)) return false;
    if (key.startsWith('harugyeol.monthly-note.')) return true;
    const day = key.slice(-10);
    const date = new Date(day + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
  }

  function cleanStages(scope) {
    const base = generationBase(scope);
    const current = localStorage.getItem(base + 'record-batch');
    const prefix = base + 'record-stage/';
    for (const key of keysWithPrefix(prefix)) {
      if (key.slice(prefix.length) !== current) localStorage.removeItem(key);
    }
  }

  async function commitRecords(changes, expected, guard) {
    const scope = active;
    if (!(changes instanceof Map) || !(expected instanceof Map)) throw new TypeError('가져올 기록을 확인해 주세요.');
    const writes = new Map(changes);
    const compared = new Map(expected);
    for (const [key, value] of compared) {
      if (!isImportKey(key) || (value !== null && typeof value !== 'string')) {
        throw new TypeError('비교할 기록을 확인해 주세요.');
      }
    }
    for (const [key, value] of writes) {
      if (!compared.has(key) || typeof value !== 'string') throw new TypeError('가져올 기록을 확인해 주세요.');
    }
    const base = generationBase(scope);
    const count = await withScopeLock(scope, () => {
      if (scope !== active || (!scope.guest && currentGeneration(scope.root) !== scope.generation)) throw staleImport();
      cleanStages(scope);
      const fence = base + 'fence';
      if (Number(localStorage.getItem(fence)) > Date.now()) throw staleImport();
      const until = String(Date.now() + markerLifetime);
      localStorage.setItem(fence, until);
      const marker = base + 'writing/' + token();
      try {
        if (liveMarkers(base)) throw staleImport();
        const previous = recordBatch(scope);
        for (const [key, value] of compared) {
          if (readRecord(scope, key, previous) !== value) throw staleImport();
        }
        const changedKeys = [...writes.keys()].filter(key => writes.get(key) !== compared.get(key));
        if (guard?.() === false) throw staleImport();
        if (!changedKeys.length) return 0;
        const values = Object.create(null);
        if (previous) {
          for (const key of Object.keys(previous.values)) values[key] = readRecord(scope, key, previous);
        }
        for (const key of changedKeys) values[key] = writes.get(key);
        const id = token();
        const stageKey = base + 'record-stage/' + id;
        const batchKey = base + 'record-batch';
        const stampKey = base + 'stamp';
        const oldStamp = localStorage.getItem(stampKey);
        localStorage.setItem(marker, until);
        localStorage.setItem(stageKey, JSON.stringify(values));
        try {
          localStorage.setItem(stampKey, newStamp(scope));
          // Atomic publication. The pointer is small even for a multi-year import.
          localStorage.setItem(batchKey, id);
        } catch (error) {
          localStorage.removeItem(stageKey);
          if (oldStamp === null) localStorage.removeItem(stampKey);
          else localStorage.setItem(stampKey, oldStamp);
          throw error;
        }
        try {
          // All earlier per-entry overrides are incorporated above. Compact into
          // the existing representation while the published journal masks every
          // affected physical key. An interrupted compaction needs no rollback.
          if (previous) localStorage.removeItem(base + 'record-stage/' + previous.id);
          for (const key of keysWithPrefix(base + 'record-edit/')) localStorage.removeItem(key);
          const prefix = recordPrefix(scope);
          for (const [key, value] of Object.entries(values)) {
            if (Date.now() >= Number(until) - 1000) return changedKeys.length;
            if (value === null) localStorage.removeItem(prefix + key);
            else localStorage.setItem(prefix + key, value);
          }
          localStorage.removeItem(batchKey);
          localStorage.removeItem(stageKey);
        } catch { /* Reads and edits continue directly against the published journal. */ }
        return changedKeys.length;
      } finally {
        localStorage.removeItem(marker);
        localStorage.removeItem(fence);
      }
    });
    if (count) {
      window.dispatchEvent(new Event('harugyeol:data-change'));
      window.dispatchEvent(new Event('harugyeol:records-imported'));
    }
    return count;
  }

  window.addEventListener('storage', event => {
    // Publish emits one notification. Removing the journal only compacts data.
    if (event.newValue !== null && event.key === generationBase(active) + 'record-batch') {
      window.dispatchEvent(new Event('harugyeol:records-imported'));
    }
  });

  async function restore(data, readChunk, {revision, expectedStamp, dirty = false, replaceDirty = false, discardReplaced = false}) {
    const scope = requireAccount();
    if (!Number.isSafeInteger(revision) || revision < 0) throw new TypeError('계정 기록의 버전을 확인해 주세요.');
    assertStable(scope, expectedStamp);
    if (!replaceDirty && state(scope).dirty) throw changed();
    validate(data);
    const next = {...scope, generation: token()};
    const base = generationBase(next);
    try {
      const photos = await reassemble(data.originals, readChunk);
      assertStable(scope, expectedStamp);
      localStorage.setItem(base + 'staging', scope.generation);
      await window.PhotoLibrary.restoreRaw(photoName(next), {folders: data.folders, photoMetadata: data.photoMetadata, photos});
      for (const [key, value] of Object.entries(data.records)) localStorage.setItem(recordPrefix(next) + key, value);
      localStorage.setItem(base + 'revision', String(revision));
      if (dirty) localStorage.setItem(base + 'stamp', newStamp(next));
      await swap(scope, next, expectedStamp, replaceDirty);
    } catch (error) {
      // Only the random, unpublished staging generation is safe to discard here.
      if (currentGeneration(next.root) !== next.generation) dropGeneration(next);
      throw error;
    }
    try {
      localStorage.removeItem(base + 'staging');
      // Only an explicitly backed up or fully reconciled cache may be discarded.
      // Tie permission to its exact previous stamp, after the new cache is active.
      if (replaceDirty && discardReplaced) localStorage.setItem(generationBase(scope) + 'discard', expectedStamp);
      collectRetired(next);
    } catch { /* A later clean logout can retry garbage collection. */ }
    window.dispatchEvent(new Event('harugyeol:cache-restored'));
  }

  function markSynced(uploadedStamp, revision) {
    const scope = requireAccount();
    const current = state(scope);
    if (!Number.isSafeInteger(revision) || revision < current.revision || typeof uploadedStamp !== 'string' ||
        (uploadedStamp !== emptyStamp(scope) && !uploadedStamp.startsWith(scope.generation + ':'))) throw changed();
    const base = generationBase(scope);
    localStorage.setItem(base + 'revision', String(revision));
    localStorage.setItem(base + 'clean', uploadedStamp);
  }

  async function clearCleanCache() {
    const scope = requireAccount();
    const before = state(scope);
    if (before.dirty) return false;
    const next = {...scope, generation: token()};
    await swap(scope, next, before.stamp, false);
    collectRetired(next);
    return true;
  }

  window.AccountStorage = Object.freeze({bind, records, logicalKey, commitRecords, photoMutation, preparePhotos, snapshot, restore, hasGuestData,
    status: () => state(active), photoDatabaseName: () => { assertCurrent(active); return photoName(active); },
    markSynced, clearCleanCache});
})();
