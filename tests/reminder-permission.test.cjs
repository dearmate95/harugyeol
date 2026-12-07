const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');

const settings = readFileSync(require.resolve('../src/app-settings.js'), 'utf8');
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

// Run the settings form with a browser that never settles its native permission prompt.
async function openSettings({appWindow = false, permission = 'default', onWrite} = {}) {
  const elements = new Map();
  function el(id) {
    if (!elements.has(id)) elements.set(id, Object.assign(new EventTarget(), {toggleAttribute() {}}));
    return elements.get(id);
  }
  const document = Object.assign(new EventTarget(), {getElementById: el, visibilityState: 'visible'});
  const dialog = el('app-settings');
  dialog.showModal = () => { dialog.open = true; };
  el('reminder-time').value = '21:00';
  const form = el('reminder-form');
  const notification = {permission};
  const prompts = [];
  notification.requestPermission = callback => { prompts.push(callback); };
  let pushPermission = 'prompt';
  const pushManager = {
    getSubscription: async () => null,
    permissionState: async () => pushPermission,
    subscribe: async () => {
      assert.ok(notification.permission === 'granted' || pushPermission === 'granted');
      return {toJSON: () => ({endpoint: 'test-only'})};
    },
  };
  const notifications = [];
  const registration = {pushManager, showNotification: async (title, options) => notifications.push({title, options})};
  const serviceWorker = Object.assign(new EventTarget(), {
    register: async () => registration, ready: Promise.resolve(registration),
  });
  const window = Object.assign(new EventTarget(), {Notification: notification, PushManager: {}, isSecureContext: true});
  const local = new Map();
  const schedules = [];
  const location = {protocol: 'https:', hostname: 'example.org', hash: '#settings'};
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString('base64url');
  vm.runInNewContext(settings, {
    window, document, Notification: notification, location,
    navigator: {userAgent: 'Android SamsungBrowser/29.0', serviceWorker, onLine: true}, matchMedia: () => ({matches: appWindow}),
    localStorage: {getItem: k => local.get(k), setItem: (k, v) => local.set(k, v)}, crypto: webcrypto, atob, btoa,
    queueMicrotask, AbortController, setTimeout: (fn, ms) => setTimeout(fn, ms).unref(), clearTimeout,
    setInterval: (fn, ms) => setInterval(fn, ms).unref(), clearInterval,
    fetch: async (url, options) => {
      assert.equal(url, '/api/reminders');
      if (options.method === 'GET') return Response.json({publicKey, reminder: null});
      assert.equal(options.method, 'PUT');
      schedules.push(JSON.parse(options.body).time);
      await onWrite?.(options);
      return new Response(null, {status: 204});
    },
  });
  await nextTurn();
  const submit = () => form.dispatchEvent(new Event('submit', {cancelable: true}));
  const close = () => {
    location.hash = '';
    dialog.open = false;
    dialog.dispatchEvent(new Event('close'));
  };
  return {el, document, notification, pushManager, prompts, schedules, notifications, submit, close,
    grantPush: () => { pushPermission = 'granted'; }};
}

test('a committed time change saves an enabled reminder, including a later choice made during the write', async () => {
  let finishWrite;
  const app = await openSettings({permission: 'granted', onWrite: options => {
    assert.equal(options.keepalive, true);
    if (JSON.parse(options.body).time === '18:04') return new Promise(resolve => { finishWrite = resolve; });
  }});
  const picker = app.el('reminder-time');
  function choose(value) { picker.value = value; picker.dispatchEvent(new Event('change')); }
  choose('18:03');
  assert.deepEqual(app.schedules, []);
  app.submit();
  await nextTurn();
  choose('18:04');
  assert.deepEqual(app.schedules, ['18:03', '18:04']);
  assert.equal(picker.disabled, false);
  choose('18:05');
  picker.dispatchEvent(new Event('blur'));
  assert.equal(app.schedules.length, 2);
  finishWrite();
  await nextTurn();
  assert.deepEqual(app.schedules, ['18:03', '18:04', '18:05']);
  assert.match(app.el('reminder-status').textContent, /매일 18:05/);
  picker.dispatchEvent(new Event('blur'));
  assert.equal(app.schedules.length, 3);
});

test('a device notification test uses the existing permission without changing the reservation', async () => {
  const app = await openSettings({permission: 'granted', appWindow: true});
  assert.equal(app.el('reminder-test').hidden, true);
  app.submit();
  await nextTurn();
  assert.equal(app.el('reminder-test').hidden, false);
  app.el('reminder-test').dispatchEvent(new Event('click'));
  await nextTurn();
  assert.equal(app.notifications.length, 1);
  assert.equal(app.notifications[0].options.renotify, true);
  assert.equal(app.notifications[0].options.silent, false);
  assert.equal(app.notifications[0].options.tag, 'harugyeol-device-test');
  assert.deepEqual(app.schedules, ['21:00']);
});

test('returning from site settings with an actual grant finishes one pending reservation', async () => {
  const app = await openSettings();
  app.submit();
  assert.equal(app.prompts.length, 1);
  assert.equal(app.el('reminder-retry').disabled, false);
  assert.equal(app.el('reminder-site-help').hidden, false);
  app.document.visibilityState = 'hidden';
  app.notification.permission = 'granted';
  app.document.dispatchEvent(new Event('visibilitychange'));
  await nextTurn();
  assert.deepEqual(app.schedules, []);
  app.document.visibilityState = 'visible';
  app.document.dispatchEvent(new Event('visibilitychange'));
  await nextTurn();
  app.prompts[0]('granted');
  await nextTurn();
  assert.deepEqual(app.schedules, ['21:00']);
  assert.match(app.el('reminder-status').textContent, /매일 21:00/);
});

