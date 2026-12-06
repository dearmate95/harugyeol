(() => {
  'use strict';

  const storage = window.AccountStorage;
  const plans = new WeakMap();
  const destinations = new WeakMap();
  const prefixes = {
    daily: 'three-b-diary.v1.day.',
    weekly: 'harugyeol.weekly-note.',
    monthly: 'harugyeol.monthly-note.'
  };

  function stale() {
    const error = new Error('미리보기 이후 열어 둔 기록이 바뀌었어요. 파일을 다시 선택해 내용을 확인해 주세요.');
    error.name = 'StaleImportError';
    return error;
  }

  function scope() {
    const state = window.HaruAccount?.getState();
    if (!state?.readyToEdit || state.closingPrivateView || document.getElementById('main').inert ||
        typeof window.haruCanLeaveDiary !== 'function') {
      throw new Error('다이어리를 연 뒤에 파일을 불러올 수 있어요. 설정에서 계정과 저장 상태를 확인해 주세요.');
    }
    return {owner: state.user?.id || null, store: storage.photoDatabaseName()};
  }

  function checkScope(before) {
    const after = scope();
    if (after.owner !== before.owner || after.store !== before.store) throw stale();
  }

  function destination(logical) {
    for (const [view, prefix] of Object.entries(prefixes)) {
      if (logical.startsWith(prefix)) return {view, key: logical.slice(prefix.length)};
    }
    throw new Error('이 파일에서 불러올 기록의 종류를 확인할 수 없어요.');
  }

  function overlayDay(stored, incoming) {
    // Older diary entries may omit fields or use numbers instead of numeric strings.
    // Compare their normalized values; keep extra properties when writing an update.
    const original = JSON.parse(stored);
    if (!original || typeof original !== 'object' || Array.isArray(original)) throw new TypeError();
    const current = window.DiaryData.normalize(original);
    const edited = JSON.parse(incoming);
    const merged = {...original};
    let changed = false;
    for (const [field, value] of Object.entries(edited)) {
      if (field === 'events') {
        if (!value.length || JSON.stringify(value) === JSON.stringify(current.events)) continue;
      } else if (!value.trim() || value === current[field]) continue;
      merged[field] = value;
      changed = true;
    }
    return changed ? JSON.stringify(merged) : stored;
  }

  async function preview(file) {
    const source = scope();
    const workbook = await window.HaruXlsxReader.read(file, window.HaruImportData.sheetNames);
    const input = window.HaruImportData.parse(workbook);
    checkScope(source);
    const expected = new Map();
    const updates = new Map();
    const conflicts = [];
    let added = 0;
    for (const [logical, incoming] of input.records) {
      const current = storage.records.getItem(logical);
      expected.set(logical, current);
      const target = destination(logical);
      let content = incoming;
      if (current !== null && target.view === 'daily') {
        try { content = overlayDay(current, incoming); }
        catch { throw new Error(target.key + '에 저장된 일기를 읽을 수 없어 불러오기를 중단했어요.'); }
      }
      if (content === current) continue;
      const overlaps = current !== null && current.trim() !== '';
      if (overlaps) conflicts.push(target);
      else added++;
      updates.set(logical, {content, overlaps});
    }
    const summary = {counts: input.counts, added, overlaps: conflicts.length, conflicts,
      unchanged: expected.size - updates.size, hasPhotoSheet: input.hasPhotoSheet, owner: source.owner};
    plans.set(summary, {source, expected, updates, busy: false});
    return summary;
  }

  // Prefer a changed daily record, then a weekly or monthly note. Within each
  // type choose the latest period, even when the worksheet was sorted differently.
  function firstRecord(keys) {
    const latest = {};
    for (const logical of keys) {
      const {view, key} = destination(logical);
      if (!latest[view] || latest[view] < key) latest[view] = key;
    }
    for (const view of Object.keys(prefixes)) {
      if (latest[view]) return {view, key: latest[view]};
    }
    return null;
  }

  async function apply(summary, mode) {
    const plan = plans.get(summary);
    if (!plan || plan.busy || !['keep', 'replace'].includes(mode)) throw stale();
    plan.busy = true;
    try {
      checkScope(plan.source);
      if (!window.haruCanLeaveDiary()) throw new Error('입력 중인 기록을 먼저 저장한 뒤 불러와 주세요.');
      const changes = new Map();
      for (const [logical, item] of plan.updates) {
        if (mode === 'replace' || !item.overlaps) changes.set(logical, item.content);
      }
      const applied = await storage.commitRecords(changes, plan.expected, () => checkScope(plan.source));
      const first = firstRecord(changes.size ? changes.keys() : plan.expected.keys());
      if (first) destinations.set(first, plan.source);
      plans.delete(summary);
      return {applied, skipped: plan.expected.size - applied, first, owner: plan.source.owner};
    } catch (error) {
      if (error.name === 'StaleImportError') { plans.delete(summary); throw stale(); }
      if (error.name === 'QuotaExceededError') {
        throw new Error('이 기기의 저장 공간이 부족해 파일을 불러오지 못했어요. 여유 공간을 확보한 뒤 다시 시도해 주세요.');
      }
      throw error;
    } finally { plan.busy = false; }
  }

  function open(target) {
    const original = destinations.get(target);
    if (!original) throw stale();
    checkScope(original);
    window.openImportedDiaryRecord(target);
  }

  window.DiaryImport = Object.freeze({preview, apply, open});
})();
