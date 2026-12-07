const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// Exercise the SDK bundle shipped to phones. Only the browser and Identity service are fixtures.
const script = readFileSync(resolve(__dirname, '../pwa/identity-client.js'), 'utf8');
const origin = 'https://diary.example.invalid';

function phone() {
  const records = new Map();
  const cookies = new Map();
  let now = Date.now();
  let refreshes = 0;
  let authorized = true;
  const user = {id: 'test-reader', email: 'reader@example.invalid', app_metadata: {provider: 'google'}};
  function issue() {
    const claims = {sub: user.id, exp: Math.floor(now / 1000) + 3600};
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return {access_token: 'fixture.' + payload + '.local', refresh_token: 'local-' + refreshes, expires_in: 3600};
  }
  let tokens = issue();
  async function fetchFixture(url, options) {
    const path = new URL(url).pathname;
    if (path === '/.netlify/identity/user' && authorized &&
        options.headers.Authorization === 'Bearer ' + tokens.access_token) return Response.json(user);
    if (path === '/.netlify/identity/token' && authorized &&
        new URLSearchParams(options.body).get('refresh_token') === tokens.refresh_token) {
      refreshes++;
      tokens = issue();
      return Response.json(tokens);
    }
    if (path === '/.netlify/identity/logout') { authorized = false; return new Response(null, {status: 204}); }
    return Response.json({error: 'invalid_grant'}, {status: 401});
  }
  const document = {
    get cookie() { return [...cookies].map(([name, value]) => name + '=' + value).join('; '); },
    set cookie(raw) {
      const [name, value] = raw.split(';')[0].split('=');
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
  };
  function open(callback = false) {
    const location = new URL(origin);
    if (callback) location.hash = new URLSearchParams(tokens).toString();
    const sandbox = {location, document, URL, URLSearchParams, atob, fetch: fetchFixture,
      Date: class extends Date { static now() { return now; } },
      localStorage: {
        getItem: key => records.get(key) ?? null, setItem: (key, value) => records.set(key, value),
        removeItem: key => records.delete(key)
      },
      history: {replaceState() { location.hash = ''; }}, addEventListener() {},
      setTimeout: (fn, ms) => setTimeout(fn, ms).unref(), clearTimeout};
    sandbox.window = sandbox;
    vm.runInNewContext(script, sandbox);
    return sandbox.HaruIdentity;
  }
  return {open, records, cookies, user, expireAccess() { now += 3700_000; },
    get refreshes() { return refreshes; },
    hasServerCookies() {
      return cookies.get('nf_jwt') === tokens.access_token && cookies.get('nf_refresh') === tokens.refresh_token;
    }};
}

test('a cold start restores the SDK session and explicit logout stays signed out', async () => {
  const device = phone();
  await device.open(true).handleAuthCallback();
  assert.ok(device.records.has('gotrue.user'));
  device.cookies.clear();
  const app = device.open();
  assert.equal((await app.getUser())?.id, device.user.id);
  assert.ok(device.hasServerCookies());
  await app.logout();
  assert.equal(await device.open().getUser(), null);
  assert.equal(device.cookies.size, 0);
  assert.equal(device.records.has('gotrue.user'), false);
});

test('an expired access token can renew after reopening and the rotated session survives the next start', async () => {
  const device = phone();
  await device.open(true).handleAuthCallback();
  device.cookies.clear();
  device.expireAccess();
  const app = device.open();
  assert.equal((await app.getUser())?.id, device.user.id);
  await app.refresh();
  assert.equal(device.refreshes, 1);
  device.cookies.clear();
  assert.equal((await device.open().getUser())?.id, device.user.id);
  assert.ok(device.hasServerCookies());
});

test('a partial cookie from another session or a saved session for another site is never paired', async () => {
  for (const mismatch of ['cookie', 'site']) {
    const device = phone();
    await device.open(true).handleAuthCallback();
    device.cookies.clear();
    if (mismatch === 'cookie') device.cookies.set('nf_refresh', 'another-session');
    else {
      const saved = JSON.parse(device.records.get('gotrue.user'));
      saved.url = 'https://another.example.invalid/.netlify/identity';
      device.records.set('gotrue.user', JSON.stringify(saved));
    }
    assert.equal(await device.open().getUser(), null);
    assert.equal(device.cookies.has('nf_jwt'), false);
  }
});
