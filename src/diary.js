(async () => {
  'use strict';

  const data = window.DiaryData;
  const byId = id => document.getElementById(id);
  const main = byId('main');
  const nav = document.querySelector('.topbar nav');
  function unavailable() {
    main.inert = nav.inert = true;
    main.removeAttribute('aria-busy');
    byId('foot-state').textContent = '기록을 열 수 없어요. 설정에서 계정과 기기 저장소를 확인한 뒤 다시 열어 주세요.';
  }
  main.inert = nav.inert = true;
  main.setAttribute('aria-busy', 'true');
  byId('foot-state').textContent = '열어 볼 기록을 확인하고 있어요.';
  try {
    const account = window.HaruAccount;
    if (account?.ready) await account.ready;
    else if (location.protocol !== 'file:') throw new Error();
  } catch {
    unavailable();
    return;
  }
  const userId = window.HaruAccount?.getState()?.user?.id ?? null;
  const signedIn = userId !== null;
  const deviceLabel = signedIn ? '이 기기에 보관' : '브라우저 보관';
  const daily = byId('daily-view');
  const fields = Array.from(daily.querySelectorAll('[data-field]'));
  const events = byId('events');
  const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
  const defaultFoot = signedIn ? '기록은 이 기기에 먼저 저장되고 계정과 동기화됩니다.' :
    '기록은 이 브라우저에 자동 저장됩니다.';
  let selected = initialDay();
  let month = selected.slice(0, 7);
  let view = 'daily';
  let dirty = false;
  let marked = new Set();
  let lastEdited = null;
  const inlineError = document.createElement('p');
  inlineError.className = 'save-line error';
  inlineError.setAttribute('role', 'alert');

  function initialDay() {
    try {
      const saved = history.state?.harugyeolDay;
      if (saved?.userId === userId) return data.shift(saved.date, 0);
    } catch { /* An invalid date or unavailable history falls back to today. */ }
    return data.today();
  }

  function rememberDay() {
    try {
      const state = history.state;
      const saved = state?.harugyeolDay;
      if (saved?.date === selected && saved.userId === userId) return;
      history.replaceState({...state, harugyeolDay: {date: selected, userId}}, '');
    } catch { /* Some embedded viewers restrict changes to the history entry. */ }
  }

  function icon(name) {
    const span = document.createElement('span');
    span.dataset.icon = name;
    span.setAttribute('aria-hidden', 'true');
    return span;
  }

  function setDevice(label, name = 'lock') {
    const device = document.querySelector('.device');
    if (device.dataset.status === label) return;
    device.dataset.status = label;
    device.replaceChildren(icon(name), document.createTextNode(label));
    window.decorateIcons(device);
  }

  function dayLabel(date) {
    const [year, monthNumber, day] = date.split('-').map(Number);
    const weekday = weekdays[new Date(date + 'T12:00:00Z').getUTCDay()];
    return year + '년 ' + monthNumber + '월 ' + day + '일 ' + weekday + '요일';
  }

  function moveMonth(offset) {
    month = data.shiftMonth(month, offset);
    drawCalendar();
  }

  function drawCalendar() {
    const first = month + '-01';
    const grid = document.createDocumentFragment();
    const [year, monthNumber] = month.split('-').map(Number);
    byId('month-label').textContent = year + '년 ' + monthNumber + '월';
    const today = data.today();
    let day = data.week(first)[0];
    for (let i = 0; i < 42; i++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cal-day';
      button.dataset.day = day;
      button.textContent = Number(day.slice(-2));
      button.classList.toggle('outside', !day.startsWith(month));
      button.classList.toggle('today', day === today);
      button.classList.toggle('selected', day === selected);
      button.classList.toggle('sunday', i % 7 === 6);
      button.classList.toggle('recorded', marked.has(day));
      button.setAttribute('aria-pressed', String(day === selected));
      if (day === today) button.setAttribute('aria-current', 'date');
      button.setAttribute('aria-label', dayLabel(day) + (marked.has(day) ? ' · 기록 있음' : ''));
      grid.append(button);
      day = data.shift(day, 1);
      if (i % 7 === 6 && day.slice(0, 7) > month) break;
    }
    byId('cal-grid').replaceChildren(grid);
  }

  function drawMonthPreview() {
    const monthKey = data.reviewMonth(data.today());
    const days = data.monthDays(monthKey);
    const last = days[days.length - 1];
    byId('review-range').textContent = days[0].replaceAll('-', '.') + ' – ' + last.slice(5).replace('-', '.');
    byId('review-small-title').textContent = Number(monthKey.slice(5)) + '월 회고';
    byId('review-count').textContent = days.filter(day => marked.has(day)).length;
    byId('review-total').textContent = '/ ' + days.length + '일';
    const segments = byId('review-segments');
    segments.style.gridTemplateColumns = 'repeat(' + days.length + ', minmax(0,1fr))';
    segments.replaceChildren(...days.map(day => {
      const line = document.createElement('i');
      line.classList.toggle('filled', marked.has(day));
      return line;
    }));
  }

  function drawHero() {
    const isDaily = view === 'daily';
    const title = byId('page-title');
    const caption = byId('cover-caption');
    const dateArea = byId('cover-date');
    title.closest('.cover').classList.toggle('simple', !isDaily);
    byId('jump-scene').hidden = !isDaily;
    caption.hidden = isDaily;
    dateArea.replaceChildren();
    if (isDaily) {
      title.textContent = selected === data.today() ? '오늘의 기록' : '이날의 기록';
      const picker = document.createElement('label');
      picker.className = 'date-pick';
      const input = document.createElement('input');
      input.type = 'date';
      input.value = selected;
      input.setAttribute('aria-label', '기록 날짜 선택');
      input.addEventListener('change', () => {
        if (!input.value || !openDate(input.value)) input.value = selected;
      });
      picker.append(dayLabel(selected), icon('calendar'), input);
      dateArea.append(picker);
      window.decorateIcons(dateArea);
    } else if (view === 'weekly') {
      title.textContent = '주간 회고';
      caption.textContent = '한 주 동안 기억에 남은 장면을 읽고, 다음 주에 이어 갈 일을 골라요.';
    } else if (view === 'monthly') {
      title.textContent = '월간 회고';
      caption.textContent = '한 달의 장면을 다시 읽고, 다음 달에 해 볼 일을 적어요.';
    } else {
      title.textContent = '사진기록';
      caption.textContent = '기억하고 싶은 장면을 주제별 폴더에 모아 두세요.';
    }
  }

  function refreshEventLabels() {
    Array.from(events.children).forEach((row, i) => {
      const n = i + 1;
      row.querySelector('[type=time]').setAttribute('aria-label', '활동 ' + n + ' 시간');
      row.querySelector('[type=text]').setAttribute('aria-label', '활동 ' + n + ' 내용');
      row.querySelector('button').setAttribute('aria-label', '활동 ' + n + ' 삭제');
    });
  }

  function positionEventByTime(input) {
    const row = input.closest('.event-row');
    const previous = row.previousElementSibling;
    const compare = other => data.compareEventTimes(other.querySelector('[type=time]').value, input.value);
    // Move the neighbors so the native time picker keeps its focus and active segment.
    while (row.previousElementSibling && compare(row.previousElementSibling) > 0) {
      row.after(row.previousElementSibling);
    }
    while (row.nextElementSibling && compare(row.nextElementSibling) < 0) {
      row.before(row.nextElementSibling);
    }
    if (row.previousElementSibling !== previous) refreshEventLabels();
  }

  function appendEvent(item = {}) {
    const row = document.createElement('div');
    row.className = 'event-row';
    const time = document.createElement('input');
    time.type = 'time';
    time.value = item.time || '';
    time.addEventListener('change', onDiaryInput);
    const activity = document.createElement('input');
    activity.type = 'text';
    activity.placeholder = '무엇을 했나요?';
    activity.value = item.text || '';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn';
    remove.append(icon('trash'));
    remove.addEventListener('click', () => {
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      if (!events.children.length) appendEvent();
      refreshEventLabels();
      lastEdited = (next || events.firstElementChild).querySelector('[type=text]');
      lastEdited.focus();
      dirty = true;
      save();
    });
    row.append(time, activity, remove);
    events.append(row);
    window.decorateIcons(row);
    return activity;
  }

  function setExample(open) {
    byId('scene-example').hidden = !open;
    byId('example-toggle').setAttribute('aria-expanded', String(open));
    byId('example-toggle').textContent = open ? '예시 닫기' : '작성 예시';
  }

  function readForm() {
    const entry = {};
    for (const field of fields) entry[field.dataset.field] = field.value;
    entry.events = Array.from(events.children, row => ({
      time: row.querySelector('[type=time]').value,
      text: row.querySelector('[type=text]').value
    }));
    return entry;
  }

  function clearError() {
    inlineError.remove();
    daily.querySelectorAll('[aria-invalid]').forEach(field => field.removeAttribute('aria-invalid'));
    byId('foot-state').classList.remove('error');
    byId('foot-state').textContent = defaultFoot;
  }

  function showError(message, field) {
    setDevice('저장 확인 필요');
    if (field) field.setAttribute('aria-invalid', 'true');
    const section = (field || lastEdited)?.closest('.paper') || daily.querySelector('.scene-card');
    if (inlineError.parentNode !== section) section.append(inlineError);
    if (inlineError.textContent !== message) inlineError.textContent = message;
    byId('foot-state').textContent = message;
    byId('foot-state').classList.add('error');
    byId('save-line').textContent = '';
  }

  function save() {
    if (!dirty) return true;
    const invalid = daily.querySelector('input:invalid');
    if (invalid) {
      const message = invalid.id === 'sleep' ? '수면 시간을 0~24시간 사이로 입력해 주세요.' :
        invalid.id === 'steps' ? '걸음 수를 0 이상의 정수로 입력해 주세요.' : '활동 시간을 확인해 주세요.';
      showError(message, invalid);
      return false;
    }
    const entry = readForm();
    try {
      data.put(selected, entry);
    } catch (error) {
      const validation = error instanceof RangeError;
      showError(validation ? error.message : '아직 저장되지 않았어요. 브라우저의 저장 공간과 설정을 확인해 주세요.',
        validation ? lastEdited : null);
      return false;
    }
    dirty = false;
    clearError();
    setDevice('자동 저장됨', 'check');
    const hasRecord = data.hasContent(entry);
    if (hasRecord !== marked.has(selected)) {
      if (hasRecord) marked.add(selected);
      else marked.delete(selected);
      drawCalendar();
      drawMonthPreview();
    }
    const savedMessage = signedIn ? '이 기기에 저장했어요.' : '이 브라우저에 저장했어요.';
    const message = hasRecord ? savedMessage : '기록을 비웠어요.';
    if (byId('save-line').textContent !== message) byId('save-line').textContent = message;
    return true;
  }

  function finishEdits() {
    if (!dirty || save()) return true;
    if (byId('app-settings').open) byId('app-settings').close();
    const focusTarget = daily.querySelector('[aria-invalid]') || lastEdited;
    focusTarget?.focus();
    inlineError.scrollIntoView({block: 'nearest'});
    return false;
  }

  window.haruCanLeaveDiary = () => {
    if (!finishEdits()) return false;
    const pending = window.retryReviewNotes();
    if (!pending) return true;
    if (byId('app-settings').open) byId('app-settings').close();
    try {
      switchView(pending.view);
      const container = byId(pending.view + '-view');
      const render = pending.view === 'weekly' ? window.renderWeekly : window.renderMonthly;
      render(container, pending.key, openDate);
      const note = container.querySelector('.wk-note-input');
      note.focus();
      note.scrollIntoView({block: 'nearest'});
    } catch {
      byId('foot-state').textContent = '회고 메모가 아직 저장되지 않았어요. 이 창에서 기기의 저장 공간을 확인해 주세요.';
    }
    return false;
  };

  window.readDailyDraftForExport = () => {
    if (!dirty) return null;
    if (daily.querySelector('input:invalid')) {
      throw new RangeError('일간 기록에서 입력 오류를 고친 뒤 다시 내보내 주세요.');
    }
    return {date: selected, entry: data.normalize(readForm())};
  };

  function loadDay(entry) {
    dirty = false;
    clearError();
    setDevice(deviceLabel);
    lastEdited = null;
    fields.forEach(field => { field.value = entry[field.dataset.field]; });
    byId('why-panel').open = Boolean(entry.why.trim());
    byId('experiment').closest('details').open = Boolean(entry.experiment.trim());
    events.replaceChildren();
    for (const item of entry.events.length ? entry.events : [{}]) appendEvent(item);
    refreshEventLabels();
    setExample(false);
    byId('daily-ai').replaceChildren(window.createReflectionPrompt({date: selected}));
    byId('save-line').textContent = '';
    drawCalendar();
    drawMonthPreview();
    rememberDay();
  }

  function openDate(date) {
    if (!finishEdits()) return false;
    let entry;
    try {
      data.week(date);
      entry = data.get(date);
    } catch {
      showError('이 날짜의 기록을 열 수 없어요. 날짜와 브라우저 저장소를 확인해 주세요.');
      return false;
    }
    selected = date;
    month = selected.slice(0, 7);
    loadDay(entry);
    if (view !== 'daily') switchView('daily');
    else drawHero();
    return true;
  }

  function switchView(next, period) {
    if ((view === next && !period) || !finishEdits()) return;
    if (view === 'refs') window.clearReferences();
    if (view !== 'daily') byId(view + '-view').replaceChildren();
    view = next;
    setDevice(deviceLabel);
    document.querySelectorAll('nav [data-view]').forEach(button => {
      const active = button.dataset.view === next;
      byId(button.dataset.view + '-view').hidden = !active;
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    drawHero();
    if (next === 'weekly') window.renderWeekly(byId('weekly-view'), period || data.reviewWeek(data.today()), openDate);
    if (next === 'monthly') window.renderMonthly(byId('monthly-view'), period || data.reviewMonth(data.today()), openDate);
    if (next === 'refs') window.renderReferences(byId('refs-view'));
    window.scrollTo({top: 0, behavior: 'instant'});
  }

  window.openDiaryRecord = ({view, key}) => {
    if (!window.haruCanLeaveDiary()) return;
    const dialog = byId('app-settings');
    if (dialog.open) dialog.close();
    if (view === 'daily') {
      if (!openDate(key)) return;
    } else {
      switchView(view, key);
    }
    const heading = byId('page-title');
    heading.tabIndex = -1;
    heading.focus({preventScroll: true});
    window.scrollTo({top: 0, behavior: 'instant'});
  };
  window.openImportedDiaryRecord = window.openDiaryRecord;

  function onDiaryInput(event) {
    if (!event.target.matches('[data-field], .event-row input')) return;
    if (event.target.type === 'time') positionEventByTime(event.target);
    lastEdited = event.target;
    dirty = true;
    save();
  }
  daily.addEventListener('input', onDiaryInput);
  byId('example-toggle').addEventListener('click', () => setExample(byId('scene-example').hidden));
  byId('add-event').addEventListener('click', () => {
    const input = appendEvent();
    refreshEventLabels();
    input.focus();
  });
  byId('jump-scene').addEventListener('click', () => byId('scene').focus());
  byId('prev-month').addEventListener('click', () => moveMonth(-1));
  byId('next-month').addEventListener('click', () => moveMonth(1));
  function chooseCalendarDay(date, focusSelection) {
    if (!openDate(date)) return;
    if (window.matchMedia('(max-width:720px)').matches) {
      const heading = byId('page-title');
      heading.tabIndex = -1;
      heading.focus({preventScroll:true});
      window.scrollTo({top: 0, behavior: 'instant'});
    } else if (focusSelection) {
      byId('cal-grid').querySelector('.selected').focus({preventScroll:true});
    }
  }
  byId('go-today').addEventListener('click', () => chooseCalendarDay(data.today(), false));
  byId('cal-grid').addEventListener('click', event => {
    const button = event.target.closest('[data-day]');
    if (button) chooseCalendarDay(button.dataset.day, true);
  });
  byId('jump-monthly').addEventListener('click', () => switchView('monthly'));
  document.querySelectorAll('nav [data-view]').forEach(button => {
    button.addEventListener('click', () => switchView(button.dataset.view));
  });
  document.querySelector('.brand').addEventListener('click', event => {
    event.preventDefault();
    switchView('daily');
  });
  window.addEventListener('beforeunload', event => {
    if (window.HaruAccount?.getState()?.closingPrivateView) return;
    if (dirty || window.hasUnsavedReviewNotes()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  function refreshRecords(key, restored = false) {
    const dailyChanged = key === null || key.startsWith('three-b-diary.v1.day.');
    if (dailyChanged) {
      marked = new Set(data.dates());
      drawCalendar();
      drawMonthPreview();
      const selectedChanged = key === null || key === 'three-b-diary.v1.day.' + selected;
      if (selectedChanged && !dirty && (restored || !daily.contains(document.activeElement))) {
        loadDay(data.get(selected));
      }
    }
    if (view !== 'weekly' && view !== 'monthly') return;
    const container = byId(view + '-view');
    const note = container.querySelector('.wk-note-input');
    const period = note?.id.split('-note-')[1];
    if (!period || (!restored && note === document.activeElement)) return;
    if (!dailyChanged && key !== 'harugyeol.' + view + '-note.' + period) return;
    const render = view === 'weekly' ? window.renderWeekly : window.renderMonthly;
    render(container, period, openDate);
  }
  function refreshSafely(key, restored, refreshPhotos = restored) {
    try {
      refreshRecords(key, restored);
      if (view === 'refs' && refreshPhotos) window.renderReferences(byId('refs-view'));
    }
    catch { unavailable(); }
  }
  let refreshTimer;
  let pendingKey;
  window.addEventListener('storage', event => {
    if (event.storageArea && event.storageArea !== localStorage) return;
    if (event.key === null) {
      clearTimeout(refreshTimer);
      pendingKey = undefined;
      refreshSafely(null, true);
      return;
    }
    const key = window.AccountStorage ? window.AccountStorage.logicalKey(event.key) : event.key;
    if (!key) return;
    // A large import writes many compatibility keys. Redraw once for the
    // group instead of rebuilding the calendar for every imported row.
    pendingKey = pendingKey === undefined || pendingKey === key ? key : null;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshSafely(pendingKey, false);
      pendingKey = undefined;
    }, 40);
  });
  window.addEventListener('harugyeol:records-imported', () => refreshSafely(null, true, false));
  window.addEventListener('harugyeol:cache-restored', () => refreshSafely(null, true));
  // Closing Settings can return to a history entry from before an imported day was opened.
  window.addEventListener('hashchange', rememberDay);

  window.decorateIcons();
  try {
    marked = new Set(data.dates());
    loadDay(data.get(selected));
  } catch {
    unavailable();
    return;
  }
  drawHero();
  for (const field of fields) field.disabled = false;
  main.inert = nav.inert = false;
  main.removeAttribute('aria-busy');
})();
