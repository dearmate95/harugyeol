(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const dialog = byId('app-settings');
  if (typeof dialog.showModal !== 'function') return;
  const openButton = byId('app-settings-open');
  const isWebPage = ['https:', 'http:'].includes(location.protocol);
  function openSettings() {
    if (dialog.open) return;
    dialog.showModal();
    if (isWebPage) {
      installOptions();
      refresh();
    }
  }
  function isSettingsRoute() {
    return location.hash === '#settings' || location.hash === '#settings/import';
  }
  function followRoute() {
    if (isSettingsRoute()) {
      openSettings();
      if (location.hash === '#settings/import') byId('import-xlsx-title').focus();
    } else if (dialog.open) dialog.close();
  }
  openButton.hidden = false;
  openButton.addEventListener('click', () => {
    if (isWebPage && !isSettingsRoute()) {
      try { history.pushState({...history.state, harugyeolSettings: true}, '', '#settings'); }
      catch { /* Some embedded viewers restrict history. The dialog still works. */ }
    }
    openSettings();
  });
  byId('app-settings-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (dialog.open || !isSettingsRoute()) return;
    if (history.state?.harugyeolSettings) history.back();
    else {
      const url = new URL(location.href);
      url.hash = '';
      try { history.replaceState(history.state, '', url); }
      catch { /* A file viewer can retain the original link after closing. */ }
    }
  });
  window.addEventListener('hashchange', followRoute);
  queueMicrotask(followRoute);

  if (!isWebPage) {
    byId('app-install-help').textContent = '앱을 설치하려면 브라우저에서 하루결 웹사이트를 열어 주세요.';
    byId('reminder-help').hidden = true;
    byId('reminder-form').hidden = true;
    byId('reminder-status').textContent = '기록 알림은 하루결 웹사이트나 설치한 앱에서 설정할 수 있어요.';
    return;
  }
  byId('app-file-download').hidden = false;
  const install = byId('app-install');
  const time = byId('reminder-time');
  const save = byId('reminder-save');
  const off = byId('reminder-off');
  const test = byId('reminder-test');
  const testStatus = byId('reminder-test-status');
  const retry = byId('reminder-retry');
  const status = byId('reminder-status');
  const siteHelp = byId('reminder-site-help');
  const isAndroid = /Android|SamsungBrowser\//i.test(navigator.userAgent);
  const browserName = /SamsungBrowser\//i.test(navigator.userAgent) ? '삼성 인터넷' : '브라우저';
  const standalone = matchMedia('(display-mode: standalone), (display-mode: minimal-ui)');
  const isIOS = /iP(ad|hone|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const storageKey = 'harugyeol.reminder.device.v1';
  const validTime = /^((?:[01]\d|2[0-3]):[0-5]\d)(?::00(?:\.0+)?)?$/;
  let installedHere = false;
  let workerPromise;
  let worker = null;
  let publicKey = null;
  let subscription = null;
  let reminder = null;
  let deviceKey = '';
  let ready = false;
  let busy = false;
  let savingTime = false;
  let generation = 0;
  let pendingRetry = null;
  let separateAppPrompt = false;

  function installed() {
    return standalone.matches || navigator.standalone === true;
  }

  function installOptions() {
    const prompt = window.harugyeolInstallPrompt;
    const appWindow = installed();
    const done = appWindow || installedHere;
    byId('reminder-site-link').hidden = appWindow;
    byId('reminder-site-instructions').textContent = appWindow
      ? '작은 동영상 창이 권한 창을 가리면 잠시 닫아 주세요.'
      : '작은 동영상 창이 떠 있으면 잠시 닫아 주세요. 권한 창이 안 뜨면 ' +
        browserName + '의 일반 탭에서 ' + location.hostname + '의 사이트 알림을 허용한 뒤 하루결로 돌아오세요.';
    install.hidden = done || !prompt;
    let help;
    if (done) help = '하루결이 앱으로 설치되어 있어요.';
    else if (prompt) help = '홈 화면이나 앱 목록에서 바로 열 수 있어요.';
    else if (isIOS) help = 'Safari의 공유 메뉴에서 ‘홈 화면에 추가’를 선택하세요. ‘웹 앱으로 열기’가 보이면 켜 두세요.';
    else if (/Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|Edg\//.test(navigator.userAgent))
      help = 'Safari의 파일 메뉴에서 ‘Dock에 추가’를 선택하세요.';
    else help = '브라우저 메뉴에 ‘앱 설치’ 또는 ‘홈 화면에 추가’가 있으면 선택하세요.';
    byId('app-install-help').textContent = help;
  }

  window.addEventListener('harugyeol:installable', installOptions);
  window.addEventListener('appinstalled', () => {
    window.harugyeolInstallPrompt = null;
    installedHere = true;
    installOptions();
  });
  install.addEventListener('click', async () => {
    const prompt = window.harugyeolInstallPrompt;
    if (!prompt) return;
    window.harugyeolInstallPrompt = null;
    install.hidden = true;
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch { /* 브라우저 메뉴의 설치 방법도 제공한다. */ }
    installOptions();
  });

  function supportMessage() {
    if (!window.isSecureContext) return '알림을 사용하려면 하루결을 HTTPS 주소로 열어 주세요.';
    if (isIOS && !installed()) return 'iPhone·iPad는 홈 화면에 추가한 하루결에서 알림을 켤 수 있어요.';
    if (!('serviceWorker' in navigator && 'PushManager' in window) || typeof window.Notification?.requestPermission !== 'function') {
      if (installed()) return '이 기기에서 실행 중인 하루결은 푸시 알림을 지원하지 않아요.';
      return '이 브라우저는 웹 푸시 알림을 지원하지 않아요. 기기의 기본 브라우저에서 하루결을 열어 주세요.';
    }
    if (!currentZone()) return '기기의 시간대를 확인한 뒤 다시 열어 주세요.';
    return '';
  }

  function currentZone() {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  }

  function withTimeout(operation, milliseconds, message) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error(message);
        error.name = 'TimeoutError';
        reject(error);
      }, milliseconds);
    });
    return Promise.race([operation, timeout]).finally(() => clearTimeout(timer));
  }

  function startWorker() {
    if (!workerPromise) {
      const active = navigator.serviceWorker.register('/sw.js', {scope: '/'}).then(() => navigator.serviceWorker.ready);
      workerPromise = withTimeout(active, 12000, '앱 연결을 준비하지 못했어요. 다시 확인해 주세요.')
        .catch(error => { workerPromise = null; throw error; });
    }
    return workerPromise;
  }

  if (window.isSecureContext && 'serviceWorker' in navigator) {
    startWorker().catch(() => {});
    navigator.serviceWorker.addEventListener('message', event => {
      if (event.data?.type === 'harugyeol:open-today') {
        if (dialog.open) dialog.close();
        byId('go-today').click();
      }
    });
  }

  function decodeKey(encoded) {
    const bytes = Uint8Array.from(atob(encoded.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    if (bytes.length !== 65 || bytes[0] !== 4) throw new Error('푸시 연결 정보를 읽지 못했어요.');
    return bytes;
  }

  function loadDeviceKey(create) {
    let key = localStorage.getItem(storageKey);
    if (key && /^[\w-]{42}[AEIMQUYcgkosw048]$/.test(key)) return key;
    if (!create) return '';
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    localStorage.setItem(storageKey, key);
    return key;
  }

  async function api(method, body) {
    const headers = {};
    if (method === 'GET' && deviceKey) headers['X-Harugyeol-Device'] = deviceKey;
    if (body) headers['Content-Type'] = 'application/json';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch('/api/reminders', {
        method, headers, body: body && JSON.stringify(body), credentials: 'same-origin',
        cache: 'no-store', redirect: 'manual', signal: controller.signal, keepalive: method === 'PUT'
      });
      if (response.status === 401 || response.status === 403 || response.type === 'opaqueredirect')
        throw new Error('하루결 사이트에 다시 로그인한 뒤 시도해 주세요.');
      if (response.status === 409) throw new Error('기존 알림 연결을 끄고 다시 켜 주세요.');
      if (method === 'GET' && response.ok && response.headers.get('content-type')?.includes('application/json')) {
        const result = await response.json();
        if (typeof result.publicKey === 'string') return result;
      }
      if (method !== 'GET' && response.status === 204) return;
      throw new Error('알림 서버에서 설정을 확인하지 못했어요. 다시 시도해 주세요.');
    } catch (error) {
      if (error instanceof TypeError || error.name === 'AbortError')
        throw new Error('네트워크 연결을 확인한 뒤 다시 시도해 주세요.');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function tell(message, error = false) {
    status.textContent = message;
    status.toggleAttribute('data-error', error);
  }

  function blockedMessage() {
    if (isAndroid && installed())
      return '하루결 앱의 푸시 권한이 차단되어 있어요. 휴대폰 설정 → 애플리케이션 → 하루결 → 알림이 허용되어 있다면 이 화면에서 ‘다시 확인’을 눌러 주세요.';
    return isIOS
      ? '알림이 차단되어 있어요. 기기 설정 → 알림 → 하루결에서 알림을 허용한 뒤 ‘다시 확인’을 눌러 주세요.'
      : '알림이 차단되어 있어요. ' + browserName + '의 사이트 설정에서 하루결 알림을 허용한 뒤 ‘다시 확인’을 눌러 주세요.';
  }

  function setPendingRetry(label, action) {
    pendingRetry = action;
    retry.textContent = label;
    retry.hidden = !action;
    retry.disabled = false;
  }

  async function requestSitePermission() {
    const appWindow = installed();
    siteHelp.hidden = !isAndroid;
    tell(appWindow ? '하루결의 알림 권한 창에서 ‘허용’을 눌러 주세요. 이미 허용했다면 ‘권한 다시 확인’을 눌러 주세요.'
      : '브라우저에서 하루결 알림을 허용해 주세요. 이미 허용했다면 ‘권한 다시 확인’을 눌러 주세요.');
    let finish;
    const decision = new Promise((resolve, reject) => {
      finish = resolve;
      // Request once, inside the tap, for both callback and Promise implementations.
      const onAnswer = permission => {
        const current = Notification.permission;
        if (permission === 'denied' || current === 'denied') resolve('denied');
        else if (permission === 'granted' || current === 'granted') resolve('granted');
        else if (permission === 'default') resolve('default');
      };
      const result = Notification.requestPermission(onAnswer);
      result?.then(onAnswer, reject);
    });
    const readPermission = () => {
      if (document.visibilityState !== 'visible') return;
      const permission = Notification.permission;
      if (permission === 'granted' || permission === 'denied') finish(permission);
    };
    const onClose = () => finish('closed');
    setPendingRetry('권한 다시 확인', async () => {
      let permission = Notification.permission;
      if (permission === 'default' && typeof worker.pushManager.permissionState === 'function') {
        retry.disabled = true;
        try {
          const state = await withTimeout(worker.pushManager.permissionState({userVisibleOnly: true, applicationServerKey: publicKey}),
            3000, '푸시 권한 확인 시간 초과');
          permission = Notification.permission;
          if (permission === 'default' && (state === 'granted' || state === 'denied')) permission = state;
        } catch { permission = Notification.permission; }
      }
      finish(permission === 'default' ? 'unconfirmed' : permission);
    });
    // An installed browser app can update the site permission without settling the original prompt.
    const timer = setInterval(readPermission, 1000);
    document.addEventListener('visibilitychange', readPermission);
    dialog.addEventListener('close', onClose);
    try {
      return await withTimeout(decision, 60000,
        appWindow ? '하루결의 알림 권한 응답이 없어요. 이 화면에서 ‘다시 확인’을 눌러 주세요.'
          : '사이트 알림 권한을 확인하지 못했어요. 브라우저에서 허용한 뒤 ‘다시 확인’을 눌러 주세요.');
    } finally {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', readPermission);
      dialog.removeEventListener('close', onClose);
      setPendingRetry('다시 확인', null);
    }
  }

  function offerAppPermission() {
    separateAppPrompt = true;
    if (Notification.permission === 'denied') {
      tell(blockedMessage());
      retry.hidden = false;
    } else if (Notification.permission === 'granted') {
      tell('알림 권한이 허용되어 있어요. 버튼을 다시 눌러 기기를 연결해 주세요.');
    } else {
      tell('‘앱 알림 권한 요청’을 눌러 주세요. 권한이 허용되면 선택한 시각으로 예약해요.');
    }
  }

  async function subscribeFromSettings(promptInApp) {
    let onClose;
    const interrupted = new Promise(resolve => {
      onClose = () => resolve(null);
      dialog.addEventListener('close', onClose);
      if (promptInApp) setPendingRetry('권한 창이 안 떠요', () => resolve('request-permission'));
    });
    try {
      // Call subscribe before yielding so the platform can prompt inside the app on this tap.
      const registration = worker.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: publicKey});
      return await withTimeout(Promise.race([registration, interrupted]), 45000,
        '기기의 푸시 서비스가 응답하지 않았어요. 네트워크를 확인하고 ‘다시 확인’을 눌러 주세요.');
    } finally {
      dialog.removeEventListener('close', onClose);
      if (promptInApp) setPendingRetry('다시 확인', null);
    }
  }

  function stalePushKey() {
    const key = subscription?.options?.applicationServerKey;
    if (!key || !publicKey) return false;
    const bytes = new Uint8Array(key);
    return bytes.length !== publicKey.length || bytes.some((value, index) => value !== publicKey[index]);
  }

  function controls() {
    const denied = 'Notification' in window && Notification.permission === 'denied';
    const possible = !supportMessage() && !denied && ready && !!worker && !!publicKey && !stalePushKey() && navigator.onLine;
    const enabled = Boolean(reminder && subscription);
    time.disabled = !possible || (busy && !savingTime);
    save.disabled = busy || !possible;
    save.textContent = enabled ? '시간 저장' : '알림 켜기';
    byId('reminder-help').textContent = enabled
      ? '알림 시각을 바꾸면 자동으로 저장해요.' : '시각을 정한 뒤 ‘알림 켜기’를 누르세요.';
    test.hidden = !enabled || !worker?.showNotification;
    test.disabled = busy || !possible;
    if (test.hidden) { testStatus.hidden = true; testStatus.textContent = ''; }
    if (separateAppPrompt && installed() && window.Notification?.permission === 'default')
      save.textContent = '앱 알림 권한 요청';
    off.hidden = !reminder && !subscription;
    off.disabled = busy || !ready || !navigator.onLine;
    retry.disabled = busy;
    byId('reminder-zone').textContent = currentZone() ? '저장할 시간대 · ' + currentZone() : '';
  }

  function showState() {
    const unsupported = supportMessage();
    const denied = 'Notification' in window && Notification.permission === 'denied';
    siteHelp.hidden = !isAndroid || !denied || !!unsupported;
    if (unsupported) tell(unsupported);
    else if (denied) {
      tell(blockedMessage());
      retry.hidden = false;
    }
    else if (stalePushKey()) tell('알림 연결이 바뀌었어요. 이 기기의 알림을 한 번 끈 뒤 다시 켜 주세요.');
    else if (reminder && subscription && Notification.permission === 'granted')
      tell('매일 ' + reminder.time + '에 알려드려요. (' + reminder.timeZone + ')');
    else if (reminder && subscription)
      tell('매일 ' + reminder.time + ' 알림이 예약되어 있어요. (' + reminder.timeZone + ')');
    else if (reminder) tell('알림 연결을 복원하려면 이 기기에서 알림을 다시 켜 주세요.');
    else if (subscription) tell('기기에 알림 연결이 남아 있어요. 알림 시각을 등록하거나 연결을 꺼 주세요.');
    else tell('현재 이 기기의 기록 알림은 꺼져 있어요.');
    controls();
  }

  async function refresh() {
    if (busy) return;
    const run = ++generation;
    ready = false;
    retry.hidden = true;
    siteHelp.hidden = true;
    controls();
    try {
      try { deviceKey = loadDeviceKey(false); }
      catch { throw new Error('기기 저장 공간을 허용한 뒤 알림을 설정해 주세요.'); }
      const unsupported = supportMessage();
      if (unsupported && !deviceKey) { tell(unsupported); return; }
      tell('알림 설정을 확인하고 있어요.');
      if (!navigator.onLine) throw new Error('인터넷에 연결하면 알림 설정을 확인할 수 있어요.');
      const prepared = unsupported ? null : await startWorker();
      const [saved, existing] = await Promise.all([
        api('GET'), prepared && withTimeout(prepared.pushManager.getSubscription(), 15000,
          '기기의 알림 연결을 확인하는 데 시간이 걸리고 있어요. 잠시 후 다시 확인해 주세요.')
      ]);
      if (run !== generation) return;
      worker = prepared;
      subscription = existing;
      publicKey = decodeKey(saved.publicKey);
      reminder = saved.reminder || null;
      if (reminder) time.value = reminder.time;
      ready = true;
      showState();
    } catch (error) {
      if (run !== generation) return;
      tell(readableError(error), true);
      retry.hidden = false;
      controls();
    }
  }

  function readableError(error) {
    if (error.name === 'NotAllowedError' && window.Notification?.permission === 'denied') return blockedMessage();
    if (error.name === 'NotAllowedError') return '알림 권한을 허용해야 기록 알림을 켤 수 있어요. 이 기기의 알림 설정을 확인해 주세요.';
    if (error.name === 'InvalidStateError') return '기존 알림 연결을 끈 뒤 다시 켜 주세요.';
    if (error.name === 'AbortError' || error.name === 'NetworkError') return '기기의 푸시 서비스에 연결하지 못했어요. 네트워크와 기기의 알림 설정을 확인한 뒤 다시 시도해 주세요.';
    if (error.name === 'Error' || error.name === 'TimeoutError') return error.message;
    return '알림을 연결하지 못했어요. 권한과 네트워크를 확인한 뒤 다시 시도해 주세요.';
  }

  async function saveReminder() {
    if (save.disabled) return;
    const match = validTime.exec(time.value);
    if (!match) { tell('알림 시각을 시와 분으로 선택해 주세요.', true); return; }
    const requested = {time: match[1], timeZone: currentZone()};
    const updating = Boolean(reminder && subscription);
    const needsPermission = !updating && Notification.permission !== 'granted';
    const promptWithSubscription = needsPermission && installed() && Notification.permission === 'default' && !separateAppPrompt;
    let permissionConfirmed = false;
    busy = true;
    savingTime = updating;
    retry.hidden = true;
    siteHelp.hidden = true;
    controls();
    save.textContent = '알림 설정 중…';
    try {
      try { deviceKey = loadDeviceKey(true); }
      catch { throw new Error('기기 저장 공간을 허용한 뒤 알림을 설정해 주세요.'); }
      if (needsPermission && !promptWithSubscription) {
        const permission = await requestSitePermission();
        if (permission !== 'granted') {
          if (permission === 'closed') return;
          if (permission === 'denied') {
            tell(blockedMessage());
            retry.hidden = false;
          } else if (permission === 'unconfirmed') {
            tell(installed() ? '하루결 앱의 알림 권한이 아직 허용되지 않았어요. ‘앱 알림 권한 요청’을 다시 눌러 주세요.'
              : '이 사이트의 알림 권한은 아직 허용되지 않았어요. 허용한 뒤 ‘알림 켜기’를 다시 눌러 주세요.');
          } else tell('권한을 선택하지 않았어요. 알림을 받으려면 다시 눌러 주세요.');
          return;
        }
        permissionConfirmed = true;
        separateAppPrompt = false;
        siteHelp.hidden = true;
      }
      if (!subscription || promptWithSubscription) {
        siteHelp.hidden = !(promptWithSubscription && isAndroid);
        tell(promptWithSubscription ? '하루결 앱에 알림을 연결하고 있어요. 권한 창이 뜨면 ‘허용’을 눌러 주세요.'
          : '이 기기를 푸시 알림 서비스에 연결하고 있어요.');
        const linked = await subscribeFromSettings(promptWithSubscription);
        if (linked === 'request-permission') { offerAppPermission(); return; }
        if (!linked) return;
        subscription = linked;
        separateAppPrompt = false;
        siteHelp.hidden = true;
      }
      if (Notification.permission === 'denied') { tell(blockedMessage()); retry.hidden = false; return; }
      tell(requested.time + ' 알림을 서버에 저장하고 있어요.');
      await api('PUT', {deviceKey, subscription: subscription.toJSON(), ...requested});
      reminder = requested;
      showState();
    } catch (error) {
      if (promptWithSubscription && Notification.permission === 'default' &&
          (error.name === 'NotAllowedError' || error.name === 'TimeoutError')) {
        offerAppPermission();
        return;
      }
      if (needsPermission && error.name === 'NotAllowedError' && Notification.permission !== 'denied' &&
          (Notification.permission === 'granted' || (installed() && permissionConfirmed))) {
        // Some browsers require a fresh gesture after their native permission dialog closes.
        tell('알림 권한을 허용했어요. ‘알림 켜기’를 한 번 더 눌러 기기를 연결해 주세요.');
        return;
      }
      // The browser subscription or server save may have completed after a timeout.
      // Reconcile both on retry before changing either one.
      ready = false;
      retry.hidden = false;
      tell(readableError(error), true);
    } finally { savingTime = false; busy = false; controls(); }
    // If another time was chosen during the write, send it after the first one finishes.
    if (reminder === requested) saveChangedTime();
  }

  function saveChangedTime() {
    const selected = validTime.exec(time.value)?.[1];
    if (reminder && subscription && selected && selected !== reminder.time) void saveReminder();
  }

  time.addEventListener('change', saveChangedTime);
  time.addEventListener('blur', saveChangedTime);
  byId('reminder-form').addEventListener('submit', event => {
    event.preventDefault();
    void saveReminder();
  });

  test.addEventListener('click', async () => {
    if (test.disabled || test.hidden) return;
    busy = true;
    controls();
    testStatus.hidden = false;
    testStatus.textContent = '기기 알림을 확인하고 있어요.';
    try {
      await withTimeout(worker.showNotification('하루결 · 테스트 알림', {
        body: '이 기기의 알림 표시와 소리를 확인해 주세요.',
        icon: '/icons/icon-192.png', tag: 'harugyeol-device-test', renotify: true, silent: false, lang: 'ko'
      }), 6000, '기기의 알림 표시 응답을 확인하지 못했어요.');
      testStatus.textContent = '이 기기에 테스트 알림 표시를 요청했어요. 휴대폰 알림창을 확인해 주세요.';
    } catch {
      testStatus.textContent = '이 기기에 테스트 알림을 표시하지 못했어요. 휴대폰의 하루결 알림 설정을 확인해 주세요.';
    } finally { busy = false; controls(); }
  });

  off.addEventListener('click', async () => {
    if (off.disabled) return;
    busy = true;
    retry.hidden = true;
    controls();
    tell('이 기기의 기록 알림을 끄고 있어요.');
    try {
      if (deviceKey) await api('DELETE', {deviceKey});
      reminder = null;
      if (subscription) {
        try {
          await withTimeout(subscription.unsubscribe(), 15000, '기기 연결 해제 시간 초과');
        } catch {
          throw new Error('예약 알림을 껐어요. 기기의 연결 상태를 다시 확인해 주세요.');
        }
        subscription = null;
      }
      tell('이 기기의 기록 알림을 껐어요.');
    } catch (error) {
      ready = false;
      retry.hidden = false;
      tell(readableError(error), true);
    } finally { busy = false; controls(); }
  });

  retry.addEventListener('click', () => {
    if (pendingRetry) pendingRetry();
    else refresh();
  });
  window.addEventListener('online', () => { if (dialog.open) refresh(); });
  window.addEventListener('offline', () => {
    if (!dialog.open || busy) return;
    ++generation;
    ready = false;
    retry.hidden = false;
    controls();
    tell('인터넷에 연결하면 알림 설정을 변경할 수 있어요.');
  });
})();