test('checking an undecided site permission releases the button without enrolling on a late answer', async () => {
  const app = await openSettings();
  app.submit();
  app.el('reminder-retry').dispatchEvent(new Event('click'));
  await nextTurn();
  assert.equal(app.el('reminder-save').disabled, false);
  assert.match(app.el('reminder-status').textContent, /아직 허용되지/);
  app.notification.permission = 'granted';
  app.prompts[0]('granted');
  await nextTurn();
  assert.deepEqual(app.schedules, []);
  app.submit();
  await nextTurn();
  assert.equal(app.prompts.length, 1);
  assert.deepEqual(app.schedules, ['21:00']);
});

test('recheck can confirm a push grant when the notification getter still reports default', async () => {
  const app = await openSettings();
  app.submit();
  app.grantPush();
  app.el('reminder-retry').dispatchEvent(new Event('click'));
  await nextTurn();
  assert.deepEqual(app.schedules, ['21:00']);
  assert.match(app.el('reminder-status').textContent, /21:00 알림이 예약/);
});

test('a closed settings dialog discards its pending grant', async () => {
  const app = await openSettings();
  app.submit();
  app.close();
  await nextTurn();
  app.prompts[0]('granted');
  await nextTurn();
  assert.deepEqual(app.schedules, []);
});

test('a callback-only browser can grant permission without returning a Promise', async () => {
  const app = await openSettings();
  app.submit();
  app.notification.permission = 'granted';
  app.prompts[0]('granted');
  await nextTurn();
  assert.deepEqual(app.schedules, ['21:00']);
});

test('the installed app requests push on the enable tap and writes only after native registration', async () => {
  const app = await openSettings({appWindow: true});
  let allow;
  app.pushManager.subscribe = options => {
    assert.equal(options.userVisibleOnly, true);
    return new Promise(resolve => { allow = () => resolve({toJSON: () => ({endpoint: 'test-only'})}); });
  };
  app.submit();
  assert.equal(typeof allow, 'function');
  assert.equal(app.el('reminder-site-link').hidden, true);
  assert.doesNotMatch(app.el('reminder-site-instructions').textContent, /브라우저|일반 탭/);
  assert.equal(app.prompts.length, 0);
  assert.deepEqual(app.schedules, []);
  allow();
  await nextTurn();
  assert.deepEqual(app.schedules, ['21:00']);
});

test('an installed app with a missing prompt can request permission in the same settings dialog', async () => {
  const app = await openSettings({appWindow: true});
  const subscribe = app.pushManager.subscribe;
  let finishOld;
  app.pushManager.subscribe = () => new Promise(resolve => { finishOld = resolve; });
  app.submit();
  assert.equal(app.el('reminder-retry').textContent, '권한 창이 안 떠요');
  app.el('reminder-retry').dispatchEvent(new Event('click'));
  await nextTurn();
  assert.equal(app.el('reminder-save').textContent, '앱 알림 권한 요청');
  app.pushManager.subscribe = subscribe;
  app.submit();
  finishOld({toJSON: () => ({endpoint: 'old'})});
  await nextTurn();
  assert.deepEqual(app.schedules, []);
  assert.equal(app.el('reminder-site-link').hidden, true);
  app.notification.permission = 'granted';
  app.prompts[0]('granted');
  await nextTurn();
  assert.deepEqual(app.schedules, ['21:00']);
});

test('an explicit denial in the installed app never saves a schedule', async () => {
  const app = await openSettings({appWindow: true});
  app.pushManager.subscribe = () => {
    app.notification.permission = 'denied';
    throw new DOMException('Permission denied', 'NotAllowedError');
  };
  app.submit();
  await nextTurn();
  assert.equal(app.el('reminder-save').disabled, true);
  assert.match(app.el('reminder-status').textContent, /하루결 앱의 푸시 권한이 차단/);
  assert.equal(app.el('reminder-site-link').hidden, true);
  assert.deepEqual(app.schedules, []);
});

test('an app that requires a separate grant can use a fresh tap with a stale notification getter', async () => {
  const app = await openSettings({appWindow: true});
  const subscribe = app.pushManager.subscribe;
  app.pushManager.subscribe = () => { throw new DOMException('Tap required', 'NotAllowedError'); };
  app.submit();
  await nextTurn();
  assert.equal(app.el('reminder-save').textContent, '앱 알림 권한 요청');
  app.submit();
  app.grantPush();
  app.el('reminder-retry').dispatchEvent(new Event('click'));
  await nextTurn();
  assert.equal(app.el('reminder-save').textContent, '알림 켜기');
  assert.deepEqual(app.schedules, []);
  app.pushManager.subscribe = subscribe;
  app.submit();
  await nextTurn();
  assert.equal(app.prompts.length, 1);
  assert.deepEqual(app.schedules, ['21:00']);
});

test('closing the installed settings discards a late push registration', async () => {
  const app = await openSettings({appWindow: true});
  let finish;
  app.pushManager.subscribe = () => new Promise(resolve => { finish = resolve; });
  app.submit();
  app.close();
  await nextTurn();
  finish({toJSON: () => ({endpoint: 'late'})});
  await nextTurn();
  assert.deepEqual(app.schedules, []);
});
