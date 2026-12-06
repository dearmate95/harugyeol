(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const indicator = byId('account-indicator');
  const identity = byId('account-identity');
  const status = byId('account-status');
  const feedback = byId('account-feedback');
  const login = byId('account-login');
  const logout = byId('account-logout');
  const refresh = byId('account-refresh');
  const importGroup = byId('account-import-group');
  const guestImport = byId('account-import');
  const conflict = byId('account-conflict');
  const backup = byId('account-backup');
  const merge = byId('account-merge');
  const useCloud = byId('account-use-cloud');
  const hosted = ['https:', 'http:'].includes(location.protocol);
  let running = false;
  let lastUser;

  const labels = {
    loading: ['계정 확인 중', 'neutral', '계정 상태를 확인하고 있어요.'],
    guest: ['게스트', 'neutral', '이 브라우저에 기록하고 있어요. Google로 로그인하면 여러 기기에서 계정의 기록을 열 수 있어요.'],
    synced: ['계정 저장됨', 'saved', '이 기기의 변경 사항이 계정에 저장됐어요.'],
    pending: ['계정 저장 대기', 'waiting', '이 기기에 변경 사항이 있어요. 계정에 저장되기를 기다리고 있어요.'],
    syncing: ['계정 동기화 중', 'waiting', '계정과 기록을 동기화하고 있어요.'],
    offline: ['오프라인', 'waiting', '인터넷에 연결한 뒤 계정과 다시 동기화해 주세요.'],
    conflict: ['계정 확인 필요', 'attention', '다른 기기에서도 기록이 변경됐어요. 이 기기와 계정의 변경 사항을 확인해 주세요.'],
    error: ['계정 연결 오류', 'attention', '계정과 연결하지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.'],
    expired: ['재로그인 필요', 'attention', '로그인 시간이 만료됐어요. 같은 계정으로 다시 로그인해 주세요.'],
    unavailable: ['게스트', 'neutral', '현재 이 사이트에서 Google 로그인을 사용할 수 없어요.']
  };

  function tell(text = '', isError = false) {
    feedback.textContent = text;
    feedback.toggleAttribute('data-error', isError);
  }

  function render() {
    const account = hosted && window.HaruAccount;
    const state = account?.getState?.() || {status: 'unavailable'};
    const [label, level, defaultText] = labels[state.status] || labels.error;
    const signedIn = Boolean(state.user);
    const currentUser = state.user?.id || null;
    if (lastUser !== currentUser) tell();
    lastUser = currentUser;

    let text = state.message || defaultText;
    if (!hosted) text = '이 파일의 기록은 이 브라우저에 저장돼요. 로그인하려면 하루결 웹사이트를 열어 주세요.';
    else if (state.status === 'guest' && !state.googleAvailable && !state.message)
      text = '이 사이트에서 Google 로그인을 사용할 수 없어요. 게스트 기록은 이 브라우저에 저장돼요.';
    indicator.hidden = !hosted;
    if (state.sessionPresent && !signedIn) indicator.textContent = state.status === 'loading' ? '계정 확인 중' : '계정 확인 필요';
    else if (signedIn && state.status === 'offline') indicator.textContent = '계정 오프라인';
    else if (signedIn && state.status === 'unavailable') indicator.textContent = '계정 연결 중단';
    else indicator.textContent = label;
    indicator.dataset.level = level;
    indicator.title = text;
    indicator.parentElement.toggleAttribute('data-signed-in', signedIn);
    identity.textContent = signedIn ? (state.user.email || '로그인한 계정') :
      (!state.sessionPresent && ['guest', 'unavailable'].includes(state.status) ? '게스트' : '');
    if (status.textContent !== text) status.textContent = text;

    const waiting = state.status === 'loading' || state.status === 'syncing';
    const locked = running || state.busy || waiting;
    const online = navigator.onLine !== false;
    login.hidden = !hosted || !state.googleAvailable || typeof account?.loginGoogle !== 'function' ||
      (!['guest', 'expired', 'error'].includes(state.status)) || (signedIn && state.status !== 'expired');
    login.textContent = state.status === 'expired' ? 'Google로 다시 로그인' : 'Google로 로그인';
    logout.hidden = (!signedIn && !state.sessionPresent) || typeof account?.logout !== 'function';
    refresh.hidden = !hosted || typeof account?.refresh !== 'function' || state.status === 'loading' ||
      state.status === 'conflict' || (!signedIn && state.status === 'guest' && state.googleAvailable);
    refresh.textContent = state.status === 'synced' ? '지금 동기화' :
      (state.status === 'pending' ? '지금 저장' : '다시 확인');
    importGroup.hidden = !signedIn || !state.canImport || state.status !== 'synced' ||
      typeof account?.importGuest !== 'function';
    conflict.hidden = !signedIn || (state.status !== 'conflict' && !state.needsChoice);
    byId('account-conflict-help').textContent = state.needsChoice
      ? '두 기기의 변경 사항을 자동으로 합칠 수 없어요. ‘이 기기 변경분 백업’을 눌러 ZIP을 저장해 주세요. 내려받은 파일을 확인한 다음 계정 기록을 여세요.'
      : '서로 다른 항목에서 수정한 내용은 함께 저장할 수 있어요.';
    byId('account-local-keep').hidden = !signedIn || !['pending', 'offline', 'expired', 'conflict', 'error'].includes(state.status);
    backup.hidden = typeof account?.exportLocal !== 'function';
    merge.hidden = Boolean(state.needsChoice) || typeof account?.resolveConflict !== 'function';
    useCloud.hidden = !state.needsChoice || typeof account?.useCloud !== 'function';

    for (const button of [login, refresh, guestImport, merge]) button.disabled = Boolean(locked || !online);
    useCloud.disabled = Boolean(locked || !online || state.backupReady !== true);
    logout.disabled = Boolean(locked);
    backup.disabled = Boolean(locked);
  }

  function action(button, method, failure) {
    button.addEventListener('click', async () => {
      const account = window.HaruAccount;
      if (running || button.disabled || button.closest('[hidden]') || typeof account?.[method] !== 'function') return;
      running = true;
      tell();
      render();
      try {
        await account[method]();
      } catch {
        tell(failure, true);
      } finally {
        running = false;
        render();
      }
    });
  }

  action(login, 'loginGoogle', 'Google 로그인을 시작하지 못했어요. 연결을 확인하고 다시 시도해 주세요.');
  action(logout, 'logout', '로그아웃하지 못했어요. 동기화 상태를 확인하고 다시 시도해 주세요.');
  action(refresh, 'refresh', '계정 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
  action(guestImport, 'importGuest', '게스트 기록을 가져오지 못했어요. 계정 상태를 확인해 주세요.');
  action(merge, 'resolveConflict', '변경 사항을 합치지 못했어요. 계정 상태를 확인한 뒤 다시 시도해 주세요.');
  action(backup, 'exportLocal', '이 기기의 변경분을 백업하지 못했어요.');
  action(useCloud, 'useCloud', '계정 기록을 열지 못했어요. 동기화 상태와 백업 파일을 확인해 주세요.');

  window.addEventListener('haru:account', render);
  window.addEventListener('online', render);
  window.addEventListener('offline', render);
  render();
})();
