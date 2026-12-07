const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');

const settings = readFileSync(require.resolve('../src/app-settings.js'), 'utf8');
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

// Run the settings form with a browser that never settles its native permission prompt.
async function openSettings() {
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
  const notification = {permission: 'default'};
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
  const registration = {pushManager};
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
    navigator: {userAgent: 'Android SamsungBrowser/29.0', serviceWorker, onLine: true}, matchMedia: () => ({matches: true}),
    localStorage: {getItem: k => local.get(k), setItem: (k, v) => local.set(k, v)}, crypto: webcrypto, atob, btoa,
    queueMicrotask, AbortController, setTimeout: (fn, ms) => setTimeout(fn, ms).unref(), clearTimeout,
    setInterval: (fn, ms) => setInterval(fn, ms).unref(), clearInterval,
    fetch: async (url, options) => {
      assert.equal(url, '/api/reminders');
      if (options.method === 'GET') return Response.json({publicKey, reminder: null});
      assert.equal(options.method, 'PUT');
      schedules.push(JSON.parse(options.body).time);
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
  return {el, document, notification, prompts, schedules, submit, close,
    grantPush: () => { pushPermission = 'granted'; }};
}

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
