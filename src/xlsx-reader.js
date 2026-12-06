(() => {
  'use strict';

  // Limits apply before parsing XML or allocating dense arrays for sparse cells.
  const MiB = 1024 * 1024;
  const maxFile = 64 * MiB;
  const maxPart = 24 * MiB;
  const maxExpanded = 96 * MiB;
  const sheetNamespaces = ['http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    'http://purl.oclc.org/ooxml/spreadsheetml/main'];
  const relNamespaces = ['http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'http://purl.oclc.org/ooxml/officeDocument/relationships'];
  const packageNamespace = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const contentNamespace = 'http://schemas.openxmlformats.org/package/2006/content-types';
  const spreadsheetType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const utf8 = new TextDecoder('utf-8', {fatal: true});
  const formula = Object.freeze({formula: true});
  const cellError = Object.freeze({error: true});
  const invalid = () => { throw new RangeError('엑셀 파일 구조나 셀 값이 올바르지 않아요.'); };
  const tooLarge = () => { throw new RangeError('이 브라우저에서 가져올 수 있는 엑셀 파일 크기를 넘었어요.'); };

  const crcTable = Uint32Array.from({length: 256}, (_, value) => {
    let crc = value;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    return crc;
  });

  function zipEntries(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = at => view.getUint16(at, true);
    const u32 = at => view.getUint32(at, true);
    // The comment on the end-of-central-directory record can be up to 65535 bytes.
    let end = bytes.length - 22;
    for (; end >= Math.max(0, bytes.length - 65557); end--) {
      if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length) break;
    }
    if (end < Math.max(0, bytes.length - 65557) || u16(end + 4) || u16(end + 6)) invalid();
    const count = u16(end + 10);
    const directory = u32(end + 16);
    if (count > 2048) tooLarge();
    if (!count || count !== u16(end + 8) || directory + u32(end + 12) !== end) invalid();
    let pos = directory;
    let total = 0;
    const entries = new Map();
    const ranges = [];
    for (let i = 0; i < count; i++) {
      if (pos + 46 > end || u32(pos) !== 0x02014b50 || u16(pos + 34)) invalid();
      const flags = u16(pos + 8);
      const method = u16(pos + 10);
      const crc = u32(pos + 16);
      const compressed = u32(pos + 20);
      const size = u32(pos + 24);
      const nameSize = u16(pos + 28);
      const next = pos + 46 + nameSize + u16(pos + 30) + u16(pos + 32);
      const local = u32(pos + 42);
      total += size;
      if (total > maxExpanded) tooLarge();
      if (next > end || local + 30 > directory || u32(local) !== 0x04034b50 ||
          (flags & ~0x080e) || ![0, 8].includes(method) || (method === 0 && compressed !== size) ||
          flags !== u16(local + 6) || method !== u16(local + 8) || nameSize !== u16(local + 26)) invalid();
      const dataStart = local + 30 + nameSize + u16(local + 28);
      let dataEnd = dataStart + compressed;
      if (dataEnd > directory) invalid();
      const name = utf8.decode(bytes.subarray(pos + 46, pos + 46 + nameSize));
      const path = name.endsWith('/') ? name.slice(0, -1) : name;
      if (!path || path.split('/').some(segment => !segment || segment === '.' || segment === '..') ||
          /[\\\x00-\x1f]/.test(name) || entries.has(name) ||
          name !== utf8.decode(bytes.subarray(local + 30, local + 30 + nameSize))) invalid();
      if (flags & 8) {
        if (dataEnd + 12 > directory) invalid();
        if (u32(dataEnd) === 0x08074b50) dataEnd += 4;
        if (dataEnd + 12 > directory || u32(dataEnd) !== crc ||
            u32(dataEnd + 4) !== compressed || u32(dataEnd + 8) !== size) invalid();
        dataEnd += 12;
      } else if (u32(local + 14) !== crc || u32(local + 18) !== compressed || u32(local + 22) !== size) invalid();
      ranges.push([local, dataEnd]);
      entries.set(name, {method, crc, size, dataStart, compressed});
      pos = next;
    }
    if (pos !== end) invalid();
    ranges.sort((a, b) => a[0] - b[0]);
    if (ranges.some(([start], i) => i && start < ranges[i - 1][1])) invalid();
    return entries;
  }

  async function partBytes(archive, entry) {
    if (!entry) invalid();
    if (entry.size > maxPart) tooLarge();
    const packed = archive.subarray(entry.dataStart, entry.dataStart + entry.compressed);
    let bytes = packed;
    if (entry.method === 8) {
      let inflate;
      try { inflate = new DecompressionStream('deflate-raw'); }
      catch { throw new RangeError('압축된 엑셀을 읽으려면 브라우저를 최신 버전으로 업데이트해 주세요.'); }
      const reader = new Blob([packed]).stream().pipeThrough(inflate).getReader();
      bytes = new Uint8Array(entry.size);
      let used = 0;
      try {
        for (;;) {
          const {value, done} = await reader.read();
          if (done) break;
          if (used + value.length > bytes.length) { await reader.cancel(); invalid(); }
          bytes.set(value, used);
          used += value.length;
        }
      } finally { reader.releaseLock(); }
      if (used !== bytes.length) invalid();
    }
    let crc = 0xffffffff;
    for (const b of bytes) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
    if (((crc ^ 0xffffffff) >>> 0) !== entry.crc) invalid();
    return bytes;
  }

  function children(element, tag) {
    return Array.from(element.children).filter(child => child.namespaceURI === element.namespaceURI && child.localName === tag);
  }

  function one(parent, tag, required = false) {
    const matches = children(parent, tag);
    if (matches.length > 1 || (required && !matches.length)) invalid();
    return matches[0];
  }

  function xml(bytes, tag, namespaces) {
    const encoding = bytes[0] === 0xff || (bytes[0] === 60 && bytes[1] === 0) ? 'utf-16le' :
      (bytes[0] === 0xfe || (bytes[0] === 0 && bytes[1] === 60)) ? 'utf-16be' : 'utf-8';
    const text = new TextDecoder(encoding, {fatal: true}).decode(bytes);
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) invalid();
    // Reject unusually dense markup before DOMParser creates millions of nodes.
    let tags = 0;
    for (let i = text.indexOf('<'); i !== -1; i = text.indexOf('<', i + 1)) {
      if (++tags > 800000) tooLarge();
    }
    const root = new DOMParser().parseFromString(text, 'application/xml').documentElement;
    if (root.localName !== tag || !namespaces.includes(root.namespaceURI) ||
        root.getElementsByTagName('parsererror').length) invalid();
    return root;
  }

  function resolvePart(base, target) {
    if (!target || /[?#\\\s]/.test(target) || target.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(target)) invalid();
    const segments = target.startsWith('/') ? [] : base.split('/').slice(0, -1);
    for (const part of target.replace(/^\//, '').split('/')) {
      if (part === '..') { if (!segments.length) invalid(); segments.pop(); }
      else if (part !== '.') {
        if (!part || /%2f|%5c/i.test(part)) invalid();
        segments.push(part);
      }
    }
    return segments.join('/');
  }

  function relations(root, base) {
    const byId = new Map();
    for (const rel of children(root, 'Relationship')) {
      const id = rel.getAttribute('Id');
      if (!id || byId.has(id)) invalid();
      const type = rel.getAttribute('Type');
      const external = rel.getAttribute('TargetMode') === 'External';
      byId.set(id, {type, path: external ? null : () => resolvePart(base, rel.getAttribute('Target'))});
    }
    return byId;
  }

  function isType(link, kind) {
    return link && relNamespaces.some(ns => link.type === ns + '/' + kind);
  }

  function partByType(links, kind, required = true) {
    const matching = [...links.values()].filter(link => isType(link, kind));
    if (matching.length > 1 || (required && !matching.length) || (matching.length && !matching[0].path)) invalid();
    return matching.length ? matching[0].path() : null;
  }

  const unescapeText = text => text.replace(/_x([0-9a-f]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));

  function plainText(node) {
    let value = '';
    for (const child of node.children) {
      if (child.namespaceURI !== node.namespaceURI) continue;
      if (child.localName === 't') value += unescapeText(child.textContent);
      else if (child.localName === 'r') value += unescapeText(one(child, 't', true).textContent);
      // Phonetic runs, formatting and extension properties are not part of the visible text.
    }
    if (value.length > 32767) invalid();
    return value;
  }

  function boolean(raw) {
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
    invalid();
  }

  function isoValue(raw) {
    const match = /^(?:(\d{4}-\d{2}-\d{2})(?:T|$))?(?:(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(?:Z|([+-])(\d{2}):(\d{2}))?$/.exec(raw);
    if (!match || (!match[1] && !match[2]) || raw.includes('T') && !match[2] ||
        +match[2] > 23 || +match[3] > 59 || +match[4] > 59 ||
        +match[6] > 14 || +match[7] > 59 || (+match[6] === 14 && +match[7] !== 0)) invalid();
    if (match[1]) {
      const parsed = new Date(match[1] + 'T00:00:00Z');
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== match[1]) invalid();
    }
    return raw;
  }

  function valueOf(cell, strings) {
    if (one(cell, 'f')) return formula;
    const type = cell.getAttribute('t') || 'n';
    const value = one(cell, 'v');
    if (type === 'inlineStr') {
      const inline = one(cell, 'is');
      if (value) invalid();
      return inline ? plainText(inline) : null;
    }
    if (!value) return null;
    const raw = value.textContent;
    if (type === 'e') return cellError;
    if (type === 's') {
      if (!/^\d+$/.test(raw) || !strings || Number(raw) >= strings.length) invalid();
      return strings[Number(raw)];
    }
    if (type === 'str') return unescapeText(raw);
    if (type === 'd') return isoValue(raw);
    if (type === 'b') return boolean(raw.trim());
    if (type !== 'n' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(raw.trim())) invalid();
    const n = Number(raw);
    if (!Number.isFinite(n)) invalid();
    return n;
  }

  function rowsOf(root, strings, budget) {
    const rows = [];
    const rowNumbers = new Set();
    let previous = 0;
    for (const row of children(one(root, 'sheetData', true), 'row')) {
      const attr = row.getAttribute('r');
      const number = attr == null ? previous + 1 : Number(attr);
      if ((attr != null && !/^\d+$/.test(attr)) || number < 1 || number > 1048576 || rowNumbers.has(number)) invalid();
      rowNumbers.add(number);
      previous = number;
      const values = [];
      let column = -1;
      for (const cell of children(row, 'c')) {
        const address = cell.getAttribute('r');
        if (address != null) {
          const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(address);
          if (!match || Number(match[2]) !== number) invalid();
          column = 0;
          for (const ch of match[1]) column = column * 26 + ch.charCodeAt(0) - 64;
          column--;
        } else column++;
        if (column > 16383 || Object.hasOwn(values, column)) invalid();
        if (column >= values.length) {
          budget.slots += column + 1 - values.length;
          if (budget.slots > 2000000) tooLarge();
        }
        const value = valueOf(cell, strings);
        if (typeof value === 'string') {
          budget.characters += value.length;
          if (value.length > 32767) invalid();
          if (budget.characters > 32 * MiB) tooLarge();
        }
        values[column] = value;
      }
      // Preserve missing cells as null without allocating arrays for unrepresented rows.
      for (let i = 0; i < values.length; i++) if (values[i] === undefined) values[i] = null;
      rows.push({number, values});
      if (++budget.rows > 100000) tooLarge();
    }
    return rows.sort((a, b) => a.number - b.number);
  }

  // Convert a whole Excel day, including the 1904 calendar but excluding the fictitious 1900-02-29.
  function date(serial, date1904 = false) {
    if (!Number.isSafeInteger(serial) || serial < 0 || serial > 2958465 || (!date1904 && serial === 60)) {
      throw new RangeError('엑셀 날짜의 일련번호를 확인해 주세요.');
    }
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
    const days = !date1904 && serial > 60 ? serial - 1 : serial;
    const result = new Date(epoch + days * 86400000);
    if (result.getUTCFullYear() > 9999) throw new RangeError('엑셀 날짜의 범위를 확인해 주세요.');
    return result.toISOString().slice(0, 10);
  }

  // List all names, parse only requested worksheets. Each result row carries its 1-based
  // Excel row number and a 0-based array of column values. Formulas/errors are markers,
  // never evaluated. The importer decides which columns may be read as diary fields.
  async function read(file, wantedSheets) {
    if (!(file instanceof Blob) || file.size < 22) invalid();
    if (file.size > maxFile) tooLarge();
    const wanted = wantedSheets == null ? null : new Set(wantedSheets);
    const archive = new Uint8Array(await file.arrayBuffer());
    try {
      const entries = zipEntries(archive);
      const openXml = async (path, tag, namespaces = sheetNamespaces) =>
        xml(await partBytes(archive, entries.get(path)), tag, namespaces);
      const types = await openXml('[Content_Types].xml', 'Types', [contentNamespace]);
      const byPart = new Map();
      const byExtension = new Map();
      for (const node of types.children) {
        if (node.namespaceURI !== contentNamespace) continue;
        const isPart = node.localName === 'Override';
        if (!isPart && node.localName !== 'Default') invalid();
        const map = isPart ? byPart : byExtension;
        const key = node.getAttribute(isPart ? 'PartName' : 'Extension');
        const type = node.getAttribute('ContentType');
        if (!key || !type || map.has(key)) invalid();
        map.set(key, type);
      }
      const typeOf = part => byPart.get('/' + part) || byExtension.get(part.split('.').pop());
      const rootLinks = relations(await openXml('_rels/.rels', 'Relationships', [packageNamespace]), '');
      const path = partByType(rootLinks, 'officeDocument');
      if (typeOf(path) !== spreadsheetType + 'sheet.main+xml') invalid();
      const workbook = await openXml(path, 'workbook');
      const slash = path.lastIndexOf('/') + 1;
      const relsPath = path.slice(0, slash) + '_rels/' + path.slice(slash) + '.rels';
      const links = relations(await openXml(relsPath, 'Relationships', [packageNamespace]), path);
      const date1904 = boolean(one(workbook, 'workbookPr')?.getAttribute('date1904') ?? '0');
      const names = [];
      const lowerNames = new Set();
      const sheets = new Map();
      const budget = {rows: 0, slots: 0, characters: 0};
      const sharedPath = partByType(links, 'sharedStrings', false);
      let shared;
      for (const sheet of children(one(workbook, 'sheets', true), 'sheet')) {
        const name = unescapeText(sheet.getAttribute('name') || '');
        if (!name || name.length > 31 || lowerNames.has(name.toLowerCase())) invalid();
        names.push(name);
        lowerNames.add(name.toLowerCase());
        if (wanted && !wanted.has(name)) continue;
        const id = relNamespaces.map(ns => sheet.getAttributeNS(ns, 'id')).find(Boolean);
        const link = links.get(id);
        if (!isType(link, 'worksheet') || !link.path) invalid();
        if (!shared && sharedPath) {
          if (typeOf(sharedPath) !== spreadsheetType + 'sharedStrings+xml') invalid();
          shared = children(await openXml(sharedPath, 'sst'), 'si').map(plainText);
        }
        const sheetPath = link.path();
        if (typeOf(sheetPath) !== spreadsheetType + 'worksheet+xml') invalid();
        sheets.set(name, rowsOf(await openXml(sheetPath, 'worksheet'), shared, budget));
      }
      if (!names.length) invalid();
      return {date1904, sheets, names};
    } catch (error) {
      if (error instanceof RangeError && /^[가-힣]/.test(error.message)) throw error;
      invalid();
    }
  }

  window.HaruXlsxReader = Object.freeze({read, date});
})();
