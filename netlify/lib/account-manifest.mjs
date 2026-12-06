export const digestPattern = /^[0-9a-f]{64}$/;
const recordKey = /^(?:(?:three-b-diary\.v1\.day\.|harugyeol\.weekly-note\.)(\d{4}-\d{2}-\d{2})|harugyeol\.monthly-note\.(\d{4}-(?:0[1-9]|1[0-2])))$/;

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fields(value, keys) {
  return object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function validRecords(records) {
  if (!object(records)) return false;
  for (const [key, text] of Object.entries(records)) {
    const match = recordKey.exec(key);
    if (!match || typeof text !== 'string') return false;
    if (match[1]) {
      const date = new Date(match[1] + 'T00:00:00Z');
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== match[1]) return false;
    }
    if (key.startsWith('three-b-diary.')) {
      try { if (!object(JSON.parse(text))) return false; } catch { return false; }
    }
  }
  return true;
}

function validFile(file) {
  return Number.isSafeInteger(file.id) && file.id > 0 && typeof file.name === 'string' &&
    file.name.length > 0 && typeof file.type === 'string' && file.type.length <= 255 &&
    Number.isSafeInteger(file.size) && file.size >= 0;
}

export function validManifest(data) {
  if (!fields(data, ['version', 'records', 'folders', 'photoMetadata', 'originals']) || data.version !== 1 ||
      !validRecords(data.records) || !Array.isArray(data.folders) ||
      !Array.isArray(data.photoMetadata) || !Array.isArray(data.originals)) return false;
  const folders = new Set();
  const names = new Set();
  for (const folder of data.folders) {
    if (!fields(folder, ['id', 'name']) || typeof folder.id !== 'string' || !folder.id ||
        folder.id.length > 128 || folders.has(folder.id) || typeof folder.name !== 'string' ||
        !folder.name.trim() || folder.name.length > 80 || folder.name !== folder.name.trim()) return false;
    const nameKey = folder.name.normalize('NFC').toLocaleLowerCase('ko');
    if (names.has(nameKey) || (folder.id === 'unfiled' && folder.name !== '미분류')) return false;
    folders.add(folder.id);
    names.add(nameKey);
  }
  if (!folders.has('unfiled')) return false;

  const uploads = new Map();
  const ids = new Set();
  for (const photo of data.photoMetadata) {
    if (!object(photo) || ids.has(photo.id)) return false;
    ids.add(photo.id);
    if (typeof photo.id === 'string') {
      if (!/^builtin:[0-7]$/.test(photo.id)) return false;
      if (fields(photo, ['id', 'deleted']) && photo.deleted === true) continue;
      if (!fields(photo, ['id', 'folderId'])) return false;
    } else {
      if (!fields(photo, ['id', 'folderId', 'name', 'type', 'size']) || !validFile(photo)) return false;
      uploads.set(photo.id, photo);
    }
    if (!folders.has(photo.folderId)) return false;
  }
  for (const file of data.originals) {
    if (!fields(file, ['id', 'name', 'type', 'size', 'chunks']) || !validFile(file) ||
        !Array.isArray(file.chunks) || (file.size === 0) !== (file.chunks.length === 0) ||
        !file.chunks.every(hash => typeof hash === 'string' && digestPattern.test(hash))) return false;
    const photo = uploads.get(file.id);
    if (!photo || photo.size !== file.size || photo.type !== file.type || photo.name !== file.name) return false;
    uploads.delete(file.id);
  }
  return uploads.size === 0;
}
