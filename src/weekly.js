(function () {
  'use strict';

  const weekDays = ['월', '화', '수', '목', '금', '토', '일'];
  const routineLabels = [
    ['breath', 'Breath', '나를 돌본 날'],
    ['brain', 'Brain', '배우고 생각한 날'],
    ['body', 'Body', '몸을 기록한 날']
  ];
  const numberFormat = new Intl.NumberFormat('ko-KR');
  const unsavedNotes = new Map();
  const noteStorage = () => window.AccountStorage?.records || localStorage;

  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function button(label, className, onClick) {
    const node = element('button', className, label);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  function dateParts(date) {
    return date.split('-').map(Number);
  }

  function monthTitle(key) {
    const [year, month] = dateParts(key);
    return year + '년 ' + month + '월';
  }

  function shortDate(day) {
    const [, month, monthDay] = dateParts(day);
    return month + '/' + monthDay;
  }

  function weekTitle(key) {
    const days = window.DiaryData.week(key);
    const [startYear, firstMonth, firstDay] = dateParts(days[0]);
    const [endYear, lastMonth, lastDay] = dateParts(days[6]);
    const yearLabel = startYear === endYear ? '' : endYear + '년 ';
    const monthLabel = firstMonth === lastMonth && startYear === endYear ? '' : lastMonth + '월 ';
    return startYear + '년 ' + firstMonth + '월 ' + firstDay + '일 – ' + yearLabel + monthLabel + lastDay + '일';
  }

  const monthly = {
    name: 'month', notePrefix: 'harugyeol.monthly-note.', title: monthTitle,
    previous: '이전 달', next: '다음 달', current: '이달', duration: '한 달',
    first: '0000-01', last: '9999-12',
    hint: '말일에는 당월, 다음 달 1일에는 전월 기록을 돌아봐요.',
    days: key => window.DiaryData.monthDays(key),
    move: (key, offset) => window.DiaryData.shiftMonth(key, offset),
    summary: key => window.DiaryData.summaryMonth(key)
  };
  const weekly = {
    name: 'week', notePrefix: 'harugyeol.weekly-note.', title: weekTitle,
    previous: '이전 주', next: '다음 주', current: '한 주', duration: '한 주',
    first: '0000-01-03', last: '9999-12-20',
    hint: '월요일부터 일요일까지가 한 주예요. 일요일에는 오늘 끝나는 주, 그 밖의 날에는 지난주가 먼저 열려요.',
    days: key => window.DiaryData.week(key),
    move: (key, offset) => window.DiaryData.shift(key, 7 * offset),
    summary: key => window.DiaryData.summaryWeek(key)
  };

  function saveNote(key, text) {
    if (text.trim()) noteStorage().setItem(key, text);
    else noteStorage().removeItem(key);
    unsavedNotes.delete(key);
  }

  window.hasUnsavedReviewNotes = () => unsavedNotes.size > 0;
  window.retryReviewNotes = () => {
    for (const [key, text] of unsavedNotes) {
      try { saveNote(key, text); }
      catch {
        const period = key.startsWith(weekly.notePrefix) ? weekly : monthly;
        return {view: period === weekly ? 'weekly' : 'monthly', key: key.slice(period.notePrefix.length)};
      }
    }
    return null;
  };

  window.readReviewNotesForExport = () => {
    const keys = new Set(unsavedNotes.keys());
    const storage = noteStorage();
    const savedKeys = typeof storage.keys === 'function' ? storage.keys() : Array.from({length: storage.length}, (_, i) => storage.key(i));
    for (const key of savedKeys) keys.add(key);
    const sortedKeys = Array.from(keys).sort();
    const notes = {week: [], month: []};
    for (const period of [weekly, monthly]) {
      const pattern = period === weekly ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{4}-(?:0[1-9]|1[0-2])$/;
      for (const key of sortedKeys) {
        if (!key?.startsWith(period.notePrefix)) continue;
        const date = key.slice(period.notePrefix.length);
        if (!pattern.test(date)) continue;
        const note = unsavedNotes.has(key) ? unsavedNotes.get(key) : noteStorage().getItem(key);
        if (note?.trim()) notes[period.name].push([date, note]);
      }
    }
    return notes;
  };

  function sleepDuration(meanHours) {
    const minutes = Math.round(meanHours * 60);
    const hours = Math.floor(minutes / 60);
    return minutes % 60 ? hours + '시간 ' + (minutes % 60) + '분' : hours + '시간';
  }

  function observation(period, key, days, entries, summary) {
    if ((summary.stepsCount >= 2 || summary.sleepCount >= 2) && key > period.first) {
      const priorKey = period.move(key, -1);
      const prior = period.summary(priorKey);
      const metric = summary.stepsCount >= 2 && prior.stepsCount >= 2 ? 'steps' :
        summary.sleepCount >= 2 && prior.sleepCount >= 2 ? 'sleep' : '';
      if (metric) {
        const value = metric === 'sleep' ? sleepDuration : n => numberFormat.format(Math.round(n)) + '보';
        const count = metric + 'Count';
        const mean = metric + 'Mean';
        const label = metric === 'sleep' ? '평균 수면' : '평균 걸음 수';
        const box = element('div', 'wk-observation');
        const before = period.title(priorKey);
        const now = period.title(key);
        box.append(element('p', '', '기록한 날의 ' + label + ' · ' + before + ' ' + value(prior[mean]) +
          '(' + prior[count] + '일), ' + now + ' ' + value(summary[mean]) + '(' + summary[count] + '일)'));
        const details = element('details', 'wk-evidence');
        const priorDates = period.days(priorKey).filter(day => window.DiaryData.get(day)[metric] !== '');
        const currentDates = days.filter((_, i) => entries[i][metric] !== '');
        details.append(element('summary', '', '평균을 낸 날짜'),
          element('p', '', before + ' · ' + priorDates.map(shortDate).join(', ')),
          element('p', '', now + ' · ' + currentDates.map(shortDate).join(', ')));
        box.append(details);
        return box;
      }
    }
    const shared = days.filter((_, i) => entries[i].breath.trim() && entries[i].brain.trim());
    if (shared.length < 2) return null;
    return element('p', 'wk-observation', '돌봄과 배움을 함께 적은 날은 ' + shared.map(shortDate).join(' · ') +
      ', 모두 ' + shared.length + '일이에요.');
  }

  function accountNoteStatus() {
    const indicator = document.getElementById('account-indicator');
    return indicator?.textContent && !indicator.hidden ? '이 기기에 저장됨 · ' + indicator.textContent : '이 기기에 저장됨';
  }

  // Account settings update the shared indicator when an upload finishes or
  // connectivity changes. Reflect that same state alongside visible saved notes.
  window.addEventListener('haru:account', () => queueMicrotask(() => {
    for (const node of document.querySelectorAll('[data-account-note-saved]')) {
      const message = accountNoteStatus();
      if (node.textContent !== message) node.textContent = message;
    }
  }));

  function reviewNote(period, dateKey) {
    const key = period.notePrefix + dateKey;
    const section = element('section', 'wk-panel wk-note');
    const label = element('label', 'wk-title', period.next + '에 해 볼 한 가지');
    const field = element('textarea', 'wk-note-input');
    const status = element('p', 'wk-note-status');
    field.id = period.name + '-note-' + dateKey;
    label.htmlFor = field.id;
    field.rows = 2;
    field.placeholder = '예) 수요일 점심 뒤에 휴대폰을 놓고 10분 걷기';
    status.setAttribute('role', 'status');
    const signedIn = Boolean(window.HaruAccount?.getState?.()?.user);
    function savedMessage() {
      const filled = Boolean(field.value.trim());
      status.toggleAttribute('data-account-note-saved', filled && signedIn);
      if (signedIn) return filled ? accountNoteStatus() : '입력하면 이 기기에 저장돼요.';
      return filled ? '이 브라우저에 저장됨' : '입력하면 이 브라우저에 저장돼요.';
    }
    try {
      field.value = unsavedNotes.has(key) ? unsavedNotes.get(key) : (noteStorage().getItem(key) || '');
      status.textContent = unsavedNotes.has(key)
        ? '저장 공간을 확인해 주세요. 이 메모는 아직 저장되지 않았어요.'
        : savedMessage();
    } catch (error) {
      field.disabled = true;
      status.textContent = '메모를 불러올 수 없어요. 브라우저의 저장 설정을 확인해 주세요.';
    }
    field.addEventListener('input', () => {
      let message;
      try {
        saveNote(key, field.value);
        message = savedMessage();
      } catch (error) {
        status.removeAttribute('data-account-note-saved');
        unsavedNotes.set(key, field.value);
        message = '저장 공간을 확인해 주세요. 이 메모는 아직 저장되지 않았어요.';
      }
      if (status.textContent !== message) status.textContent = message;
    });
    section.append(label, field, status);
    return section;
  }

  function renderReview(container, period, key, onOpenDay) {
    const data = window.DiaryData;
    const currentDay = data.today();
    const days = period.days(key);
    const entries = days.map(day => data.get(day));
    const summary = period.summary(key);
    const firstColumn = (new Date(days[0] + 'T12:00:00Z').getUTCDay() + 6) % 7;
    const root = element('div', 'weekly-view ' + period.name + '-review');
    const calendar = element('section', 'wk-strip');
    const stripHead = element('div', 'wk-strip-head');
    const title = element('h2', 'wk-range', period.title(key));
    title.id = period.name + '-calendar-heading';
    title.tabIndex = -1;
    calendar.setAttribute('aria-labelledby', title.id);
    const nav = element('div', 'wk-controls');

    function openPeriod(targetKey) {
      renderReview(container, period, targetKey, onOpenDay);
      container.querySelector('.wk-range').focus();
    }

    const previous = button(period.previous, 'wk-compact wk-prev', () => openPeriod(period.move(key, -1)));
    const next = button(period.next, 'wk-compact wk-next', () => openPeriod(period.move(key, 1)));
    previous.disabled = key === period.first;
    next.disabled = key === period.last;
    nav.append(previous);
    if (period === weekly) {
      const currentWeek = data.week(currentDay)[0];
      const jump = button('이번 주', 'wk-compact wk-current', () => openPeriod(currentWeek));
      jump.disabled = key === currentWeek;
      jump.setAttribute('aria-label', '이번 주 ' + weekTitle(currentWeek));
      nav.append(jump);
    }
    nav.append(next);
    stripHead.append(title, nav);
    calendar.append(stripHead, element('p', 'wk-cutoff', period.hint));

    const dateGrid = element('div', 'wk-days');
    const spansMultipleMonths = days[0].slice(0, 7) !== days[days.length - 1].slice(0, 7);
    weekDays.forEach(weekday => dateGrid.append(element('span', 'wk-weekday', weekday)));
    for (let i = 0; i < firstColumn; i++) dateGrid.append(element('span', 'wk-filler'));
    days.forEach((day, index) => {
      const hasEntry = data.hasContent(entries[index]);
      const [year, month, dayNumber] = dateParts(day);
      const tile = button('', 'wk-day', () => onOpenDay(day));
      tile.classList.toggle('wk-written', hasEntry);
      tile.setAttribute('aria-label', year + '년 ' + month + '월 ' + dayNumber + '일 ' +
        weekDays[(firstColumn + index) % 7] + '요일 · ' + (hasEntry ? '기록 열기' : '새 기록 쓰기'));
      if (day === currentDay) tile.setAttribute('aria-current', 'date');
      const marker = element('span', 'wk-marker');
      marker.setAttribute('aria-hidden', 'true');
      tile.append(element('span', 'wk-day-num', spansMultipleMonths ? shortDate(day) : dayNumber), marker);
      dateGrid.append(tile);
    });
    const legend = element('p', 'wk-legend', '기록한 날 ' + summary.days + ' / ' + days.length + '일');
    calendar.append(dateGrid, legend);

    const spread = element('div', 'wk-spread');
    const routinePanel = element('section', 'wk-panel wk-routines');
    routinePanel.append(element('h2', 'wk-title', period.current + '의 3B'));
    routineLabels.forEach(([key, label, description]) => {
      const row = element('div', 'wk-routine');
      const text = element('div', 'wk-routine-text');
      const category = element('span', 'wk-routine-label');
      category.append(element('strong', 'wk-routine-name', label), element('span', '', description));
      text.append(category, element('span', 'wk-routine-total', summary[key] + '일'));
      const bar = element('progress', 'wk-progress wk-' + key);
      bar.max = days.length;
      bar.value = summary[key];
      bar.setAttribute('aria-label', description);
      bar.setAttribute('aria-valuetext', days.length + '일 중 ' + summary[key] + '일');
      row.append(text, bar);
      routinePanel.append(row);
    });

    const metrics = element('dl', 'wk-metrics');
    function appendMetric(label, value, count) {
      const metric = element('div', 'wk-metric');
      const definition = element('dd', '');
      definition.append(element('strong', '', value), element('span', 'wk-sample', '입력한 ' + count + '일 기준'));
      metric.append(element('dt', '', label), definition);
      metrics.append(metric);
    }
    if (summary.sleepCount) {
      appendMetric('평균 수면', sleepDuration(summary.sleepMean), summary.sleepCount);
    }
    if (summary.stepsCount) {
      appendMetric('평균 걸음', numberFormat.format(Math.round(summary.stepsMean)) + '보', summary.stepsCount);
    }
    if (metrics.childElementCount) routinePanel.append(metrics);
    else routinePanel.append(element('p', 'wk-metric-hint', '수면이나 걸음 수를 입력하면 ' + period.current + '의 평균을 볼 수 있어요.'));
    const pattern = observation(period, key, days, entries, summary);
    if (pattern) routinePanel.append(pattern);

    const scenesPanel = element('section', 'wk-panel wk-scenes');
    scenesPanel.append(element('h2', 'wk-title', '다시 읽는 장면'));
    if (summary.scenes) {
      const scenes = element('ul', 'wk-scene-list');
      entries.forEach((entry, index) => {
        if (!entry.scene.trim()) return;
        const [, month, dayNumber] = dateParts(days[index]);
        const item = element('li', '');
        const link = button('', 'wk-scene', () => onOpenDay(days[index]));
        const stamp = element('time', 'wk-scene-date', month + '/' + dayNumber + ' ' + weekDays[(firstColumn + index) % 7]);
        stamp.dateTime = days[index];
        link.append(stamp, element('span', 'wk-scene-text', entry.scene));
        item.append(link);
        scenes.append(item);
      });
      scenesPanel.append(scenes);
    } else {
      scenesPanel.append(element('p', 'wk-empty', '날짜를 골라 ‘오늘의 한 장면’을 남겨 보세요. 이곳에서 ' + period.duration + '의 장면을 다시 읽을 수 있어요.'));
    }

    const prompt = element('aside', 'wk-prompt');
    prompt.append(
      element('h3', '', period.current + '의 질문'),
      element('p', '', summary.scenes > 1
        ? period.current + '에 남긴 ' + summary.scenes + '개의 장면 중, ' + period.next + '에도 만나고 싶은 순간은 무엇인가요?'
        : summary.scenes === 1
          ? period.current + '에 남긴 그 장면을, 시간이 지나도 기억하고 싶은 이유는 무엇인가요?'
          : period.duration + '의 기록을 한 장면으로 남긴다면 어떤 순간을 고르고 싶나요?')
    );
    scenesPanel.append(prompt);
    if (period === weekly) {
      spread.append(routinePanel, scenesPanel);
      root.append(calendar, spread);
    } else {
      spread.append(calendar, routinePanel);
      root.append(spread, scenesPanel);
    }
    root.append(window.createReflectionPrompt({ [period.name]: key }), reviewNote(period, key));
    container.replaceChildren(root);
  }

  window.renderMonthly = (container, key, onOpenDay) =>
    renderReview(container, monthly, key || window.DiaryData.reviewMonth(window.DiaryData.today()), onOpenDay);
  window.renderWeekly = (container, monday, onOpenDay) => {
    const data = window.DiaryData;
    const key = monday ? data.week(monday)[0] : data.reviewWeek(data.today());
    renderReview(container, weekly, key, onOpenDay);
  };
})();
