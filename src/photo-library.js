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
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 2);
      let blocked = false;
      request.onupgradeneeded = event => {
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

  async function transaction(db, stores, mode, run) {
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

  function snapshot(cards, storedFolders, info) {
    const folders = storedFolders.map(({id, name}) => ({id, name, count: 0}));
    const order = id => id === 'lectures' ? 0 : id === 'unfiled' ? 1 : 2;
    folders.sort((a, b) => order(a.id) - order(b.id) || a.name.localeCompare(b.name, 'ko'));
    const byFolder = new Map(folders.map(folder => [folder.id, folder]));
    const byPhoto = new Map(info.map(item => [item.id, item]));
    const photos = [];
    function append(folderId, item) {
      const folder = byFolder.get(folderId);
      photos.push({...item, folderId, folderName: folder.name});
      folder.count++;
    }
    cards.forEach(([name, description], builtinIndex) => {
      if (!window.lectureImages?.[builtinIndex]) return;
      const id = 'builtin:' + builtinIndex;
      append(byPhoto.get(id)?.folderId || 'lectures',
        {id, builtinIndex, name, description, type: 'image/jpeg', source: '기본 강의'});
    });
    for (const item of info) {
      if (typeof item.id === 'number') append(item.folderId, {...item, source: '추가한 사진'});
    }
    return {folders, photos};
  }

  function fallback(cards) {
    return snapshot(cards, defaultFolders, []);
  }

  async function list(db, cards) {
    const [folders, info] = await transaction(db, ['folders', 'photoMetadata'], 'readonly', tx =>
      Promise.all(['folders', 'photoMetadata'].map(name => result(tx.objectStore(name).getAll()))));
    return snapshot(cards, folders, info);
  }

  async function createFolder(db, value) {
    const name = value.trim().normalize('NFC');
    if (!name || name.length > 80) throw new RangeError('폴더 이름은 1~80자로 입력해 주세요.');
    const id = 'topic:' + crypto.getRandomValues(new Uint32Array(4)).join('-');
    try {
      await transaction(db, ['folders'], 'readwrite', tx =>
        result(tx.objectStore('folders').add({id, name, nameKey: name.toLocaleLowerCase('ko')})));
    } catch (error) {
      if (error.name === 'ConstraintError') throw new RangeError('이미 같은 이름의 폴더가 있어요.');
      throw error;
    }
    return {id, name, count: 0};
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
    return transaction(db, ['photos', 'photoMetadata', 'folders'], 'readwrite', async tx => {
      await requireFolder(tx, folderId);
      const originals = tx.objectStore('photos');
      const info = tx.objectStore('photoMetadata');
      return Promise.all(photos.map(async photo => {
        const id = await result(originals.add({name: photo.name, blob: photo.blob}));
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
      if (!photo) {
        const builtin = typeof id === 'string' && /^builtin:(0|[1-9]\d*)$/.test(id)
          && window.lectureImages?.[Number(id.slice('builtin:'.length))];
        if (!builtin) throw new RangeError('이동할 사진을 찾을 수 없어요.');
        photo = {id};
      }
      await result(info.put({...photo, folderId}));
    });
  }

  window.PhotoLibrary = Object.freeze({open, fallback, list, createFolder, addPhotos, getBlob, movePhoto});
})();
