(() => {
  'use strict';

  const databaseName = 'harugyeol-reference-photos';
  const defaultFolders = [
    {id: 'lectures', name: '강의 자료'}, {id: 'unfiled', name: '미분류'}
  ];

  function metadata(id, folderId, photo) {
    return {id, folderId, name: photo.name, type: photo.blob.type, size: photo.blob.size};
  }

  function open() {
    return openNamed(window.AccountStorage?.photoDatabaseName() || databaseName);
  }

  function openNamed(name) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 3);
      let blocked = false;
      request.onupgradeneeded = event => {
        // v3 uses the existing stores and prevents v2 clients from reopening them
        // without understanding deleted built-ins and a removable lecture folder.
        if (event.oldVersion >= 2) return;
        const db = request.result;
        if (!event.oldVersion) db.createObjectStore('photos', {keyPath: 'id', autoIncrement: true});
        const folders = db.createObjectStore('folders', {keyPath: 'id'});
        folders.createIndex('nameKey', 'nameKey', {unique: true});
        for (const folder of defaultFolders) folders.add({...folder, nameKey: folder.name});
        const info = db.createObjectStore('photoMetadata', {keyPath: 'id'});
        if (event.oldVersion === 1) {
          // The upgrade transaction creates metadata without rewriting the original photo records.
          const cursorRequest = request.transaction.objectStore('photos').openCursor();
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (!cursor) return;
            info.add(metadata(cursor.primaryKey, 'unfiled', cursor.value));
            cursor.continue();
          };
        }
      };
      request.onblocked = () => {
        blocked = true;
        reject(new DOMException('다른 창의 하루결을 닫고 사진 보관함을 다시 열어 주세요.', 'BlockedError'));
      };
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

  function transaction(db, stores, mode, run) {
    if (mode === 'readwrite' && window.AccountStorage) {
      return window.AccountStorage.photoMutation(db.name, () => runTransaction(db, stores, mode, run));
    }
    return runTransaction(db, stores, mode, run);
  }

  async function runTransaction(db, stores, mode, run) {
    const tx = db.transaction(stores, mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('사진 보관함 작업이 중단되었어요.'));
    });
    try {
      const [value] = await Promise.all([run(tx), done]);
      return value;
    } catch (error) {
      try { tx.abort(); } catch { /* The transaction may have already aborted. */ }
      await done.catch(() => {});
      throw error;
    }
  }

  function visiblePhotos(info, hasLectures) {
    const defaultFolder = hasLectures ? 'lectures' : 'unfiled';
    const byId = new Map(info.map(item => [item.id, item]));
    const builtins = [];
    (window.lectureImages || []).forEach((image, index) => {
      const id = 'builtin:' + index;
      const item = byId.get(id);
      if (image && !item?.deleted) builtins.push({id, folderId: item?.folderId || defaultFolder});
    });
    return builtins.concat(info.filter(item => typeof item.id === 'number'));
  }

  function snapshot(cards, storedFolders, info) {
    const folders = storedFolders.map(({id, name}) => ({id, name, count: 0}));
    const order = id => id === 'lectures' ? 0 : id === 'unfiled' ? 1 : 2;
    folders.sort((a, b) => order(a.id) - order(b.id) || a.name.localeCompare(b.name, 'ko'));
    const byFolder = new Map(folders.map(folder => [folder.id, folder]));
    const photos = [];
    for (const item of visiblePhotos(info, byFolder.has('lectures'))) {
      const folder = byFolder.get(item.folderId);
      if (typeof item.id === 'string') {
        const builtinIndex = Number(item.id.slice('builtin:'.length));
        const card = cards[builtinIndex];
        if (!card) continue;
        photos.push({...item, folderName: folder.name, builtinIndex, name: card[0],
          description: card[1], type: 'image/jpeg', source: '기본 강의'});
      } else {
        photos.push({...item, folderName: folder.name, source: '추가한 사진'});
      }
      folder.count++;
    }
    return {folders, photos};
  }

  function fallback() {
    // Until the database is readable we cannot know which built-ins were removed.
    return {folders: [{id: 'unfiled', name: '미분류', count: 0}], photos: []};
  }

  async function list(db, cards) {
    const [folders, info] = await transaction(db, ['folders', 'photoMetadata'], 'readonly', tx =>
      Promise.all(['folders', 'photoMetadata'].map(name => result(tx.objectStore(name).getAll()))));
    return snapshot(cards, folders, info);
  }

  function editableFolder(id) {
    if (id === 'unfiled') throw new RangeError('미분류 폴더는 항상 보관함에 있어야 해요.');
  }

  function staleFolder() {
    return new DOMException('폴더나 사진 목록이 바뀌었어요. 다시 확인한 뒤 시도해 주세요.', 'StaleFolderError');
  }

  async function verifyFolder(store, id, expectedName) {
    const folder = await result(store.get(id));
    if (!folder || (expectedName !== undefined && expectedName !== folder.name)) throw staleFolder();
  }

  async function writeName(db, id, value, create, expectedName) {
    const name = value.trim().normalize('NFC');
    if (!name || name.length > 80) throw new RangeError('폴더 이름은 1~80자로 입력해 주세요.');
    const folder = {id, name, nameKey: name.toLocaleLowerCase('ko')};
    try {
      await transaction(db, ['folders'], 'readwrite', async tx => {
        const store = tx.objectStore('folders');
        if (!create) await verifyFolder(store, id, expectedName);
        await result(create ? store.add(folder) : store.put(folder));
      });
    } catch (error) {
      if (error.name === 'ConstraintError') throw new RangeError('이미 같은 이름의 폴더가 있어요.');
      throw error;
    }
    return {id, name};
  }

  async function createFolder(db, value) {
    const id = 'topic:' + crypto.getRandomValues(new Uint32Array(4)).join('-');
    return {...await writeName(db, id, value, true), count: 0};
  }

  async function renameFolder(db, id, newName, expectedName) {
    editableFolder(id);
    return writeName(db, id, newName, false, expectedName);
  }

  async function deleteFolder(db, id, options = {}) {
    editableFolder(id);
    const {mode = 'move', targetFolderId = 'unfiled', expectedPhotoIds} = options;
    if (mode !== 'move' && mode !== 'delete') throw new RangeError('사진을 어떻게 할지 선택해 주세요.');
    if (mode === 'move' && id === targetFolderId) throw new RangeError('다른 폴더를 선택해 주세요.');
    if (mode === 'delete' && !Array.isArray(expectedPhotoIds)) throw staleFolder();
    return transaction(db, ['folders', 'photoMetadata', 'photos'], 'readwrite', async tx => {
      const folders = tx.objectStore('folders');
      const info = tx.objectStore('photoMetadata');
      const originals = tx.objectStore('photos');
      await verifyFolder(folders, id, options.expectedName);
      if (mode === 'move') await verifyFolder(folders, targetFolderId, options.expectedTargetName);
      const [allInfo, lectures] = await Promise.all([result(info.getAll()), result(folders.getKey('lectures'))]);
      const members = visiblePhotos(allInfo, Boolean(lectures)).filter(item => item.folderId === id);
      if (expectedPhotoIds !== undefined) {
        const expected = new Set(expectedPhotoIds);
        if (expected.size !== members.length || members.some(item => !expected.has(item.id))) throw staleFolder();
      }
      await Promise.all(members.map(async item => {
        if (mode === 'move') {
          await result(info.put({...item, folderId: targetFolderId}));
        } else if (typeof item.id === 'string') {
          await result(info.put({id: item.id, deleted: true}));
        } else {
          await Promise.all([result(originals.delete(item.id)), result(info.delete(item.id))]);
        }
      }));
      await result(folders.delete(id));
      return {count: members.length};
    });
  }

  async function requireFolder(tx, id) {
    if (await result(tx.objectStore('folders').getKey(id)) === undefined) {
      throw new RangeError('사진을 담을 폴더를 다시 선택해 주세요.');
    }
  }

  async function addPhotos(db, folderId, photos) {
    for (const photo of photos) {
      if (typeof photo.name !== 'string' || !photo.name || !(photo.blob instanceof Blob)) {
        throw new TypeError('추가할 사진 파일을 확인해 주세요.');
      }
    }
    const prepared = window.AccountStorage ? await window.AccountStorage.preparePhotos(db.name, photos) : photos;
    return transaction(db, ['photos', 'photoMetadata', 'folders'], 'readwrite', async tx => {
      await requireFolder(tx, folderId);
      const originals = tx.objectStore('photos');
      const info = tx.objectStore('photoMetadata');
      return Promise.all(prepared.map(async photo => {
        const original = {name: photo.name, blob: photo.blob};
        if (photo.parts) original.parts = photo.parts;
        const id = await result(originals.add(original));
        await result(info.add(metadata(id, folderId, photo)));
        return id;
      }));
    });
  }

  async function getBlob(db, id) {
    const photo = await transaction(db, ['photos'], 'readonly', tx =>
      result(tx.objectStore('photos').get(id)));
    if (!photo) throw new RangeError('보관함에서 사진을 찾을 수 없어요.');
    return photo.blob;
  }

  function movePhoto(db, id, folderId) {
    return transaction(db, ['folders', 'photoMetadata'], 'readwrite', async tx => {
      await requireFolder(tx, folderId);
      const info = tx.objectStore('photoMetadata');
      let photo = await result(info.get(id));
      if (photo?.deleted) throw staleFolder();
      if (!photo) {
        const builtin = typeof id === 'string' && /^builtin:(0|[1-9]\d*)$/.test(id)
          && window.lectureImages?.[Number(id.slice('builtin:'.length))];
        if (!builtin) throw new RangeError('이동할 사진을 찾을 수 없어요.');
        photo = {id};
      }
      await result(info.put({...photo, folderId}));
    });
  }

  async function hasGuestChanges() {
    const db = await openNamed(databaseName);
    try {
      const [folders, metadataCount, originalCount] = await runTransaction(db,
        ['folders', 'photoMetadata', 'photos'], 'readonly', tx => Promise.all([
          result(tx.objectStore('folders').getAll()),
          result(tx.objectStore('photoMetadata').count()),
          result(tx.objectStore('photos').count())
        ]));
      return metadataCount > 0 || originalCount > 0 || folders.length !== defaultFolders.length ||
        defaultFolders.some(expected => !folders.some(item => item.id === expected.id && item.name === expected.name));
    } finally { db.close(); }
  }

  async function exportRaw(name) {
    const db = await openNamed(name);
    const stores = ['folders', 'photoMetadata', 'photos'];
    try {
      const [folders, photoMetadata, photos] = await runTransaction(db, stores, 'readonly', tx =>
        Promise.all(stores.map(store => result(tx.objectStore(store).getAll()))));
      return {folders: folders.map(({id, name}) => ({id, name})), photoMetadata, photos};
    } finally { db.close(); }
  }

  async function restoreRaw(name, {folders, photoMetadata, photos}) {
    const db = await openNamed(name);
    try {
      await runTransaction(db, ['folders', 'photoMetadata', 'photos'], 'readwrite', async tx => {
        const folderStore = tx.objectStore('folders');
        await result(folderStore.clear());
        await Promise.all([
          ...folders.map(folder => result(folderStore.add({...folder, nameKey: folder.name.normalize('NFC').toLocaleLowerCase('ko')}))),
          ...photoMetadata.map(photo => result(tx.objectStore('photoMetadata').add(photo))),
          ...photos.map(photo => result(tx.objectStore('photos').add(photo)))
        ]);
      });
    } finally { db.close(); }
  }

  window.PhotoLibrary = Object.freeze({open, hasGuestChanges, exportRaw, restoreRaw, fallback, list, createFolder, renameFolder, deleteFolder,
    addPhotos, getBlob, movePhoto});
})();
