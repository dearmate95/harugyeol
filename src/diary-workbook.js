(() => {
  'use strict';

  const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const officeRels = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageRels = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const contentTypes = 'http://schemas.openxmlformats.org/package/2006/content-types';
  const partType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const mimeType = partType + 'sheet';
  const maxCellUnits = 32767;
  const maxRows = 1048576;
  const utf8 = new TextEncoder();

  const styles = declaration + `<styleSheet xmlns="${spreadsheet}">
    <numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="yyyy-mm"/><numFmt numFmtId="166" formatCode="hh:mm"/></numFmts>
    <fonts count="2">
      <font><sz val="11"/><name val="맑은 고딕"/></font>
      <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/></font>
    </fonts>
    <fills count="4">
      <fill><patternFill patternType="none"/></fill>
      <fill><patternFill patternType="gray125"/></fill>
      <fill><patternFill patternType="solid"><fgColor rgb="FF314D3E"/><bgColor indexed="64"/></patternFill></fill>
      <fill><patternFill patternType="solid"><fgColor rgb="FF616968"/><bgColor indexed="64"/></patternFill></fill>
    </fills>
    <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="7">
      <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
      <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
      <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf>
      <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
      <xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
      <xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
      <xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    </cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`;

  function xmlText(value) {
    // Excel treats literal _xHHHH_ as a character escape. Quote its underscore
    // first and encode characters XML 1.0 cannot otherwise represent.
    return value.replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu,
        char => '_x' + char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') + '_')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/\r/g, '&#13;');
  }

  function columnName(index) {
    let name = '';
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
      name = String.fromCharCode(65 + (n - 1) % 26) + name;
    }
    return name;
  }

  function inlineText(value) {
    const segments = value.split(/(_)(?=x[0-9a-f]{4}_)/i).filter(Boolean);
    const textNode = text => `<t xml:space="preserve">${xmlText(text)}</t>`;
    if (segments.length === 1) return textNode(segments[0]);
    // Keep a literal _xHHHH_ across separate text runs. Readers that do not
    // decode Excel escapes will then display it exactly as Excel does.
    return segments.map(text => `<r>${textNode(text)}</r>`).join('');
  }

  function cellXml(ref, value, styleId = 0) {
    if (value === null || value === undefined || value === '') return '';
    if (value instanceof Date) {
      if (!Number.isFinite(value.getTime())) throw new Error('엑셀에 쓸 날짜를 확인해 주세요.');
      const isoDay = value.toISOString().slice(0, 10);
      if (value.getUTCFullYear() >= 1900 && value.getUTCFullYear() <= 9999) {
        const utcDay = Date.parse(isoDay + 'T00:00:00Z');
        let serial = (utcDay - Date.UTC(1899, 11, 31)) / 86400000;
        if (serial >= 60) serial += 1; // Excel's 1900 date system includes a fictitious February 29.
        return `<c r="${ref}" s="2"><v>${serial}</v></c>`;
      }
      value = value.toISOString().split('T')[0];
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return `<c r="${ref}"><v>${value}</v></c>`;
    }
    if (typeof value === 'boolean') return `<c r="${ref}" t="b"><v>${Number(value)}</v></c>`;
    if (typeof value !== 'string') throw new Error('엑셀에 쓸 수 없는 값이 있어요.');
    const style = styleId ? ` s="${styleId}"` : '';
    return `<c r="${ref}"${style} t="inlineStr"><is>${inlineText(value)}</is></c>`;
  }

  function cellParts(value) {
    if (typeof value !== 'string' || value.length <= maxCellUnits) return [value];
    // Keep every character of long diary entries in continuation rows. Avoid
    // splitting an emoji's surrogate pair at a cell boundary.
    const parts = [];
    for (let start = 0; start < value.length;) {
      let end = Math.min(start + maxCellUnits, value.length);
      const last = value.charCodeAt(end - 1);
      if (end < value.length && last >= 0xd800 && last <= 0xdbff) end--;
      parts.push(value.slice(start, end));
      start = end;
    }
    return parts;
  }

  function worksheet({ columns, rows, inputTemplate = false }) {
    if (!columns.length || columns.length > 16384) throw new RangeError('엑셀 시트의 열 개수는 1~16,384개여야 해요.');
    const letters = columns.map((_, i) => columnName(i));
    const widths = [];
    const headers = [];
    const inputStyles = {date: 2, month: 3, time: 4, text: 5};
    columns.forEach(({ header, width = 18, format, role }, i) => {
      if (typeof header !== 'string' || header.length > maxCellUnits ||
          !Number.isFinite(width) || width <= 0 || width > 255) {
        throw new RangeError('엑셀 시트의 열 제목과 너비를 확인해 주세요.');
      }
      const columnStyle = inputTemplate && inputStyles[format] ? ` style="${inputStyles[format]}"` : '';
      widths.push(`<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"${columnStyle}/>`);
      headers.push(cellXml(letters[i] + '1', header, inputTemplate && role === 'reference' ? 6 : 1));
    });
    let n = 1;
    const body = [`<row r="1" ht="25" customHeight="1">${headers.join('')}</row>`];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length > columns.length) throw new RangeError('엑셀 행의 열 개수가 맞지 않아요.');
      const parts = row.map(cellParts);
      const lines = parts.reduce((most, cells) => Math.max(most, cells.length), 1);
      for (let line = 0; line < lines; line++) {
        if (++n > maxRows) throw new RangeError('엑셀 한 시트의 최대 행 수인 1,048,576행을 넘었어요.');
        const cells = parts.map((group, i) => cellXml(letters[i] + n, group[line]));
        body.push(`<row r="${n}">${cells.join('')}</row>`);
      }
    }
    const extent = `A1:${letters[letters.length - 1]}${n}`;
    return declaration + `<worksheet xmlns="${spreadsheet}">
      <dimension ref="${extent}"/>
      <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <sheetFormatPr defaultRowHeight="16"/><cols>${widths.join('')}</cols>
      <sheetData>${body.join('')}</sheetData><autoFilter ref="${extent}"/>
    </worksheet>`;
  }

  const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
    let crc = byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    return crc;
  });

  function crc32(bytes) {
    let checksum = 0xffffffff;
    for (const byte of bytes) checksum = crcTable[(checksum ^ byte) & 0xff] ^ (checksum >>> 8);
    return (checksum ^ 0xffffffff) >>> 0;
  }

  // ZIP32 store method: no compression library, network access or asynchronous
  // encoder. Local headers and central directory share the same CRC and sizes.
  function zip(files) {
    const contents = [];
    const directory = [];
    let offset = 0;
    let directorySize = 0;
    for (const [path, xml] of files) {
      const name = utf8.encode(path);
      const bytes = utf8.encode(xml);
      const local = new Uint8Array(30);
      const record = new DataView(local.buffer);
      record.setUint32(0, 0x04034b50, true);
      record.setUint16(4, 20, true); // ZIP version needed
      record.setUint16(6, 0x0800, true); // UTF-8 filenames
      record.setUint16(12, 33, true); // DOS date: 1980-01-01
      record.setUint32(14, crc32(bytes), true);
      record.setUint32(18, bytes.length, true);
      record.setUint32(22, bytes.length, true);
      record.setUint16(26, name.length, true);
      contents.push(local, name, bytes);

      const central = new Uint8Array(46);
      const entry = new DataView(central.buffer);
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      central.set(local.subarray(4), 6);
      entry.setUint32(42, offset, true);
      directory.push(central, name);
      offset += local.length + name.length + bytes.length;
      directorySize += central.length + name.length;
    }
    if (offset + directorySize >= 0xffffffff) throw new RangeError('4GB 이상의 엑셀 파일은 내보낼 수 없어요.');
    const end = new Uint8Array(22);
    const record = new DataView(end.buffer);
    record.setUint32(0, 0x06054b50, true);
    record.setUint16(8, files.length, true);
    record.setUint16(10, files.length, true);
    record.setUint32(12, directorySize, true);
    record.setUint32(16, offset, true);
    return new Blob([...contents, ...directory, end], { type: mimeType });
  }

  function toBlob(sheets) {
    if (!Array.isArray(sheets) || !sheets.length || sheets.length + 5 >= 65535) {
      throw new RangeError('엑셀로 만들 시트 수를 확인해 주세요.');
    }
    const files = [];
    const names = new Set();
    const sheetRefs = [];
    const links = [];
    const overrides = [];
    sheets.forEach((sheet, i) => {
      const id = i + 1;
      const name = sheet.name;
      if (typeof name !== 'string' || !name.trim() || name.length > 31 ||
          /[\u0000-\u001f\\/:?*\[\]]|^'|'$/u.test(name) || names.has(name.toLowerCase())) {
        throw new RangeError('엑셀 시트 이름을 확인해 주세요.');
      }
      names.add(name.toLowerCase());
      const path = `worksheets/sheet${id}.xml`;
      files.push(['xl/' + path, worksheet(sheet)]);
      sheetRefs.push(`<sheet name="${xmlText(name)}" sheetId="${id}" r:id="rId${id}"/>`);
      links.push(`<Relationship Id="rId${id}" Type="${officeRels}/worksheet" Target="${path}"/>`);
      overrides.push(`<Override PartName="/xl/${path}" ContentType="${partType}worksheet+xml"/>`);
    });
    files.push(
      ['xl/styles.xml', styles],
      ['xl/workbook.xml', declaration + `<workbook xmlns="${spreadsheet}" xmlns:r="${officeRels}"><bookViews><workbookView/></bookViews><sheets>${sheetRefs.join('')}</sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', declaration + `<Relationships xmlns="${packageRels}">${links.join('')}<Relationship Id="styles" Type="${officeRels}/styles" Target="styles.xml"/></Relationships>`],
      ['_rels/.rels', declaration + `<Relationships xmlns="${packageRels}"><Relationship Id="workbook" Type="${officeRels}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['[Content_Types].xml', declaration + `<Types xmlns="${contentTypes}">
        <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
        <Default Extension="xml" ContentType="application/xml"/>
        <Override PartName="/xl/workbook.xml" ContentType="${partType}sheet.main+xml"/>
        <Override PartName="/xl/styles.xml" ContentType="${partType}styles+xml"/>${overrides.join('')}
      </Types>`]
    );
    return zip(files);
  }

  function download(sheets, filename) {
    const url = URL.createObjectURL(toBlob(sheets));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.hidden = true;
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  }

  globalThis.DiaryWorkbook = Object.freeze({ download, toBlob });
})();
