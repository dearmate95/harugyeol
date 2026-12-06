import assert from 'node:assert/strict';
import test from 'node:test';
import { handleRecordSearch, reserveSearch } from '../netlify/lib/record-search.mjs';

const endpoint = 'https://diary.test/api/record-search';
const query = {query: '공연보기', today: '2026-12-06'};

async function runSearch({account = null, marker = 'guest', ip = '192.0.2.1', reserve} = {}) {
  const subjects = [];
  const modelInputs = [];
  const request = new Request(endpoint, {
    method: 'POST', headers: {
      Origin: new URL(endpoint).origin, 'Content-Type': 'application/json', 'X-Harugyeol-Account': marker,
    }, body: JSON.stringify(query),
  });
  const reply = await handleRecordSearch(request, {
    getUser: async () => account, clientIp: ip, getKey: () => 'test-only-secret',
    reserve: reserve ?? (async subject => { subjects.push(subject); }),
    send: async (_url, options) => {
      modelInputs.push(JSON.parse(JSON.parse(options.body).input));
      return Response.json({model: 'test-model', status: 'completed', output: [{
        type: 'message', content: [{type: 'output_text', text: JSON.stringify({start: '', end: '', groups: [['공연']]})}],
      }]});
    },
  });
  return {reply, subjects, modelInputs};
}

test('a guest search uses a stable private quota ID and sends only the query and date', async () => {
  const first = await runSearch();
  assert.equal(first.reply.status, 200);
  assert.deepEqual((await first.reply.json()).plan, {range: null, groups: [['공연']]});
  assert.deepEqual(first.modelInputs, [query]);
  assert.match(first.subjects[0], /^guest:[a-f0-9]{64}$/);
  assert.deepEqual((await runSearch()).subjects, first.subjects);
  assert.notDeepEqual((await runSearch({ip: '192.0.2.2'})).subjects, first.subjects);
});

test('signed-in searches keep using their existing account quota independently of client IP', async () => {
  const {reply, subjects} = await runSearch({account: {id: 'account-one'}, marker: 'account-one', ip: ''});
  assert.equal(reply.status, 200);
  assert.deepEqual(subjects, ['account-one']);
});

test('a changed session stops the search before reserving quota or calling the model', async () => {
  for (const [options, status] of [
    [{marker: 'previous-account'}, 401],
    [{account: {id: 'current-account'}}, 403],
  ]) {
    const result = await runSearch(options);
    assert.equal(result.reply.status, status);
    assert.deepEqual(result.subjects, []);
    assert.deepEqual(result.modelInputs, []);
  }
});

test('a guest request without a platform IP can fall back to device search', async () => {
  const {reply, subjects, modelInputs} = await runSearch({ip: ''});
  assert.equal(reply.status, 503);
  assert.equal((await reply.json()).error, 'guest_quota_unavailable');
  assert.deepEqual(subjects, []);
  assert.deepEqual(modelInputs, []);
});

test('guest quota exhaustion rolls back the shared site reservation before the model call', async () => {
  const counters = [];
  const transaction = [];
  const db = {pool: {connect: async () => ({
    async query(sql, params) {
      if (!params) { transaction.push(sql); return; }
      counters.push(params);
      return params[0] === 'site' ? {rowCount: 1, rows: [{calls: 24}]} : {rowCount: 0};
    },
    release() {},
  })}};
  const {reply, modelInputs} = await runSearch({reserve: subject => reserveSearch(subject, db)});
  assert.equal(reply.status, 429);
  assert.equal((await reply.json()).error, 'daily_limit');
  assert.deepEqual(counters[0], ['site', 1000]);
  assert.match(counters[1][0], /^user:guest:[a-f0-9]{64}$/);
  assert.equal(counters[1][1], 100);
  assert.deepEqual(transaction, ['BEGIN', 'ROLLBACK']);
  assert.deepEqual(modelInputs, []);
});
