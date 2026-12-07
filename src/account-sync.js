(() => {
  'use strict';

  const storage = window.AccountStorage;
  const files = window.HaruAccountFiles;
  const baseline = window.HaruBaseline;
  const main = document.getElementById('main');
  const state = {user: null, status: 'loading', googleAvailable: false, canImport: false,
    busy: false, needsChoice: false, readyToEdit: false, sessionPresent: false, backupReady: false,
    closingPrivateView: false, message: ''};
  let sdk;
  let accountId;
  let leaving = false;
  let loggingOut = false;
  let bootFailed = false;
  let backedUpStamp;
  let timer;
  let tail = Promise.resolve();

  function update(values) {
    Object.assign(state, values);
    window.dispatchEvent(new Event('haru:account'));
  }

  function reloadPrivateView() {
    if (leaving) return;
    leaving = true;
    update({closingPrivateView: true, readyToEdit: false});
    clearTimeout(timer);
    document.body.style.visibility = 'hidden';
    document.body.inert = true;
    location.reload();
  }

  function limit(promise, milliseconds) {
    let timeout;
    const expiry = new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('timeout')), milliseconds);
    });
    return Promise.race([promise, expiry]).finally(() => clearTimeout(timeout));
  }

  async function loadIdentity() {
    if (window.HaruIdentity) return window.HaruIdentity;
    if (location.protocol !== 'https:') return null;
    await limit(new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/identity-client.js';
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    }), 12000);
    if (!window.HaruIdentity) throw new Error('identity_client_missing');
    return window.HaruIdentity;
  }

  async function checkProvider() {
    try {
      const settings = await limit(sdk.settings(), 12000);
      update({googleAvailable: settings.providers?.google === true});
    } catch { update({googleAvailable: false}); }
  }

  class Failure extends Error {
    constructor(status) { super(String(status)); this.status = status; }
  }

  async function api(id, path, options = {}) {
    if (!id || leaving) throw new Failure(403);
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 35000);
    try {
      const result = await fetch(path, {...options, credentials: 'same-origin', redirect: 'error',
        cache: 'no-store', signal: controller.signal,
        headers: {...options.headers, 'X-Harugyeol-Account': id}});
      if (!result.ok) throw new Failure(result.status);
      if (result.status === 204) return;
      if (path.startsWith('/api/account-photo')) return await result.blob();
      const value = await result.json();
      if (value.userId !== id) throw new Failure(403);
      if (!Number.isSafeInteger(value.revision) || value.revision < 0) throw new Failure(502);
      return value;
    } finally { clearTimeout(deadline); }
  }

  function photoPath(hash) { return '/api/account-photo?hash=' + encodeURIComponent(hash); }

  async function remoteData(id) {
    let response;
    try { response = await api(id, '/api/account-data'); }
    catch (error) {
      if (error.status !== 401) throw error;
      await limit(sdk.refresh(), 12000).catch(() => {});
      response = await api(id, '/api/account-data');
    }
    if (response.data === null ? response.revision !== 0 : !window.validAccountManifest(response.data)) {
      throw new Failure(502);
    }
    return response;
  }

  async function save(snapshot, remote) {
    const {data, chunks} = snapshot;
    if (!window.validAccountManifest(data)) throw new Failure(400);
    const known = new Set(remote.data?.originals.flatMap(file => file.chunks));
    for (const hash of new Set(data.originals.flatMap(file => file.chunks))) {
      if (known.has(hash)) continue;
      const bytes = chunks.get(hash);
      if (!bytes) throw new Failure(422);
      await api(accountId, photoPath(hash), {method: 'PUT', body: bytes,
        headers: {'Content-Type': 'application/octet-stream'}});
    }
    const {revision} = await api(accountId, '/api/account-data', {method: 'PUT',
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify({baseRevision: remote.revision, data})});
    return revision;
  }

  // Object key order and the enumeration order of IndexedDB rows can vary across devices.
  function manifestKey(data) {
    if (!data) return '';
    const byId = (a, b) => String(a.id).localeCompare(String(b.id), 'en');
    return JSON.stringify({...data, folders: [...data.folders].sort(byId),
      photoMetadata: [...data.photoMetadata].sort(byId), originals: [...data.originals].sort(byId)},
    (_, value) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  }

  function conflict(needsChoice = false) {
    update({status: 'conflict', needsChoice, backupReady: needsChoice && backedUpStamp === storage.status().stamp, message: needsChoice
      ? '같은 기록을 두 기기에서 다르게 수정했어요. 이 기기의 수정본을 백업한 뒤 계정에 저장된 기록을 열 수 있어요.' : ''});
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => { if (!leaving && state.status !== 'conflict') run(synchronize); }, 900);
  }

  function settled() {
    const dirty = storage.status().dirty;
    update({status: dirty ? 'pending' : 'synced', needsChoice: false, message: ''});
    if (dirty) schedule();
  }

  async function installSnapshot(data, chunks, revision, stamp, replaceDirty = false) {
    await storage.restore(data, hash => chunks?.get(hash) || api(accountId, photoPath(hash)),
      {revision, expectedStamp: stamp, replaceDirty, discardReplaced: replaceDirty});
    await baseline.write(accountId, revision, data);
  }

  async function synchronize(remote) {
    remote ||= await remoteData(accountId);
    const local = storage.status();
    // Another tab can finish a save while this operation waits for the account lock.
    if (remote.revision < local.revision) remote = await remoteData(accountId);
    if (remote.revision < local.revision) throw new Failure(503);
    if (remote.revision === local.revision && remote.data) await baseline.write(accountId, remote.revision, remote.data);
    if (local.dirty) {
      if (remote.revision !== local.revision && state.status === 'conflict' && state.needsChoice) return;
      update({status: 'syncing'});
      const snapshot = await storage.snapshot();
      if (remote.revision !== local.revision) {
        if (manifestKey(remote.data) !== manifestKey(snapshot.data)) { conflict(); return; }
        storage.markSynced(snapshot.stamp, remote.revision);
      } else {
        const revision = await save(snapshot, remote);
        storage.markSynced(snapshot.stamp, revision);
        await baseline.write(accountId, revision, snapshot.data);
      }
    } else if (remote.revision !== local.revision) {
      if (!remote.data) throw new Failure(502);
      update({status: 'syncing'});
      await installSnapshot(remote.data, null, remote.revision, local.stamp);
    }
    settled();
  }

  function report(error) {
    if (leaving) return;
    if (error.status === 401 || error.status === 403) {
      if (accountId && state.readyToEdit) { reloadPrivateView(); return; }
      update({status: 'expired', message: ''});
    } else if (error.status === 409) {
      conflict();
    } else {
      const messages = {
        413: '기록 목록이 한 번에 저장할 수 있는 크기를 넘었어요. 이 기기의 수정본은 남아 있어요.',
        422: '사진 원본을 모두 확인하지 못했어요. 다시 동기화해 주세요.',
        503: '계정 저장 서버에 잠시 연결할 수 없어요. 잠시 후 다시 시도해 주세요.'
      };
      if (state.needsChoice) {
        update({status: 'conflict', message: messages[error.status] || '계정 기록을 열지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.'});
      } else {
        update({status: navigator.onLine ? 'error' : 'offline', message: messages[error.status] || ''});
      }
    }
  }

  function run(task) {
    const execute = async () => {
      if (!accountId || leaving) return;
      update({busy: true, message: ''});
      try {
        if (navigator.locks) await navigator.locks.request('harugyeol.cloud/' + accountId, () => task());
        else await task();
      } catch (error) { report(error); }
      finally { if (!leaving) update({busy: false}); }
    };
    tail = tail.then(execute, execute);
    return tail;
  }

  async function importGuest() {
    if (!state.canImport || state.status !== 'synced') return;
    await run(async () => {
      const remote = await remoteData(accountId);
      const before = storage.status();
      if (before.dirty || before.revision !== remote.revision) { await synchronize(remote); return; }
      update({status: 'syncing'});
      const guest = await storage.snapshot({guest: true});
      const merged = files.merge({data: remote.data}, guest);
      if (manifestKey(merged.data) !== manifestKey(remote.data)) {
        const revision = await save(merged, remote);
        await installSnapshot(merged.data, merged.chunks, revision, before.stamp);
      }
      settled();
      update({canImport: false, message: '게스트 기록을 가져왔어요. 이 브라우저의 게스트 원본도 보관돼 있어요.'});
    });
  }

  async function handleConflict(useCloud) {
    if (state.status !== 'conflict') return;
    await run(async () => {
      const remote = await remoteData(accountId);
      const before = storage.status();
      if (!before.dirty || before.revision === remote.revision) { await synchronize(remote); return; }
      const local = await storage.snapshot();
      if (useCloud) {
        if (!state.needsChoice || !remote.data) return;
        if (local.stamp !== backedUpStamp) {
          update({backupReady: false, message: '백업 이후 수정한 내용이 있어요. 최신 수정본을 다시 백업해 주세요.'});
          return;
        }
        await installSnapshot(remote.data, local.chunks, remote.revision, local.stamp, true);
      } else {
        const base = await baseline.read(accountId, before.revision);
        const merged = (before.revision === 0 || base) && files.reconcile(base, local, {data: remote.data});
        if (!merged) { conflict(true); return; }
        let revision = remote.revision;
        if (manifestKey(merged.data) !== manifestKey(remote.data)) revision = await save(merged, remote);
        await installSnapshot(merged.data, merged.chunks, revision, local.stamp, true);
      }
      settled();
    });
  }

  async function boot() {
    try {
      sdk = await loadIdentity();
      if (!sdk) { storage.bind(null); update({status: 'unavailable', readyToEdit: true}); return; }
      void checkProvider();
      await limit(sdk.handleAuthCallback(), 15000);
      // The first getUser() can emit a login while restoring this same session.
      const user = await limit(sdk.getUser(), 15000);
      const expectedUser = user?.id || null;
      sdk.onAuthChange((event, profile) => {
        if (loggingOut) return;
        if ((event === 'logout' && expectedUser !== null) ||
            (event === 'login' && (profile?.id || null) !== expectedUser)) reloadPrivateView();
      });
      if (expectedUser) update({sessionPresent: true});
      if (user?.id) {
        const remote = await remoteData(user.id);
        storage.bind(user.id);
        accountId = user.id;
        update({user: {id: user.id, email: user.email}, status: 'syncing'});
        await run(() => synchronize(remote));
        // A failed first download must not expose an empty or stale diary as writable.
        if (['expired', 'error', 'offline'].includes(state.status) &&
            (!storage.status().dirty && storage.status().revision !== remote.revision || state.status === 'expired')) {
          bootFailed = true;
          throw new Error('account_not_loaded');
        }
        if (leaving || (await limit(sdk.getUser(), 12000))?.id !== accountId) {
          reloadPrivateView();
          throw new Failure(403);
        }
        storage.hasGuestData().then(value => update({canImport: value})).catch(() => {});
      } else {
        storage.bind(null);
        update({status: 'guest'});
      }
      update({readyToEdit: true});
    } catch (error) {
      if (!bootFailed) report(error);
      bootFailed = true;
      if (!state.message) update({message: '기록을 열기 전에 계정을 확인해야 해요. 설정에서 다시 확인하거나 같은 계정으로 로그인해 주세요.'});
      throw error; // The diary and exports stay locked until a successful boot.
    }
  }

  async function refresh() {
    if (bootFailed) { location.reload(); return; }
    if (accountId) { await run(() => synchronize()); return; }
    if (!sdk || await sdk.getUser()) { location.reload(); return; }
    await checkProvider();
    update({status: 'guest', message: ''});
  }

  async function logout() {
    if (!state.sessionPresent || window.haruCanLeaveDiary?.() === false) return;
    clearTimeout(timer);
    const end = async () => {
      // Attempt the last edit before ending the session. A failed upload stays in
      // the original account namespace and can be retried after its next login.
      if (accountId && storage.status().dirty && navigator.onLine && state.status !== 'conflict') {
        try { await synchronize(); } catch { /* The draft remains dirty. */ }
      }
      loggingOut = true;
      try { await sdk.logout(); }
      catch {
        loggingOut = false;
        update({status: 'error', message: '로그아웃하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.'});
        return;
      }
      try { if (accountId && await storage.clearCleanCache()) await baseline.clear(accountId); }
      finally { reloadPrivateView(); }
    };
    if (accountId) await run(end);
    else await end();
  }

  async function exportLocal() {
    if (!accountId || !state.readyToEdit) return;
    const snapshot = await storage.snapshot();
    await files.backup(snapshot);
    backedUpStamp = snapshot.stamp;
    update({backupReady: storage.status().stamp === backedUpStamp});
  }

  function resume() {
    if (state.readyToEdit && accountId && !state.busy && state.status !== 'conflict' && !leaving) run(() => synchronize());
  }

  window.addEventListener('harugyeol:data-change', () => {
    if (!accountId || leaving) return;
    if (state.backupReady) update({backupReady: false});
    if (state.status === 'conflict') return;
    update({status: navigator.onLine ? 'pending' : 'offline', message: ''});
    if (navigator.onLine) schedule();
  });
  window.addEventListener('online', resume);
  window.addEventListener('focus', resume);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); });
  window.addEventListener('storage', event => {
    if (!accountId || leaving) return;
    const prefix = 'harugyeol.account/' + encodeURIComponent(accountId) + '/';
    if (event.key === null || event.key === prefix + 'active') reloadPrivateView();
  });
  window.addEventListener('pagehide', () => {
    if (accountId) document.body.style.visibility = 'hidden';
  });
  window.addEventListener('pageshow', event => { if (event.persisted && accountId) reloadPrivateView(); });

  // Wait until all embedded modules are defined before reading or binding a diary.
  main.inert = true;
  const ready = new Promise(resolve => document.readyState === 'loading'
    ? document.addEventListener('DOMContentLoaded', resolve, {once: true}) : resolve()).then(boot);
  window.HaruAccount = Object.freeze({ready, getState: () => ({...state}),
    loginGoogle: async () => { if (state.googleAvailable) await sdk.loginGoogle(); },
    refresh, logout, importGuest, resolveConflict: () => handleConflict(false), useCloud: () => handleConflict(true),
    exportLocal});
})();
