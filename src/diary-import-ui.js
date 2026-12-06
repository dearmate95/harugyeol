(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const dialog = byId('app-settings');
  const fileInput = byId('import-xlsx-file');
  const template = byId('import-xlsx-template');
  const previewBox = byId('import-xlsx-preview');
  const duplicates = byId('import-xlsx-duplicates');
  const mode = byId('import-xlsx-mode');
  const status = byId('import-xlsx-status');
  const apply = byId('import-xlsx-apply');
  const cancel = byId('import-xlsx-cancel');
  const open = byId('import-xlsx-open');
  const account = window.HaruAccount;
  let version = 0;
  let owner = null;
  let preview = null;
  let result = null;
  let reading = false;
  let applying = false;

  function currentOwner() { return account?.getState().user?.id || null; }
  function ready() {
    return Boolean(window.DiaryImport) && typeof window.haruCanLeaveDiary === 'function' &&
      !document.body.inert && !byId('main').inert && account?.getState().readyToEdit === true;
  }

  function tell(text, error = false) {
    status.textContent = text;
    status.toggleAttribute('data-error', error);
  }

  function clearSelection() {
    ++version;
    preview = null;
    result = null;
    reading = false;
    fileInput.value = '';
    mode.value = 'keep';
    duplicates.querySelector('details').open = false;
    byId('import-xlsx-conflicts').textContent = '';
    previewBox.hidden = true;
    tell('');
  }

  function controls() {
    const allowed = ready();
    if ((reading || preview || result) && (!allowed || owner !== currentOwner())) {
      clearSelection();
      tell('열어 둔 기록이 바뀌었어요. 가져올 위치를 확인한 뒤 파일을 다시 선택해 주세요.');
    }
    const user = account?.getState().user;
    const scope = !allowed ? '기록을 열면 가져올 위치를 확인할 수 있어요.' :
      (user ? (user.email ? user.email + ' 계정' : '현재 계정') + '에 가져와요. 적용한 기록은 이 기기에 저장된 뒤 계정과 동기화돼요.' :
        '이 브라우저의 게스트 기록에 가져와요.');
    byId('import-xlsx-scope').textContent = scope;
    fileInput.disabled = !allowed || applying;
    template.disabled = typeof window.DiarySheets?.downloadTemplate !== 'function';
    cancel.hidden = !reading && !preview;
    cancel.disabled = applying;
    apply.hidden = !preview;
    apply.disabled = !allowed || applying || !preview ||
      (preview.counts.days + preview.counts.events + preview.counts.weeks + preview.counts.months === 0);
    mode.disabled = applying;
    open.hidden = !result?.first;
    open.disabled = !allowed || applying;
  }

  function showPolicy() {
    byId('import-xlsx-policy').textContent = mode.value === 'replace'
      ? '겹치는 날짜는 파일에 값이 있는 칸만 바꿔요. 0은 입력한 값이고, 빈칸은 기존 값을 유지해요. 파일에 시간 기록이 있으면 그날 활동 목록 전체를 바꾸고 이른 시각부터 정렬해요. 회고는 파일에 메모가 있을 때만 바꿔요.'
      : '내용이 겹치는 날짜의 일기와 시간 기록, 같은 기간의 회고는 각각 기존 기록을 유지해요. 새 날짜와 새 회고만 가져와요.';
  }

  function showPreview() {
    const {counts, added, overlaps, unchanged, conflicts, hasPhotoSheet} = preview;
    byId('import-xlsx-days').textContent = counts.days + '일';
    byId('import-xlsx-events').textContent = counts.events + '건';
    byId('import-xlsx-weeks').textContent = counts.weeks + '건';
    byId('import-xlsx-months').textContent = counts.months + '건';
    byId('import-xlsx-totals').textContent = '새 기록 ' + added + '건 · 내용이 다른 기존 기록 ' + overlaps +
      '건 · 내용이 같은 기록 ' + unchanged + '건';
    byId('import-xlsx-photos').hidden = !hasPhotoSheet;
    duplicates.hidden = overlaps === 0;
    const names = {daily: '일간', weekly: '주간', monthly: '월간'};
    byId('import-xlsx-conflicts').textContent = conflicts.map(item => names[item.view] + ' · ' + item.key).join('\n');
    showPolicy();
    previewBox.hidden = false;
  }

  function stillSelected(token) {
    return token === version && dialog.open && ready() && owner === currentOwner();
  }

  template.addEventListener('click', async () => {
    try {
      await window.DiarySheets.downloadTemplate();
      tell('엑셀 양식 다운로드를 시작했어요.');
    } catch {
      tell('엑셀 양식을 다운로드하지 못했어요. 잠시 후 다시 시도해 주세요.', true);
    }
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file || applying || !ready()) return;
    // Reset the old preview without clearing the newly selected native file.
    ++version;
    preview = null;
    result = null;
    mode.value = 'keep';
    duplicates.querySelector('details').open = false;
    previewBox.hidden = true;
    owner = currentOwner();
    const token = version;
    reading = true;
    controls();
    tell('엑셀 파일의 기록을 확인하고 있어요.');
    try {
      if (!/\.xlsx$/i.test(file.name)) throw new Error('.xlsx 형식의 엑셀 파일을 선택해 주세요.');
      const next = await window.DiaryImport.preview(file);
      if (!stillSelected(token)) return;
      if (next.owner !== owner) throw new Error('가져올 위치가 바뀌었어요. 파일을 다시 선택해 주세요.');
      preview = next;
      showPreview();
      tell(next.added || next.overlaps || next.unchanged ? '내용을 확인한 뒤 가져오기를 적용해 주세요.' : '가져올 기록이 없어요.');
    } catch (error) {
      if (!stillSelected(token)) return;
      clearSelection();
      tell(error.message || '파일을 읽을 수 없어요. 하루결 엑셀 양식을 확인해 주세요.', true);
    } finally {
      if (token === version) reading = false;
      controls();
    }
  });

  mode.addEventListener('change', showPolicy);
  cancel.addEventListener('click', () => {
    if (applying) return;
    clearSelection();
    controls();
    tell('가져오기를 취소했어요.');
    fileInput.focus();
  });

  apply.addEventListener('click', async () => {
    if (apply.disabled || !preview || !ready() || owner !== currentOwner()) return;
    const token = version;
    applying = true;
    controls();
    tell('기록을 가져오고 있어요.');
    try {
      const saved = await window.DiaryImport.apply(preview, mode.value === 'replace' ? 'replace' : 'keep');
      if (!stillSelected(token) || saved.owner !== owner) return;
      clearSelection();
      result = saved;
      open.textContent = saved.applied ? '가져온 기록 열기' : '기존 기록 열기';
      const savedText = saved.applied ? '기록 ' + saved.applied + '건을 저장했어요.' : '새로 저장한 기록이 없어요.';
      tell(savedText + (saved.skipped ? ' 건너뛴 기록은 ' + saved.skipped + '건이에요.' : ''));
    } catch (error) {
      if (!stillSelected(token)) return;
      if (error.name === 'StaleImportError') {
        clearSelection();
        tell('미리보기 이후 기록이 바뀌었어요. 파일을 다시 선택해 최신 기록과 비교해 주세요.', true);
      } else if (error.name === 'QuotaExceededError') {
        tell('이 브라우저의 저장 공간이 부족해요. 저장 공간을 확인한 뒤 다시 시도해 주세요.', true);
      } else {
        tell(error.message || '기록을 가져오지 못했어요. 저장 상태를 확인해 주세요.', true);
      }
    } finally {
      applying = false;
      controls();
    }
  });

  open.addEventListener('click', async () => {
    if (!result?.first || !ready() || owner !== currentOwner()) return;
    try { await window.DiaryImport.open(result.first); }
    catch (error) {
      if (error.name === 'StaleImportError') { clearSelection(); controls(); }
      tell(error.message || '기록을 열지 못했어요. 다이어리에서 날짜를 확인해 주세요.', true);
    }
  });

  dialog.addEventListener('close', () => {
    if (!dialog.open) { clearSelection(); controls(); }
  });
  window.addEventListener('haru:account', controls);
  window.addEventListener('harugyeol:cache-restored', () => {
    if (reading || preview || result) {
      clearSelection();
      tell('기록이 새로 동기화됐어요. 파일을 다시 선택해 최신 기록과 비교해 주세요.');
    }
    controls();
  });
  if (account?.ready) Promise.resolve(account.ready).then(controls, controls);
  controls();
})();
