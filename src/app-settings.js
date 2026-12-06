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
  const retry = byId('reminder-retry');
  const status = byId('reminder-status');
  const standalone = matchMedia('(display-mode: standalone)');
  const isIOS = /iP(ad|hone|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const storageKey = 'harugyeol.reminder.device.v1';
  const validTime = /^([01]\d|2[0-3]):[0-5]\d$/;
  let installedHere = false;
  let workerPromise;
  let worker = null;
  let publicKey = null;
  let subscription = null;
  let reminder = null;
  let deviceKey = '';
  let ready = false;
  let busy = false;
  let generation = 0;

  function installed() {
    return standalone.matches || navigator.standalone === true;
  }

  function installOptions() {
    const prompt = window.harugyeolInstallPrompt;
    const done = installed() || installedHere;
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
    if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window))
      return '이 브라우저는 웹 푸시 알림을 지원하지 않아요.';
    if (!currentZone()) return '기기의 시간대를 확인한 뒤 다시 열어 주세요.';
    return '';
  }

  function currentZone() {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  }

  function startWorker() {
    if (!workerPromise) {
      workerPromise = navigator.serviceWorker.register('/sw.js', {scope: '/'}).then(() => navigator.serviceWorker.ready)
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
        cache: 'no-store', redirect: 'manual', signal: controller.signal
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

  function stalePushKey() {
    const key = subscription?.options?.applicationServerKey;
    if (!key || !publicKey) return false;
    const bytes = new Uint8Array(key);
    return bytes.length !== publicKey.length || bytes.some((value, index) => value !== publicKey[index]);
  }

  function controls() {
    const denied = 'Notification' in window && Notification.permission === 'denied';
    const possible = !supportMessage() && !denied && ready && !!worker && !!publicKey && !stalePushKey() && navigator.onLine;
    time.disabled = busy || !possible;
    save.disabled = busy || !possible;
    save.textContent = reminder && subscription ? '시간 저장' : '알림 켜기';
    off.hidden = !reminder && !subscription;
    off.disabled = busy || !ready || !navigator.onLine;
    retry.disabled = busy;
    byId('reminder-zone').textContent = currentZone() ? '저장할 시간대 · ' + currentZone() : '';
  }

  function showState() {
    const unsupported = supportMessage();
    const denied = 'Notification' in window && Notification.permission === 'denied';
    if (unsupported) tell(unsupported);
    else if (denied) {
      tell('알림이 차단되어 있어요. 이 기기의 하루결 알림 권한을 허용해 주세요.');
      retry.hidden = false;
    }
    else if (stalePushKey()) tell('알림 연결이 바뀌었어요. 이 기기의 알림을 한 번 끈 뒤 다시 켜 주세요.');
    else if (reminder && subscription && Notification.permission === 'granted')
      tell('매일 ' + reminder.time + '에 알려드려요. (' + reminder.timeZone + ')');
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
    controls();
    try {
      try { deviceKey = loadDeviceKey(false); }
      catch { throw new Error('기기 저장 공간을 허용한 뒤 알림을 설정해 주세요.'); }
      const unsupported = supportMessage();
      if (unsupported && !deviceKey) { tell(unsupported); return; }
      tell('알림 설정을 확인하고 있어요.');
      if (!navigator.onLine) throw new Error('인터넷에 연결하면 알림 설정을 확인할 수 있어요.');
      let timeout;
      let prepared;
      try {
        if (!unsupported) {
          prepared = await Promise.race([startWorker(), new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error('앱 연결을 준비하지 못했어요. 다시 확인해 주세요.')), 12000);
          })]);
        }
        const [saved, existing] = await Promise.all([
          api('GET'), prepared ? prepared.pushManager.getSubscription() : null
        ]);
        if (run !== generation) return;
        worker = prepared || null;
        subscription = existing;
        publicKey = decodeKey(saved.publicKey);
        reminder = saved.reminder || null;
        if (reminder) time.value = reminder.time;
        ready = true;
        showState();
      } finally { clearTimeout(timeout); }
    } catch (error) {
      if (run !== generation) return;
      tell(readableError(error), true);
      retry.hidden = false;
      controls();
    }
  }

  function readableError(error) {
    if (error.name === 'NotAllowedError') return '알림 권한을 허용해야 기록 알림을 켤 수 있어요. 이 기기의 알림 설정을 확인해 주세요.';
    if (error.name === 'InvalidStateError') return '기존 알림 연결을 끈 뒤 다시 켜 주세요.';
    if (error.name === 'Error') return error.message;
    return '알림을 연결하지 못했어요. 권한과 네트워크를 확인한 뒤 다시 시도해 주세요.';
  }

  byId('reminder-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled || !validTime.test(time.value)) return;
    const requested = {time: time.value, timeZone: currentZone()};
    let created = null;
    busy = true;
    retry.hidden = true;
    controls();
    try {
      try { deviceKey = loadDeviceKey(true); }
      catch { throw new Error('기기 저장 공간을 허용한 뒤 알림을 설정해 주세요.'); }
      // Subscribe directly in the user gesture so iOS can show its permission prompt.
      if (!subscription) {
        created = await worker.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: publicKey});
        subscription = created;
      }
      await api('PUT', {deviceKey, subscription: subscription.toJSON(), ...requested});
      reminder = requested;
      showState();
    } catch (error) {
      // A failed first registration must not leave a newly created endpoint receiving pushes.
      if (created) {
        try { await created.unsubscribe(); } catch { /* Inspect browser state again on retry. */ }
        subscription = null;
      }
      ready = false;
      retry.hidden = false;
      tell(readableError(error), true);
    } finally { busy = false; controls(); }
  });

  off.addEventListener('click', async () => {
    if (off.disabled) return;
    busy = true;
    retry.hidden = true;
    controls();
    try {
      if (deviceKey) await api('DELETE', {deviceKey});
      reminder = null;
      if (subscription) {
        try {
          await subscription.unsubscribe();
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

  retry.addEventListener('click', refresh);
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
