(() => {
  'use strict';
  const data = globalThis.DiaryData;
  const ignored = new Set(('나 내 내가 그 그날 날 날들 어느 언제 시간 때 것 거 좀 날에 에 의 에서 에는 부터 까지 ' +
    '일기 기록 하루 활동 관련 비슷한 쓴 적은 작성한 썼던 적었던 있었던 있었지 했던 했어 했지 했는지 했더라 했나요 했을까 ' +
    '무슨 뭐 뭘 무엇 어떤 보여 보여줘 보여주세요 찾아 찾아줘 찾아주세요 알려 알려줘 알려주세요 줘 주세요 검색 한 한날 난').split(' '));
  const localExpressions = [
    ['산책', '걷기', '걷', '걷고', '걷다', '걸었', '걸어', '걸으며'],
    ['비', '빗소리', '빗방울', '우산', '소나기'],
    ['긴장', '떨렸', '떨리', '초조'],
    ['피곤', '피로', '지친', '지쳤'],
    ['공연', '콘서트', '연주회', '공연장', '뮤지컬', '연극'],
    ['책읽기', '독서'],
    ['달리기', '조깅', '러닝'],
    ['자전거타기', '라이딩', '사이클링']
  ];
  // Keep the object with the verb: 영화 관람 and 공연 관람 describe different activities.
  const past = '(?:다|던|어(?:요)?|지|는데|습니다)?';
  const hada = '(?:하(?:기|러|다|고|는|던|며)|한|함|했' + past + '|해(?:서|요)?)?';
  const viewing = '(?:(?:관람|시청|구경|직관)' + hada + '|보(?:기|고|러|는|던|다|며)|본|봐|(?:봤|보았)' + past + ')';
  const viewingArt = '(?:감상' + hada + '|' + viewing + ')';
  const activityEnd = '(?:\\s*(?:다녀온|다녀왔다|갔' + past + '|왔' + past + '|간|온))?(?:날|을|를|은|는|도)?(?=$|[^가-힣])';
  function activity(name, object, verb) {
    const pattern = new RegExp('(?:' + object + ')(?:을|를)?\\s*(?:' + verb + ')' + activityEnd, 'g');
    return {name, pattern};
  }
  const activities = [
    activity('공연관람', '공연|콘서트|연주회|뮤지컬|연극', viewingArt),
    activity('영화관람', '영화', viewingArt),
    activity('전시관람', '전시회|전시', viewingArt),
    activity('책읽기', '책|도서', '읽(?:기|는|다|고|으며|은|던|었' + past + ')'),
    activity('음악감상', '음악|노래', '듣(?:기|는|다|고|던)|들(?:은|으며|었' + past + ')|감상' + hada),
    activity('자전거타기', '자전거', '타(?:기|는|다|고|던|며)|탄|탔' + past),
    activity('장보기', '(?<![가-힣])장', '보(?:기|러|고|는)|본|봤' + past)
  ];
  const otherViewing = new RegExp('([가-힣]{2,24}?)(?:을|를)?\\s*(?:(?:경기|시합)(?:를|을)?\\s*)?' +
    viewing + activityEnd, 'g');
  const lexicalViewing = new Set('미리 다시 찾아 알아 둘러 살펴 들여다 눈여겨 되돌아 돌아 돌이켜 내다'.split(' '));
  const generalViewing = /^(?:(?:관람|감상|시청|구경|직관)(?:하기|하다)?|보(?:기|는|고|러|다)|본|봤다|봐)$/;
  const fields = ['scene', 'work', 'breath', 'brain', 'body', 'discovery', 'why', 'question', 'experiment'];

  function fold(text) {
    return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function activityText(text, topics) {
    for (const {name, pattern} of activities) text = text.replace(pattern, ' ' + name + ' ');
    return text.replace(otherViewing, (whole, subject) => {
      // Leave lexical compounds such as 미리보기 intact. A two-syllable noun
      // remains useful on its own for searches such as 농구보기 or 야구를 본 날.
      if (lexicalViewing.has(subject)) return whole.replace(/\s+보기$/, '보기');
      if (subject.length === 2 && /[을를]$/.test(subject)) return whole;
      if (topics) topics.add(subject);
      return ' ' + subject + '관람 ';
    }).trim();
  }

  function wordRoot(word) {
    const root = word.replace(/(?:했었던|했었어|했었다|했어요|했는데|했던|하는|하기|했다|했어|한날|었던|았던|하던|하러|하고|한|에서|에게|으로|이랑|에는|까지|부터|은|는|이|가|을|를|와|과|랑|에|의)$/, '');
    return root.length >= 2 || /^(비|눈|잠|책|집|몸|밥|일|차|산|길|춤|꿈)$/.test(root) ? root : word;
  }

  function groupsFor(text) {
    const query = fold(text)
      .replace(/(?:무엇을|뭐를|뭘|뭐)\s*했(?:더라|는지|을까|나요|었지|었어|지|어|나)?(?=$|[^가-힣])/g, ' ')
      .replace(/(?:무슨|어떤)\s*일이\s*있었(?:는지|더라|나요|을까|지|어|나)?(?=$|[^가-힣])/g, ' ')
      .replace(/(비|눈)(?:가|이)?\s+(?:오는|오던|왔던|온|내린|내리던)(?=$|[^가-힣])/g, '$1');
    const topics = new Set();
    const terms = new Set((activityText(query, topics).match(/[\p{L}\p{N}]+/gu) || [])
      .filter(word => !ignored.has(word)).map(wordRoot).filter(word => word && !ignored.has(word)));
    for (const topic of topics) terms.add(topic);
    return [...terms].map(term => localExpressions.find(group => group.includes(term)) || [term]);
  }

  function yearFor(value, today) {
    const offsets = {올해: 0, 작년: -1, 지난해: -1, 재작년: -2, 내년: 1};
    return Object.hasOwn(offsets, value) ? Number(today.slice(0, 4)) + offsets[value] :
      value ? Number(value) : Number(today.slice(0, 4));
  }

  function calendarRange(year, month, day) {
    const ym = String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0');
    if (day !== undefined) {
      const date = data.shift(ym + '-' + String(day).padStart(2, '0'), 0);
      return [date, date];
    }
    const days = data.monthDays(ym);
    return [days[0], days[days.length - 1]];
  }

  function datePart(text, today, defaultYear = yearFor(null, today)) {
    let match = /(?:(?:(\d{4})\s*년|(올해|작년|지난해|재작년|내년))\s*)?(\d{1,2})\s*월(?:\s*(\d{1,2})\s*일)?/.exec(text);
    if (match) {
      const explicitYear = match[1] || match[2];
      return {match, range: calendarRange(explicitYear ? yearFor(explicitYear, today) : defaultYear, match[3], match[4])};
    }
    match = /\b(\d{4})\s*[-./]\s*(\d{1,2})(?:\s*[-./]\s*(\d{1,2}))?\.?(?!\d)/.exec(text);
    if (match) return {match, range: calendarRange(match[1], match[2], match[3])};
    match = /\b(\d{1,2})\/(\d{1,2})(?!\d)/.exec(text);
    if (match) return {match, range: calendarRange(defaultYear, match[1], match[2])};
    match = /(지난|저번|이번|다음)\s*(주말|주)(?:\s*([월화수목금토일])요일)?/.exec(text);
    if (match) {
      const offset = {지난: -1, 저번: -1, 이번: 0, 다음: 1}[match[1]];
      const days = data.week(data.shift(today, offset * 7));
      if (match[2] === '주말') return {match, range: [days[5], days[6]]};
      const day = match[3] && days['월화수목금토일'.indexOf(match[3])];
      return {match, range: day ? [day, day] : [days[0], days[6]]};
    }
    match = /(지난|저번|이번|다음)\s*(?:달|개월)(?:\s*(?:(\d{1,2})\s*일|(말일)))?/.exec(text);
    if (match) {
      const offset = {지난: -1, 저번: -1, 이번: 0, 다음: 1}[match[1]];
      const month = data.shiftMonth(today.slice(0, 7), offset);
      if (match[2]) return {match, range: calendarRange(month.slice(0, 4), month.slice(5), match[2])};
      const days = data.monthDays(month);
      if (match[3]) return {match, range: [days[days.length - 1], days[days.length - 1]]};
      return {match, range: [days[0], days[days.length - 1]]};
    }
    match = /(지난|저번|다가오는)\s*([월화수목금토일])요일/.exec(text);
    if (match) {
      const weekday = data.week(today).indexOf(today);
      const diff = '월화수목금토일'.indexOf(match[2]) - weekday;
      const offset = match[1] === '다가오는' ? (diff + 7) % 7 || 7 : -((7 - diff) % 7 || 7);
      const day = data.shift(today, offset);
      return {match, range: [day, day]};
    }
    match = /엊그제|그저께|그제|어제|오늘|내일|모레/.exec(text);
    if (match) {
      const day = data.shift(today, {엊그제: -2, 그저께: -2, 그제: -2, 어제: -1, 오늘: 0, 내일: 1, 모레: 2}[match[0]]);
      return {match, range: [day, day]};
    }
    match = /(\d{1,3})\s*일\s*전/.exec(text);
    if (match) {
      const day = data.shift(today, -Number(match[1]));
      return {match, range: [day, day]};
    }
    match = /(\d{4})\s*년|올해|작년|지난해|재작년|내년/.exec(text);
    if (match) {
      const year = yearFor(match[1] || match[0], today);
      return {match, range: [year + '-01-01', year + '-12-31']};
    }
    return null;
  }

  function rangeEnd(text, start, today) {
    const month = Number(start.slice(5, 7));
    const writtenMonth = /^(\d{1,2})\s*(?:월|\/)/.exec(text);
    // "12월 30일부터 1월 2일" crosses into the following year.
    const year = Number(start.slice(0, 4)) + (writtenMonth && Number(writtenMonth[1]) < month ? 1 : 0);
    const full = datePart(text.split('까지', 1)[0], today, year);
    if (full?.match.index === 0) return full;
    const day = /^(\d{1,2})\s*일/.exec(text);
    if (day) return {match: day, range: calendarRange(year, month, day[1])};
    const weekday = /^([월화수목금토일])요일/.exec(text);
    if (weekday) {
      const offset = ('월화수목금토일'.indexOf(weekday[1]) - data.week(start).indexOf(start) + 7) % 7;
      const end = data.shift(start, offset);
      return {match: weekday, range: [end, end]};
    }
    return null;
  }

  function parse(query, today = data.today()) {
    let text = fold(query);
    const separator = /부터|[~–]/.exec(text);
    const startText = separator ? text.slice(0, separator.index) : text;
    const left = datePart(startText, today);
    const found = left || (separator && datePart(text, today));
    let range = null;
    if (found) {
      range = found.range;
      const prefix = text.slice(0, found.match.index);
      let suffix = text.slice(found.match.index + found.match[0].length);
      const from = /^\s*(?:부터|[~–])\s*/.exec(suffix);
      if (from) {
        const after = suffix.slice(from[0].length);
        const until = rangeEnd(after, range[0], today);
        if (until) {
          range = [range[0], until.range[1]];
          if (range[1] < range[0]) throw new RangeError('종료 날짜를 시작 날짜 이후로 입력해 주세요.');
          suffix = after.slice(until.match[0].length).replace(/^\s*까지/, '');
        } else if (from[0].trim() === '부터') { range = [range[0], '9999-12-31']; suffix = after; }
      } else if (/^\s*까지/.test(suffix)) {
        range = ['0001-01-01', range[1]];
        suffix = suffix.replace(/^\s*까지/, '');
      }
      text = prefix + ' ' + suffix.replace(/^(?:에는|에서|의|에|은|는)/, '');
    }
    return {range, groups: groupsFor(text)};
  }

  function inRange(date, range) {
    return !range || date >= range[0] && date <= range[1];
  }

  function evidence(entry) {
    const lines = fields.map(field => entry[field]);
    for (const event of entry.events) lines.push([event.time, event.text].filter(Boolean).join(' '));
    if (entry.sleep !== '') lines.push('수면 ' + entry.sleep + '시간');
    if (entry.steps !== '') lines.push('걸음 수 ' + entry.steps + '보');
    return lines.filter(line => line?.trim());
  }

  function rank(dates, plan, read = data.get) {
    const results = [];
    let groups = plan.groups.map(group => group.map(term => activityText(fold(term))).filter(Boolean)).filter(group => group.length);
    // The query or the AI may supply 관람 as a separate concept or as an alias.
    // Alone it cannot establish that a diary mentions the requested subject.
    if (groups.some(group => group.some(term => !generalViewing.test(wordRoot(term))))) {
      groups = groups.map(group => group.filter(term => !generalViewing.test(wordRoot(term)))).filter(group => group.length);
    }
    if (!plan.range && !groups.length) return results;
    for (const date of dates) {
      if (!inRange(date, plan.range)) continue;
      const lines = evidence(read(date));
      if (!lines.length) continue;
      const matched = new Set();
      let best = 0;
      let excerpt = lines[0];
      for (const line of lines) {
        const text = fold(line);
        const normalized = activityText(text);
        const compact = normalized.replace(/\s+/g, '');
        const roots = new Set((text.match(/[\p{L}\p{N}]+/gu) || []).map(wordRoot));
        let hits = 0;
        groups.forEach((group, i) => {
          if (group.some(term => term.length === 1 ? roots.has(term) :
            text.includes(term) || normalized.includes(term) ||
            (/^[가-힣 ]{3,}$/.test(term) && compact.includes(term.replace(/ /g, ''))))) {
            matched.add(i);
            hits++;
          }
        });
        if (hits > best) { best = hits; excerpt = line; }
      }
      if (groups.length && !matched.size) continue;
      results.push({date, excerpt: excerpt.trim(), score: matched.size * (groups.length + 1) + best});
    }
    return results.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));
  }

  globalThis.DiarySearch = Object.freeze({parse, inRange, rank});
})();
