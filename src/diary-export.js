(() => {
  'use strict';

  const data = window.DiaryData;
  const exportButton = document.getElementById('export-xlsx');
  const status = document.getElementById('export-status');
  const account = window.HaruAccount;
  const openingMessage = '기록을 연 뒤 엑셀로 내보낼 수 있어요.';
  const accountMessage = '설정에서 계정 연결을 확인하고 기록을 다시 열어 주세요.';
  let bootFinished = !account && location.protocol === 'file:';
  let exporting = false;

  function readyToExport() {
    return bootFinished && !document.body.inert && !document.getElementById('main').inert &&
      (account ? account.getState().readyToEdit === true : location.protocol === 'file:') &&
      typeof window.readDailyDraftForExport === 'function';
  }

  function updateButton() {
    const ready = readyToExport();
    exportButton.disabled = exporting || !ready;
    if (exporting) return;
    if (!ready) status.textContent = bootFinished ? accountMessage : openingMessage;
    else if (status.textContent === openingMessage || status.textContent === accountMessage) status.textContent = '';
  }

  if (account?.ready) {
    const afterBoot = () => { bootFinished = true; updateButton(); };
    Promise.resolve(account.ready).then(afterBoot, afterBoot);
  }
  window.addEventListener('haru:account', updateButton);
  updateButton();

  function excelDate(day) {
    // Excel's 1900 date system cannot display older dates as calendar dates.
    return day < '1900-01-01' ? day : new Date(day + 'T00:00:00Z');
  }

  function snapshotEntries() {
    const draft = window.readDailyDraftForExport();
    const entries = new Map(data.dates().map(day => [day, data.get(day)]));
    if (draft) {
      if (data.hasContent(draft.entry)) entries.set(draft.date, draft.entry);
      else entries.delete(draft.date);
    }
    return entries;
  }

  function dailySheets(entries, days) {
    const records = [];
    const activities = [];
    for (const day of days) {
      const date = excelDate(day);
      const entry = entries.get(day);
      records.push([date, entry.scene, entry.why, entry.breath, entry.brain, entry.body,
        entry.sleep === '' ? null : Number(entry.sleep),
        entry.steps === '' ? null : Number(entry.steps),
        entry.work, entry.discovery, entry.question, entry.experiment]);
      const events = entry.events.filter(event => event.time || event.text.trim());
      events.forEach((event, index) => activities.push([date, index + 1, event.time, event.text]));
    }
    return [window.DiarySheets.sheet('daily', records), window.DiarySheets.sheet('events', activities)];
  }

  function reviewSheets(entries, days) {
    const notes = window.readReviewNotesForExport();
    const weeks = new Map(notes.week);
    const months = new Map(notes.month);
    for (const day of days) {
      const week = data.week(day)[0];
      const month = day.slice(0, 7);
      if (!weeks.has(week)) weeks.set(week, '');
      if (!months.has(month)) months.set(month, '');
    }

    const readEntry = day => entries.get(day);
    const metrics = summary => [
      summary.days, summary.breath, summary.brain, summary.body, summary.scenes,
      summary.sleepMean, summary.sleepCount, summary.stepsMean, summary.stepsCount
    ];
    const weekRows = Array.from(weeks.keys()).sort().map(start => [
      excelDate(start), excelDate(data.shift(start, 6)), weeks.get(start),
      ...metrics(data.summaryWeek(start, readEntry))
    ]);
    const monthRows = Array.from(months.keys()).sort().map(month => [
      month, months.get(month), ...metrics(data.summaryMonth(month, readEntry))
    ]);
    return [window.DiarySheets.sheet('weekly', weekRows), window.DiarySheets.sheet('monthly', monthRows)];
  }

  exportButton.addEventListener('click', async () => {
    if (exporting || !readyToExport()) return;
    exporting = true;
    updateButton();
    status.textContent = '기록을 모아 엑셀 파일을 만들고 있어요.';
    try {
      const owner = account?.getState().user?.id;
      const photoStore = window.AccountStorage?.photoDatabaseName();
      const entries = snapshotEntries();
      const days = Array.from(entries.keys()).sort();
      const sheets = [...dailySheets(entries, days), ...reviewSheets(entries, days)];
      const {photos, complete} = await window.readPhotoRecordsForExport();
      if (!readyToExport() || owner !== account?.getState().user?.id ||
          photoStore !== window.AccountStorage?.photoDatabaseName()) {
        throw new RangeError('열어 둔 기록이 바뀌었어요. 현재 기록을 확인한 뒤 다시 내보내 주세요.');
      }
      const byFolder = photos.slice().sort((a, b) => a.folderName.localeCompare(b.folderName, 'ko'));
      const photoRows = byFolder.map(photo => [photo.folderName, photo.source, photo.name, photo.description, photo.type, photo.size]);
      sheets.push(window.DiarySheets.sheet('photos', photoRows));
      await window.DiaryWorkbook.download(sheets, '하루결-' + data.today() + '.xlsx');
      status.textContent = complete ? '엑셀 파일 다운로드를 시작했어요.' :
        '엑셀 파일 다운로드를 시작했어요. 사진 저장소를 읽을 수 없어 사진기록 시트는 비어 있어요.';
    } catch (error) {
      status.textContent = error instanceof RangeError ? error.message :
        '엑셀 파일을 만들 수 없어요. 브라우저가 기록 저장소를 사용할 수 있는지 확인한 뒤 다시 시도해 주세요.';
    } finally {
      exporting = false;
      updateButton();
    }
  });
})();
