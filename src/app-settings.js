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
    if (isWebPage) installOptions();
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
    return;
  }
  byId('app-file-download').hidden = false;
  const install = byId('app-install');
  const standalone = matchMedia('(display-mode: standalone), (display-mode: minimal-ui)');
  const isIOS = /iP(ad|hone|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let installedHere = false;

  function installOptions() {
    const prompt = window.harugyeolInstallPrompt;
    const done = standalone.matches || navigator.standalone === true || installedHere;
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

  if (window.isSecureContext && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', {scope: '/'}).then(async registration => {
      // Retire the subscription on devices that previously enabled daily reminders.
      const deviceKey = 'harugyeol.reminder.device.v1';
      if (!localStorage.getItem(deviceKey)) return;
      const subscription = await registration.pushManager?.getSubscription();
      if (!subscription || await subscription.unsubscribe()) localStorage.removeItem(deviceKey);
    }).catch(() => { /* Retry when the app next opens. */ });
  }
})();
