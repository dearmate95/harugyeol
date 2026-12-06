(() => {
  'use strict';

  function emptyLibrary() {
    return {version: 1, records: {}, folders: [{id: 'lectures', name: '강의 자료'}, {id: 'unfiled', name: '미분류'}],
      photoMetadata: [], originals: []};
  }

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  // A remote manifest can reference content that has never been downloaded.
  // Only hashes in that current server revision may be omitted from the map.
  function snapshot(data, remote, ...localSources) {
    const onServer = new Set(remote?.data?.originals.flatMap(file => file.chunks));
    const sources = [remote, ...localSources];
    const chunks = new Map();
    for (const file of data.originals) {
      for (const hash of file.chunks) {
        if (chunks.has(hash)) continue;
        const source = sources.find(item => item?.chunks?.has(hash));
        if (source) chunks.set(hash, source.chunks.get(hash));
        else if (!onServer.has(hash)) throw new Error('사진 원본 일부를 읽지 못했어요. 다시 불러와 주세요.');
      }
    }
    return {data, chunks};
  }

  function mergeFolders(data, source) {
    const byId = new Map(data.folders.map(folder => [folder.id, folder]));
    const nameKey = name => name.normalize('NFC').toLocaleLowerCase('ko');
    const byName = new Map(data.folders.map(folder => [nameKey(folder.name), folder]));
    const reserved = new Set([...byId.keys(), ...source.folders.map(folder => folder.id)]);
    const ids = new Map();
    let nextId = 1;
    const lectures = byId.get('lectures');
    const lectureNameClaimed = lectures && source.folders.some(folder =>
      folder.id !== 'lectures' && nameKey(folder.name) === nameKey(lectures.name));

    for (const folder of source.folders) {
      const sameId = byId.get(folder.id);
      const name = nameKey(folder.name);
      // The default IDs have special meaning in PhotoLibrary. Never recreate a
      // deleted lectures folder, which would also move untouched built-ins.
      if (folder.id === 'unfiled' || (folder.id === 'lectures' && sameId && !lectureNameClaimed)) {
        ids.set(folder.id, folder.id);
      } else if (byName.has(name)) {
        ids.set(folder.id, byName.get(name).id);
      } else {
        let id = folder.id;
        if (sameId || id === 'lectures') {
          do { id = 'topic:import-' + nextId++; } while (reserved.has(id));
        }
        const imported = {id, name: folder.name};
        data.folders.push(imported);
        byId.set(id, imported);
        byName.set(name, imported);
        reserved.add(id);
        ids.set(folder.id, id);
      }
    }
    return ids;
  }

  // Match existing uploads one-to-one. Multiple copies intentionally kept in
  // a guest library stay separate. Prefer copies that already share a folder.
  function matchedUploads(data, source, metadata, folders) {
    const signature = file => JSON.stringify([file.name, file.chunks]);
    const remoteFolders = new Map(data.photoMetadata.map(item => [item.id, item.folderId]));
    const available = new Map();
    for (const file of data.originals) {
      const key = signature(file);
      if (!available.has(key)) available.set(key, {remaining: 0, folders: new Map()});
      const group = available.get(key);
      const folder = remoteFolders.get(file.id);
      group.folders.set(folder, (group.folders.get(folder) || 0) + 1);
      group.remaining++;
    }

    const matched = new Set();
    const otherFolders = [];
    for (const file of source.originals) {
      const group = available.get(signature(file));
      if (!group) continue;
      const folder = folders.get(metadata.get(file.id).folderId);
      const remaining = group.folders.get(folder) || 0;
      if (remaining) {
        group.folders.set(folder, remaining - 1);
        group.remaining--;
        matched.add(file.id);
      } else {
        otherFolders.push({id: file.id, group});
      }
    }
    for (const {id, group} of otherFolders) {
      if (group.remaining > 0) {
        group.remaining--;
        matched.add(id);
      }
    }
    return matched;
  }

  function merge(remote, source) {
    if (!source?.data) throw new TypeError('가져올 기록을 읽지 못했어요.');
    if (!remote?.data) return snapshot(copy(source.data), null, source);
    const data = copy(remote.data);
    for (const [key, value] of Object.entries(source.data.records)) {
      if (!Object.hasOwn(data.records, key)) data.records[key] = value;
    }

    const folders = mergeFolders(data, source.data);
    const seen = new Set(data.photoMetadata.map(item => item.id));
    const metadata = new Map(source.data.photoMetadata.map(item => [item.id, item]));
    for (const item of metadata.values()) {
      if (typeof item.id !== 'string' || seen.has(item.id)) continue;
      // Built-in deletions are tombstones. A remote move or deletion takes precedence.
      data.photoMetadata.push(item.deleted ? {id: item.id, deleted: true} : {id: item.id, folderId: folders.get(item.folderId)});
    }

    const matched = matchedUploads(data, source.data, metadata, folders);
    const reserved = new Set([...seen, ...source.data.originals.map(file => file.id)]);
    let nextId = 1;
    for (const file of source.data.originals) {
      if (matched.has(file.id)) continue;
      const item = metadata.get(file.id);
      let id = file.id;
      if (seen.has(id)) {
        while (reserved.has(nextId)) nextId++;
        id = nextId++;
      }
      data.originals.push({...file, id, chunks: [...file.chunks]});
      data.photoMetadata.push({...item, id, folderId: folders.get(item.folderId)});
      seen.add(id);
      reserved.add(id);
    }
    return snapshot(data, remote, source);
  }

  // Object property and IndexedDB collection order do not represent edits.
  // The sequence of chunks for an individual original does.
  function graphKey(data) {
    const ordered = rows => [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id), 'en'));
    return JSON.stringify([ordered(data.folders), ordered(data.photoMetadata), ordered(data.originals)],
      (_, value) => value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  }

  function reconcile(base, local, remote) {
    if (!local?.data) return null;
    const before = base?.data ?? (base?.version === 1 ? base : emptyLibrary());
    const current = remote?.data ?? emptyLibrary();
    const baseGraph = graphKey(before);
    const localGraph = graphKey(local.data);
    const remoteGraph = graphKey(current);
    if (localGraph !== baseGraph && remoteGraph !== baseGraph && localGraph !== remoteGraph) return null;
    const data = copy(localGraph === baseGraph ? current : local.data);
    const keys = new Set([...Object.keys(before.records), ...Object.keys(local.data.records), ...Object.keys(current.records)]);
    data.records = {};
    for (const key of keys) {
      const original = before.records[key];
      const ours = local.data.records[key];
      const theirs = current.records[key];
      if (ours !== original && theirs !== original && ours !== theirs) return null;
      const value = ours === original ? theirs : ours;
      if (value !== undefined) data.records[key] = value;
    }
    return snapshot(data, remote, local, base);
  }

  const utf8 = new TextEncoder();
  const crcTable = Uint32Array.from({length: 256}, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    return value;
  });

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
    return (crc ^ 0xffffffff) >>> 0;
  }

  function header(length, signature) {
    const view = new DataView(new ArrayBuffer(length));
    view.setUint32(0, signature, true);
    return view;
  }

  // Store compressed image payloads verbatim. Read one bounded chunk at a
  // time for its checksums; Blob parts avoid a second, archive-sized buffer.
  async function backup(snapshotToSave) {
    const {data, chunks} = snapshotToSave;
    const files = [];
    const directory = [];
    let offset = 0;
    let directorySize = 0;
    let count = 0;
    const max32 = 0xffffffff;
    function add(path, bytes, content = bytes) {
      const name = utf8.encode(path);
      const local = header(30, 0x04034b50);
      local.setUint16(4, 20, true);
      local.setUint16(12, 33, true); // DOS date 1980-01-01, ASCII paths.
      local.setUint32(14, crc32(bytes), true);
      local.setUint32(18, bytes.length, true);
      local.setUint32(22, bytes.length, true);
      local.setUint16(26, name.length, true);
      files.push(local.buffer, name, content);

      const central = header(46, 0x02014b50);
      central.setUint16(4, 45, true);
      new Uint8Array(central.buffer, 6, 26).set(new Uint8Array(local.buffer, 4, 26));
      central.setUint32(42, Math.min(offset, max32), true);
      directory.push(central.buffer, name);
      if (offset >= max32) {
        central.setUint16(6, 45, true);
        central.setUint16(30, 12, true);
        const extra = new DataView(new ArrayBuffer(12)); // ZIP64 relative offset only.
        extra.setUint16(0, 1, true);
        extra.setUint16(2, 8, true);
        extra.setBigUint64(4, BigInt(offset), true);
        directory.push(extra.buffer);
        directorySize += extra.byteLength;
      }
      offset += local.byteLength + name.length + bytes.length;
      directorySize += central.byteLength + name.length;
      count++;
    }

    // Export the diary manifest only. Session and account envelopes stay out of the file.
    const manifest = {version: data.version, records: data.records, folders: data.folders,
      photoMetadata: data.photoMetadata, originals: data.originals};
    add('manifest.json', utf8.encode(JSON.stringify(manifest, null, 2)));
    add('README.txt', utf8.encode('하루결 기록 백업\n\nmanifest.json에 일기, 회고, 폴더와 사진 목록이 있습니다. 각 사진은 originals의 해당 항목에 적힌 chunks 순서대로 chunks/ 폴더의 파일을 이어 붙이면 원본으로 복원됩니다. name은 원래 파일명이고 type은 MIME 형식입니다.\n'));
    const sizes = new Map();
    for (const file of data.originals) {
      let size = 0;
      for (const hash of file.chunks) {
        if (!sizes.has(hash)) {
          const part = chunks?.get(hash);
          if (!/^[a-f0-9]{64}$/.test(hash) || !part) throw new Error('사진 조각이 없어 완전한 백업을 만들 수 없어요.');
          const blob = part instanceof Blob ? part : new Blob([part]);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
          if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== hash) {
            throw new Error('사진 조각이 원본과 달라 백업을 중단했어요.');
          }
          add('chunks/' + hash, bytes, blob);
          sizes.set(hash, bytes.length);
        }
        size += sizes.get(hash);
      }
      if (size !== file.size) throw new Error('사진 원본의 크기가 달라 백업을 중단했어요.');
    }
    const endParts = [];
    if (count >= 65535 || offset >= max32 || directorySize >= max32) {
      const zip64 = header(56, 0x06064b50);
      zip64.setBigUint64(4, 44n, true);
      zip64.setUint16(12, 45, true);
      zip64.setUint16(14, 45, true);
      zip64.setBigUint64(24, BigInt(count), true);
      zip64.setBigUint64(32, BigInt(count), true);
      zip64.setBigUint64(40, BigInt(directorySize), true);
      zip64.setBigUint64(48, BigInt(offset), true);
      const locator = header(20, 0x07064b50);
      locator.setBigUint64(8, BigInt(offset + directorySize), true);
      locator.setUint32(16, 1, true);
      endParts.push(zip64.buffer, locator.buffer);
    }
    const end = header(22, 0x06054b50);
    end.setUint16(8, Math.min(count, 65535), true);
    end.setUint16(10, Math.min(count, 65535), true);
    end.setUint32(12, Math.min(directorySize, max32), true);
    end.setUint32(16, Math.min(offset, max32), true);
    const archive = new Blob(files.concat(directory, endParts, [end.buffer]), {type: 'application/zip'});
    const url = URL.createObjectURL(archive);
    const link = document.createElement('a');
    link.href = url;
    link.download = '하루결-계정백업-' + new Date().toISOString().slice(0, 10) + '.zip';
    link.hidden = true;
    document.body.append(link);
    try { link.click(); } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  }

  globalThis.HaruAccountFiles = Object.freeze({merge, reconcile, backup});
})();
