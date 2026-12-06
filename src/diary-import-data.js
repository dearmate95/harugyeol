(() => {
  'use strict';

  const definitions = globalThis.DiarySheets.definitions;
  const sheetKeys = ['daily', 'events', 'weekly', 'monthly'];
  const sheetNames = Object.freeze(sheetKeys.map(key => definitions[key].name));
  const dayPrefix = 'three-b-diary.v1.day.';
  const weeklyPrefix = 'harugyeol.weekly-note.';
  const monthlyPrefix = 'harugyeol.monthly-note.';
  const dailyFields = ['scene', 'why', 'breath', 'brain', 'body', 'sleep', 'steps', 'work', 'discovery', 'question', 'experiment'];

  function blank(value) { return value == null || (typeof value === 'string' && !value.trim()); }

  function issue(sheet, row, message) {
    return new RangeError(sheet.name + ' 시트 ' + row + '행에서 ' + message);
  }

  function readCell(sheet, row, index, fn) {
    try { return fn(row.values[index]); }
    catch (error) { throw issue(sheet, row.number, '‘' + sheet.columns[index].header + '’ 값을 확인해 주세요. ' + error.message); }
  }

  // DiaryWorkbook continues long text on the immediately following worksheet
  // row, possibly splitting one UTF-16 unit early to keep an emoji intact.
  function canContinue(last, next) {
    return typeof last === 'string' && typeof next === 'string' &&
      (last.length === 32767 || (last.length === 32766 && /^[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(next)));
  }

  function* bodyRows(sheet, rows) {
    const headerIndex = rows.findIndex(row => row.values.some(value => !blank(value)));
    if (headerIndex < 0) throw issue(sheet, 1, '열 제목을 찾을 수 없어요.');
    const header = rows[headerIndex];
    const indexes = sheet.columns.map(column => {
      if (column.role === 'reference') return -1;
      const matches = [];
      header.values.forEach((value, i) => {
        if (typeof value === 'string' && value.trim().normalize('NFC') === column.header) matches.push(i);
      });
      if (matches.length > 1) throw issue(sheet, header.number, '‘' + column.header + '’ 열 제목이 두 번 이상 나와요.');
      if (!matches.length && column.role === 'required') {
        throw issue(sheet, header.number, '필수 열 제목 ‘' + column.header + '’을 찾을 수 없어요.');
      }
      return matches[0] ?? -1;
    });

    let previous;
    let lastValues;
    let lastNumber;
    for (let i = headerIndex + 1; i < rows.length; i++) {
      const {number, values: cells} = rows[i];
      const values = indexes.map(column => column < 0 ? null : cells[column] ?? null);
      for (let col = 0; col < values.length; col++) {
        const cell = values[col];
        if (cell != null && !['string', 'boolean', 'number'].includes(typeof cell)) {
          const why = cell.formula ? '셀에 수식이 있어요. 계산된 값을 직접 입력해 주세요.' : '셀의 엑셀 오류를 수정해 주세요.';
          throw issue(sheet, number, '‘' + sheet.columns[col].header + '’ ' + why);
        }
      }

      const filled = values.flatMap((v, col) => v != null && v !== '' ? [col] : []);
      if (previous && number === lastNumber + 1 && blank(values[0]) && filled.length &&
          filled.every(col => sheet.columns[col].format === 'text' && canContinue(lastValues[col], values[col]))) {
        for (const col of filled) previous.values[col] += values[col];
      } else {
        if (previous) yield previous;
        previous = values.every(blank) ? null : {number, values: [...values]};
      }
      lastNumber = number;
      lastValues = values;
    }
    if (previous) yield previous;
  }

  function day(value, date1904) {
    if (typeof value === 'number') return globalThis.HaruXlsxReader.date(value, date1904);
    const match = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2})(?:T00:00(?::00(?:\.0+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/i.exec(value.trim());
    if (!match) throw new RangeError('날짜는 연-월-일 형식이나 시간이 없는 엑셀 날짜로 입력해 주세요.');
    return globalThis.DiaryData.shift(match[1], 0);
  }

  function month(value, date1904) {
    if (typeof value === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value.trim())) return value.trim();
    try { return day(value, date1904).slice(0, 7); }
    catch { throw new RangeError('월은 연-월 형식이나 엑셀 날짜로 입력해 주세요.'); }
  }

  function clock(value) {
    if (blank(value)) return '';
    if (typeof value === 'number' && value >= 0 && value < 1) {
      const raw = value * 1440;
      const minutes = Math.round(raw);
      if (minutes < 1440 && Math.abs(raw - minutes) < 1e-7) {
        return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
      }
    }
    if (typeof value === 'string') {
      const match = /^(\d|[01]\d|2[0-3]):([0-5]\d)(?::00(?:\.0+)?)?$/.exec(value.trim());
      if (match) return match[1].padStart(2, '0') + ':' + match[2];
    }
    throw new RangeError('24시간제 시:분까지 입력해 주세요. 예를 들어 오전 9시 5분은 09:05예요.');
  }

  function text(value) {
    if (blank(value)) return '';
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    return String(value);
  }

  function numeric(value) {
    if (blank(value)) return null;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) &&
        Number.isFinite(Number(value))) return Number(value);
    throw new RangeError('숫자로 입력해 주세요.');
  }

  function unique(seen, key, sheet, row) {
    if (seen.has(key)) throw issue(sheet, row.number, seen.get(key) + '행과 같은 날짜 또는 기간이 반복돼요. 한 행으로 합쳐 주세요.');
    seen.set(key, row.number);
  }

  function parse(workbook) {
    const data = globalThis.DiaryData;
    const records = new Map();
    const days = new Map();
    const activities = new Map();
    const eventOnly = new Set();
    const counts = {days: 0, events: 0, weeks: 0, months: 0};
    let found = false;

    for (const key of sheetKeys) {
      const sheet = definitions[key];
      const rows = workbook.sheets.get(sheet.name);
      if (!rows) continue;
      found = true;
      const seen = new Map();
      for (const row of bodyRows(sheet, rows)) {
        const period = readCell(sheet, row, 0, value =>
          key === 'monthly' ? month(value, workbook.date1904) : day(value, workbook.date1904));
        if (key !== 'events') unique(seen, period, sheet, row);
        if (key === 'daily') {
          const entry = {};
          dailyFields.forEach((field, i) => {
            const col = i + 1;
            if (field === 'sleep' || field === 'steps') {
              entry[field] = readCell(sheet, row, col, value =>
                data.normalize({[field]: numeric(value)})[field]);
            } else entry[field] = text(row.values[col]);
          });
          if (data.hasContent(entry)) days.set(period, data.normalize(entry));
        } else if (key === 'events') {
          const order = readCell(sheet, row, 1, value => {
            const n = numeric(value);
            if (n != null && (!Number.isSafeInteger(n) || n < 1)) throw new RangeError('순서는 1 이상의 정수로 입력해 주세요.');
            return n;
          });
          const time = readCell(sheet, row, 2, clock);
          const activity = text(row.values[3]);
          if (!time && !activity.trim()) continue;
          if (!activities.has(period)) activities.set(period, {orders: new Map(), events: []});
          const group = activities.get(period);
          if (order != null) {
            if (group.orders.has(order)) throw issue(sheet, row.number, group.orders.get(order) + '행과 같은 날짜에 같은 순서가 있어요.');
            group.orders.set(order, row.number);
          }
          group.events.push({order, row: row.number, event: {time, text: activity}});
          counts.events++;
        } else if (key === 'weekly') {
          if (new Date(period + 'T00:00:00Z').getUTCDay() !== 1) throw issue(sheet, row.number, '시작일을 해당 주의 월요일로 입력해 주세요.');
          if (!blank(row.values[1])) {
            readCell(sheet, row, 1, value => {
              if (day(value, workbook.date1904) !== data.shift(period, 6)) throw new RangeError('시작일부터 6일 뒤인 일요일로 입력해 주세요.');
            });
          }
          const note = text(row.values[2]);
          if (note.trim()) { records.set(weeklyPrefix + period, note); counts.weeks++; }
        } else {
          const note = text(row.values[1]);
          if (note.trim()) { records.set(monthlyPrefix + period, note); counts.months++; }
        }
      }
    }
    if (!found) throw new RangeError('가져올 기록 시트를 찾지 못했어요. 하루결 엑셀 양식의 시트 이름을 확인해 주세요.');
    for (const [date, group] of activities) {
      if (!days.has(date)) { eventOnly.add(dayPrefix + date); days.set(date, data.normalize()); }
      group.events.sort((a, b) => {
        const byTime = data.compareEventTimes(a.event.time, b.event.time);
        if (byTime !== 0) return byTime;
        if (a.order == null && b.order == null) return a.row - b.row;
        if (a.order == null) return 1;
        if (b.order == null) return -1;
        return a.order - b.order;
      });
      days.get(date).events = group.events.map(item => item.event);
    }
    for (const [date, entry] of days) records.set(dayPrefix + date, JSON.stringify(entry));
    counts.days = days.size;
    const hasPhotoSheet = workbook.names?.includes(definitions.photos.name) || workbook.sheets.has(definitions.photos.name);
    return {records, eventOnly, counts, hasPhotoSheet};
  }

  globalThis.HaruImportData = Object.freeze({sheetNames, parse});
})();
