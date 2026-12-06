(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const account = window.HaruAccount;
  const data = window.DiaryData;
  const search = window.DiarySearch;
  const launcher = byId('record-search-open');
  const dialog = byId('record-search');
  const form = byId('record-search-form');
  const query = byId('record-search-query');
  const submit = form.querySelector('[type=submit]');
  const log = byId('record-search-log');
  const welcome = byId('record-search-welcome');
  const privacy = byId('record-search-privacy');
  const hosted = location.protocol === 'https:';
  let session;
  let owner;
  let capability;

  function currentOwner() { return account?.getState().user?.id || null; }
  function ready() {
    return !document.body.inert && !byId('main').inert && !account?.getState().closingPrivateView &&
      typeof window.openDiaryRecord === 'function';
  }
  function updateAccess() {
    launcher.hidden = !ready();
    if (dialog.open && (!ready() || owner !== currentOwner())) dialog.close();
  }
  function element(tag, className, text) {
    const item = document.createElement(tag);
    item.className = className;
    item.textContent = text;
    return item;
  }
  function active(token) {
    return token === session && !token.signal.aborted && dialog.open && ready() && currentOwner() === owner;
  }
  function describeMode(configured) {
    if (!hosted) return '이 기기에 저장된 기록에서 날짜와 단어를 찾아요.';
    if (configured === false) return 'OpenAI 키 연결 대기 중 · 지금은 이 기기에서 날짜와 단어를 찾아요.';
    if (!owner) return '기기에서 검색해요. OpenAI 연관 검색은 로그인한 계정에서 사용할 수 있어요.';
    return '상황 검색 시 검색 문장과 기준 날짜만 OpenAI에 보내요. 일기 본문은 기기에서 찾아요.';
  }
  async function requestJSON(options, token, timeout) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, timeout);
    if (token.signal.aborted) abort();
    else token.signal.addEventListener('abort', abort, {once: true});
    try {
      const reply = await fetch('/api/record-search', {
        credentials: 'same-origin', cache: 'no-store', redirect: 'error', ...options, signal: controller.signal
      });
      if (reply.status === 401 || reply.status === 403) return {reply, value: null};
      return {reply, value: await reply.json()};
    } finally {
      clearTimeout(timer);
      token.signal.removeEventListener('abort', abort);
    }
  }
  async function checkCapability(token) {
    if (!hosted) return false;
    try {
      const {reply, value} = await requestJSON({}, token, 3500);
      if (!reply.ok) throw new Error();
      if (typeof value.configured !== 'boolean') throw new Error();
      if (active(token)) privacy.textContent = describeMode(value.configured);
      return value.configured;
    } catch {
      if (active(token)) privacy.textContent = '연결 상태를 확인할 수 없어 이 기기에서 검색해요.';
      return false;
    }
  }

  if (typeof dialog.showModal !== 'function') return;
  function clearConversation() {
    session?.abort();
    session = null;
    owner = null;
    launcher.setAttribute('aria-expanded', 'false');
    log.replaceChildren();
    welcome.hidden = false;
    query.value = '';
    submit.disabled = false;
  }
  launcher.addEventListener('click', () => {
    if (dialog.open || !ready() || !window.haruCanLeaveDiary()) return;
    // close events are queued; a quick reopen can precede the previous event.
    clearConversation();
    session = new AbortController();
    owner = currentOwner();
    launcher.setAttribute('aria-expanded', 'true');
    privacy.textContent = describeMode(null);
    dialog.showModal();
    capability = checkCapability(session);
    query.focus();
  });
  byId('record-search-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (!dialog.open) clearConversation();
  });
  welcome.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button) { query.value = button.textContent; query.focus(); }
  });
  window.addEventListener('haru:account', updateAccess);
  Promise.resolve(account?.ready).then(updateAccess, updateAccess);

  function renderMatches(section, hits) {
    let count = 0;
    const more = element('button', 'search-more', '');
    more.type = 'button';
    function addPage() {
      const page = hits.slice(count, count + 5);
      let nextFocus;
      for (const hit of page) {
        const button = element('button', 'search-hit', '');
        button.type = 'button';
        const date = element('time', '', hit.date.replaceAll('-', '.'));
        date.dateTime = hit.date;
        button.append(date, element('span', '', hit.excerpt));
        button.addEventListener('click', () => {
          if (!ready() || currentOwner() !== owner) { dialog.close(); return; }
          dialog.close();
          window.openDiaryRecord({view: 'daily', key: hit.date});
        });
        more.before(button);
        if (count && !nextFocus) nextFocus = button;
      }
      count += page.length;
      more.hidden = count >= hits.length;
      more.textContent = '기록 더 보기 · 남은 ' + (hits.length - count) + '건';
      nextFocus?.focus();
    }
    more.addEventListener('click', addPage);
    section.append(more);
    addPage();
  }

  function dateLabel(range) {
    if (!range) return '';
    const [from, to] = range.map(date => date.replaceAll('-', '.'));
    if (range[0] === '0001-01-01' && range[1] === '9999-12-31') return '전체 기간 · ';
    if (from !== to && range[0] === '0001-01-01') return to + '까지 · ';
    if (from !== to && range[1] === '9999-12-31') return from + '부터 · ';
    return (from === to ? from : from + ' – ' + to) + ' · ';
  }

  const errors = {
    ai_unconfigured: 'OpenAI 키 연결 대기 중이에요.',
    daily_limit: '오늘의 OpenAI 검색 횟수를 모두 사용했어요.',
    provider_key: 'OpenAI가 프로젝트 키를 인증하지 못했어요.',
    model_access: 'OpenAI 프로젝트의 모델 접근 권한을 확인해야 해요.',
    provider_request: 'OpenAI가 검색 요청을 처리하지 못했어요.',
    provider_limit: 'OpenAI 사용 한도에 도달했어요.',
    provider_timeout: 'OpenAI 응답 시간이 초과됐어요.',
  };
  async function expandedPlan(text, today, token) {
    const {reply, value: result} = await requestJSON({
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Harugyeol-Account': owner},
      body: JSON.stringify({query: text, today}),
    }, token, 50000);
    if (!reply.ok) {
      if ([401, 403].includes(reply.status)) return {accountChanged: true};
      return {notice: errors[result?.error] || 'OpenAI 검색을 사용할 수 없어요.'};
    }
    if (!Array.isArray(result?.plan?.groups)) throw new Error();
    return {plan: result.plan};
  }

  function includeExpansion(local, expansion) {
    const range = local.range || expansion.range;
    if (!expansion.groups.length) {
      // A calendar phrase that only the model recognized needs no activity filter.
      return {...local, range, groups: local.range ? local.groups : []};
    }
    const groups = local.groups.map(terms => new Set(terms));
    for (const terms of expansion.groups) {
      const synonyms = terms.map(term => term.normalize('NFKC').toLowerCase().trim());
      const related = groups.find(group => synonyms.some(term => group.has(term)));
      if (related) synonyms.forEach(term => related.add(term));
      else groups.push(new Set(synonyms));
    }
    return {...local, range, groups: groups.map(group => [...group])};
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const text = query.value.trim();
    const token = session;
    if (!text || !token || submit.disabled || !active(token)) return;
    submit.disabled = true;
    query.value = '';
    welcome.hidden = true;
    const turn = element('section', 'search-turn', '');
    const reply = element('p', 'search-reply', '기록을 찾고 있어요…');
    const cards = element('div', 'search-cards', '');
    turn.append(element('p', 'search-question', text), reply, cards);
    if (log.children.length >= 6) log.firstElementChild.remove();
    log.append(turn);
    turn.scrollIntoView({block: 'nearest'});
    try {
      const today = data.today();
      let plan = search.parse(text, today);
      if (!plan.range && !plan.groups.length) { reply.textContent = '날짜나 기억나는 활동을 한 가지 적어 주세요.'; return; }
      const dates = data.dates().filter(date => search.inRange(date, plan.range));
      let source = '기기에서 찾은 기록';
      if (dates.length && plan.groups.length && owner && await capability) {
        if (!active(token)) return;
        let result;
        try { result = await expandedPlan(text, today, token); }
        catch { result = {notice: 'OpenAI에 연결하지 못했어요.'}; }
        if (!active(token)) return;
        if (result.accountChanged) { reply.textContent = '계정 연결이 바뀌었어요. 로그인 상태를 확인한 뒤 다시 찾아 주세요.'; return; }
        if (result.plan && (result.plan.groups.length || result.plan.range)) {
          plan = includeExpansion(plan, result.plan);
          source = 'OpenAI가 해석한 검색어로 기기에서 찾은 기록';
        } else if (result.notice) source = result.notice + ' 기기에서 검색했어요.';
      }
      if (!active(token)) return;
      const hits = search.rank(dates, plan);
      reply.textContent = dateLabel(plan.range) + (hits.length ? '찾은 기록 ' + hits.length + '건' :
        plan.groups.length ? '일치하는 기록을 찾지 못했어요.' : '이 기간에 저장한 기록이 없어요.');
      if (hits.length) renderMatches(cards, hits);
      turn.append(element('p', 'search-source', source));
    } catch (error) {
      if (active(token)) reply.textContent = error instanceof RangeError ? '입력한 날짜 또는 기간을 확인해 주세요.' :
        '기록을 읽을 수 없어요. 설정에서 저장 상태를 확인해 주세요.';
    } finally {
      if (active(token)) {
        submit.disabled = false;
        turn.scrollIntoView({block: 'start'});
      }
    }
  });
})();
