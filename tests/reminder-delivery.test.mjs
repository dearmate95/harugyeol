import assert from 'node:assert/strict';
import {createECDH, randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {generateVAPIDKeys} from 'web-push';
import {sendPush} from '../netlify/lib/scheduler.mjs';

test('the scheduled Web Push carries an encrypted body and requests prompt delivery', async () => {
  const target = {endpoint: 'https://fcm.googleapis.com/wp/local-test', keys: {
    p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
    auth: randomBytes(16).toString('base64url')
  }};
  const result = await sendPush(target, generateVAPIDKeys(), {transport: async (url, options) => {
    assert.equal(url, target.endpoint);
    const headers = new Headers(options.headers);
    assert.equal(headers.get('Content-Encoding'), 'aes128gcm');
    assert.equal(headers.get('Urgency'), 'high');
    assert.equal(headers.get('TTL'), '1800');
    assert.ok(options.body.byteLength > 0);
    assert.equal(options.body.byteLength, Number(headers.get('Content-Length')));
    return new Response(null, {status: 201});
  }});
  assert.equal(result.status, 201);
});

test('a replacement daily notification asks the device to alert again', async () => {
  const handlers = new Map();
  const shown = [];
  const worker = {addEventListener: (type, fn) => handlers.set(type, fn),
    registration: {async showNotification(title, options) { shown.push({title, options}); }}};
  const source = await readFile(new URL('../pwa/sw.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, {self: worker});
  for (let i = 0; i < 2; i++) {
    let shownPromise;
    handlers.get('push')({waitUntil(promise) { shownPromise = promise; }});
    await shownPromise;
  }
  assert.equal(shown.length, 2);
  for (const {title, options} of shown) {
    assert.equal(title, '하루결');
    assert.equal(options.tag, 'harugyeol-daily-reminder');
    assert.equal(options.renotify, true);
    assert.equal(options.silent, false);
  }
});
