const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/diary-data.js');
require('../src/record-search.js');

const data = globalThis.DiaryData;
const search = globalThis.DiarySearch;
const records = new Map([
  ['2026-12-05', data.normalize({scene: '동아리 졸업 공연 관람', events: [{time: '15:00', text: '학교에서 출발'}]})],
  ['2026-12-04', data.normalize({scene: '친구를 만났다', events: [{time: '19:00', text: '졸업공연관람'}]})],
  ['2026-12-03', data.normalize({scene: '미술관에서 전시 관람'})],
  ['2026-12-02', data.normalize({scene: '집에서 영화 보기'})],
]);

function run(plan) {
  return search.rank([...records.keys()], plan, date => records.get(date));
}

test('공연보기 finds the performance in a scene or time record across spacing and inflection', () => {
  for (const query of ['공연보기', '공연 보기', '공연을 본 날', '공연 관람']) {
    const hits = run(search.parse(query, '2026-12-06'));
    assert.deepEqual(hits.map(hit => hit.date).sort(), ['2026-12-04', '2026-12-05'], query);
    assert.match(hits.find(hit => hit.date === '2026-12-04').excerpt, /졸업공연관람/);
  }
});

test('a generic viewing verb in an expanded plan does not match unrelated films or exhibitions', () => {
  const hits = run({range: null, groups: [['공연', '콘서트'], ['보기', '관람']]});
  assert.deepEqual(hits.map(hit => hit.date).sort(), ['2026-12-04', '2026-12-05']);
});

test('a new subject can match even when the viewing verb is written differently', () => {
  const sports = new Map([
    ['2026-12-05', data.normalize({scene: '학교 농구 경기 관람'})],
    ['2026-12-04', data.normalize({scene: '집에서 영화 보기'})],
  ]);
  for (const query of ['농구보기', '농구를 본 날']) {
    const hits = search.rank([...sports.keys()], search.parse(query, '2026-12-06'), date => sports.get(date));
    assert.deepEqual(hits.map(hit => hit.date), ['2026-12-05'], query);
  }
});

test('date filters and literal event searches still open the matching day', () => {
  const filtered = run(search.parse('12월 5일 공연보기', '2026-12-06'));
  assert.deepEqual(filtered.map(hit => hit.date), ['2026-12-05']);
  assert.match(run(search.parse('출발', '2026-12-06'))[0].excerpt, /15:00 학교에서 출발/);
});
