(() => {
  'use strict';

  const prefix = 'three-b-diary.v1.day.';
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const textFields = ['breath', 'brain', 'body', 'scene', 'why', 'discovery', 'question', 'experiment', 'work'];

  function today() {
    const now = new Date();
    const year = String(now.getFullYear()).padStart(4, '0');
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return [year, month, day].join('-');
  }

  function parseDay(date) {
    if (typeof date !== 'string' || !datePattern.test(date)) {
      throw new RangeError('날짜 형식을 확인해 주세요.');
    }
    const parsed = new Date(date + 'T12:00:00Z');
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new RangeError('달력에 있는 날짜를 선택해 주세요.');
    }
    return parsed;
  }

  function shift(date, days) {
    if (!Number.isInteger(days)) throw new RangeError('날짜 이동은 하루 단위로 계산해요.');
    const parsed = parseDay(date);
    parsed.setUTCDate(parsed.getUTCDate() + days);
    const result = parsed.toISOString().slice(0, 10);
    if (!datePattern.test(result)) throw new RangeError('표시할 수 있는 날짜 범위를 벗어났어요.');
    return result;
  }

  function week(date) {
    const weekday = parseDay(date).getUTCDay();
    const monday = shift(date, -((weekday + 6) % 7));
    return Array.from({ length: 7 }, (_, offset) => shift(monday, offset));
  }

  function reviewWeek(date) {
    const daysSinceSunday = parseDay(date).getUTCDay();
    return shift(date, -daysSinceSunday - 6);
  }

  function shiftMonth(monthKey, offset) {
    if (!Number.isInteger(offset)) throw new RangeError('월 이동은 한 달 단위로 계산해요.');
    const first = parseDay(monthKey + '-01');
    first.setUTCMonth(first.getUTCMonth() + offset);
    const result = first.toISOString().slice(0, 10);
    if (!datePattern.test(result)) throw new RangeError('표시할 수 있는 월 범위를 벗어났어요.');
    return result.slice(0, 7);
  }

  function monthLength(monthKey) {
    const last = parseDay(monthKey + '-01');
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    return last.getUTCDate();
  }

  function monthDays(monthKey) {
    return Array.from({ length: monthLength(monthKey) }, (_, index) =>
      monthKey + '-' + String(index + 1).padStart(2, '0'));
  }

  function reviewMonth(date) {
    const parsed = parseDay(date);
    const monthKey = date.slice(0, 7);
    return parsed.getUTCDate() === monthLength(monthKey) ? monthKey : shiftMonth(monthKey, -1);
  }

  function textValue(value) {
    return typeof value === 'string' ? value : '';
  }

  function numberField(value, field) {
    if (value == null || (typeof value === 'string' && value.trim() === '')) return '';
    const numeric = Number(value);
    const validType = typeof value === 'number' || typeof value === 'string';
    if (field === 'steps') {
      if (!validType || !Number.isSafeInteger(numeric) || numeric < 0) {
        throw new RangeError('걸음 수는 0 이상의 정수로 입력해 주세요.');
      }
    } else if (!validType || !Number.isFinite(numeric) || numeric < 0 || numeric > 24) {
      throw new RangeError('수면 시간은 0~24시간 사이로 입력해 주세요.');
    }
    return String(numeric);
  }

  function compareEventTimes(left, right) {
    // Valid times are zero-padded HH:MM. Untimed activities follow 23:59.
    return (left || '24:00').localeCompare(right || '24:00');
  }

  function normalize(raw = {}) {
    const entry = {};
    for (const field of textFields) entry[field] = textValue(raw[field]);
    entry.sleep = numberField(raw.sleep, 'sleep');
    entry.steps = numberField(raw.steps, 'steps');
    entry.events = [];
    if (Array.isArray(raw.events)) {
      for (const item of raw.events) {
        if (!item) continue;
        const time = textValue(item.time);
        if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
          throw new RangeError('활동 시간을 24시간 형식으로 입력해 주세요.');
        }
        const text = textValue(item.text);
        if (time || text.trim()) entry.events.push({ time, text });
      }
      entry.events.sort((a, b) => compareEventTimes(a.time, b.time));
    }
    return entry;
  }

  function hasContent(raw) {
    if (!raw) return false;
    const entry = normalize(raw);
    return textFields.some(field => entry[field].trim()) ||
      entry.sleep !== '' || entry.steps !== '' ||
      entry.events.some(event => event.text.trim() || event.time);
  }

  function readableStorage() {
    try {
      const storage = globalThis.localStorage;
      return storage ? globalThis.AccountStorage?.records || storage : null;
    } catch {
      // A privacy setting can block localStorage on file URLs. Writing still reports the error.
      return null;
    }
  }

  function get(date) {
    parseDay(date);
    const storage = readableStorage();
    const saved = storage ? storage.getItem(prefix + date) : null;
    return normalize(saved === null ? {} : JSON.parse(saved));
  }

  function put(date, raw) {
    parseDay(date);
    const entry = normalize(raw);
    const storage = readableStorage();
    if (!storage) throw new Error('이 브라우저에서 기록을 저장할 수 없어요.');
    const key = prefix + date;
    if (hasContent(entry)) storage.setItem(key, JSON.stringify(entry));
    else storage.removeItem(key);
  }

  function dates() {
    const storage = readableStorage();
    if (!storage) return [];
    const result = [];
    const keys = typeof storage.keys === 'function' ? storage.keys() : Array.from({length: storage.length}, (_, i) => storage.key(i));
    for (const key of keys) {
      if (!key || !key.startsWith(prefix)) continue;
      const date = key.slice(prefix.length);
      if (datePattern.test(date) && hasContent(get(date))) result.push(date);
    }
    return result.sort();
  }

  function summarize(days, readEntry = get) {
    const result = {
      days: 0, breath: 0, brain: 0, body: 0, scenes: 0,
      stepsMean: null, sleepMean: null, stepsCount: 0, sleepCount: 0
    };
    let stepsTotal = 0;
    let sleepTotal = 0;
    for (const day of days) {
      const entry = readEntry(day);
      if (!entry) continue;
      if (hasContent(entry)) result.days++;
      if (entry.breath.trim()) result.breath++;
      if (entry.brain.trim()) result.brain++;
      if (entry.body.trim() || entry.sleep !== '' || entry.steps !== '') result.body++;
      if (entry.scene.trim()) result.scenes++;
      if (entry.steps !== '') {
        stepsTotal += Number(entry.steps);
        result.stepsCount++;
      }
      if (entry.sleep !== '') {
        sleepTotal += Number(entry.sleep);
        result.sleepCount++;
      }
    }
    if (result.stepsCount) result.stepsMean = stepsTotal / result.stepsCount;
    if (result.sleepCount) result.sleepMean = sleepTotal / result.sleepCount;
    return result;
  }

  function summaryMonth(monthKey, readEntry) {
    return summarize(monthDays(monthKey), readEntry);
  }

  function summaryWeek(date, readEntry) {
    return summarize(week(date), readEntry);
  }

  globalThis.DiaryData = Object.freeze({
    today, shift, week, reviewWeek, monthDays, shiftMonth, reviewMonth,
    get, put, dates, normalize, compareEventTimes, hasContent, summaryMonth, summaryWeek
  });
})();
