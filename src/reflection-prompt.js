(() => {
  'use strict';

  const fieldLabels = [
    ['scene', '오늘의 한 장면'], ['why', '이 장면을 남기는 이유'],
    ['breath', 'Breath · 돌봄'], ['brain', 'Brain · 배움'], ['body', 'Body · 몸 상태'],
    ['work', '업무'], ['discovery', '발견'], ['question', '내일의 질문'], ['experiment', '내일의 작은 실험']
  ];
  const dayRequest = [
    '아래 날짜의 일기를 읽고 시간 사용, 몸 상태, 감정, 관계, 일에서 직접 확인할 수 있는 특징을 관찰해 주세요.',
    '내가 쓴 문장을 날짜와 함께 인용해 주세요. 해석은 가설로 표시하고, 언급하지 않은 내용은 판단을 보류해 주세요.',
    '하루를 한 문장으로 요약하고, 내일 눈여겨볼 질문을 하나 제안해 주세요.'
  ];
  const periodRequest = [
    '아래 날짜별 일기를 함께 읽어 주세요. 반복되는 고민·감정·다짐, 비슷한 상황에서 되풀이한 선택, 이어지거나 중단된 목표가 있는지 살펴봐 주세요.',
    '패턴마다 가능하면 서로 다른 날짜의 원문 2~3개를 날짜와 함께 인용해 주세요. 한 번만 나온 일은 단일 관찰로 남겨 주세요.',
    '관찰과 해석을 구분하고, 잘 맞지 않는 사례나 근거가 부족한 해석도 밝혀 주세요. 빈 날짜나 항목은 미기록으로 다뤄 주세요.'
  ];
  const closingRequest = {
    week: '한 주를 한 문장으로 요약하고, 내가 검토할 질문 하나와 다음 주에 직접 시도해 볼 작은 실험 하나를 제안해 주세요.',
    month: '내가 검토할 질문 하나와 다음 달에 직접 시도해 볼 작은 실험 하나로 마무리해 주세요.',
    all: '전체 기록을 돌아보며 내가 검토할 질문 하나와 앞으로 직접 시도해 볼 작은 실험 하나를 제안해 주세요.'
  };
  const pairingKey = 'harugyeol.ai.session';
  const launchHelp = '다이어리 폴더의 ‘하루결 AI 시작.cmd’를 실행하고 새로 열린 다이어리에서 다시 시도해 주세요.';

  function validPair(port, token) {
    return typeof port === 'string' && /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535 &&
      typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
  }

  function readPairing() {
    if (location.protocol !== 'file:') return null;
    const fragments = location.hash.slice(1).split('&');
    const pairingFragments = fragments.filter(part => /^(ai-port|ai-session)=/.test(part));
    if (pairingFragments.length) {
      const params = new URLSearchParams(pairingFragments.join('&'));
      const port = params.get('ai-port');
      const token = params.get('ai-session');
      const remaining = fragments.filter(part => !/^(ai-port|ai-session)=/.test(part)).join('&');
      const cleaned = new URL(location.href);
      cleaned.hash = remaining;
      try { history.replaceState(history.state, '', cleaned.href); } catch { /* Some file viewers restrict history. */ }
      const valid = params.getAll('ai-port').length === 1 && params.getAll('ai-session').length === 1 && validPair(port, token);
      const pair = valid ? {port, token} : null;
      try {
        if (pair) sessionStorage.setItem(pairingKey, JSON.stringify(pair));
        else sessionStorage.removeItem(pairingKey);
      } catch { /* The launch pairing can still be used until this page closes. */ }
      return pair;
    }
    try {
      const saved = JSON.parse(sessionStorage.getItem(pairingKey));
      return saved && validPair(saved.port, saved.token) ? saved : null;
    } catch {
      return null;
    }
  }

  const pairing = readPairing();

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function formatDay(date) {
    const entry = window.DiaryData.get(date);
    const lines = ['[' + date + ']'];
    for (const [field, label] of fieldLabels) {
      if (entry[field]?.trim()) lines.push(label + ' — ' + entry[field]);
    }
    if (entry.sleep !== '') lines.push('수면 — ' + entry.sleep + '시간');
    if (entry.steps !== '') lines.push('걸음 수 — ' + entry.steps + '보');
    for (const event of entry.events) {
      lines.push('시간 기록 — ' + [event.time, event.text].filter(Boolean).join(' '));
    }
    return lines.join('\n');
  }

  function createReflectionPrompt({date, week, month}) {
    const daily = Boolean(date);
    const weekDays = week ? window.DiaryData.week(week) : null;
    const weekRange = weekDays ? weekDays[0] + ' ~ ' + weekDays[6] : '';
    const panel = node('details', 'ai-panel');
    const heading = node('summary', 'ai-heading', daily ? 'AI로 하루 돌아보기' : 'AI로 회고하기');
    const intro = node('p', 'ai-intro', '날짜와 원문을 불러와 회고에 사용할 내용을 확인하세요.');
    const controls = node('div', 'ai-controls');
    const select = node('select');
    if (!daily) {
      select.setAttribute('aria-label', 'AI 회고에 사용할 기록 범위');
      if (weekDays) select.add(new Option(weekRange + ' 기록', 'week'));
      else select.add(new Option(month.replace('-', '년 ') + '월 기록', 'month'));
      select.add(new Option('지금까지의 전체 기록', 'all'));
      controls.append(select);
    }
    const prepare = node('button', 'ai-prepare', '날짜와 원문 불러오기');
    prepare.type = 'button';
    controls.append(prepare);
    const status = node('p', 'ai-status');
    status.setAttribute('role', 'status');
    const preview = node('div', 'ai-preview');
    preview.hidden = true;
    const label = node('label', '', '회고에 사용할 글');
    const field = node('textarea');
    field.rows = 9;
    field.id = daily ? 'ai-day-text' : (weekDays ? 'ai-week-text' : 'ai-period-text');
    label.htmlFor = field.id;
    const note = node('p', 'ai-intro', '이름이나 장소를 가명으로 바꾸거나, 보내고 싶지 않은 문장을 지울 수 있어요.');
    const copy = node('button', 'ai-copy', '검토한 글 복사');
    copy.type = 'button';
    const model = node('p', 'ai-model', 'GPT-6.2 Sol · High');
    const disclosure = node('p', 'ai-intro', '‘OpenAI로 회고 생성’을 누르면 위 입력란의 글만 OpenAI로 전송되며 API 사용료가 발생할 수 있어요.');
    disclosure.id = field.id + '-disclosure';
    const generate = node('button', 'ai-generate', 'OpenAI로 회고 생성');
    generate.type = 'button';
    generate.setAttribute('aria-describedby', disclosure.id);
    const stop = node('button', 'ai-cancel', '응답 대기 중단');
    stop.type = 'button';
    stop.hidden = true;
    const actions = node('div', 'ai-actions');
    actions.append(generate, copy, stop);
    const result = node('section', 'ai-result');
    const resultHeading = node('h3', '', 'AI 회고');
    resultHeading.id = field.id + '-result';
    result.setAttribute('aria-labelledby', resultHeading.id);
    const answer = node('div', 'ai-answer');
    result.append(resultHeading, answer);
    result.hidden = true;
    preview.append(label, field, note, model, disclosure, actions);
    panel.append(heading, intro, controls, preview, status, result);

    let pending = null;
    function finishRequest() {
      if (pending) pending.observer.disconnect();
      pending = null;
      generate.disabled = false;
      stop.hidden = true;
      result.removeAttribute('aria-busy');
    }
    function cancelRequest() {
      if (!pending) return false;
      pending.controller.abort();
      finishRequest();
      return true;
    }
    function clearResult() {
      const cancelled = cancelRequest();
      answer.textContent = '';
      result.hidden = true;
      generate.disabled = false;
      return cancelled;
    }
    stop.addEventListener('click', () => {
      if (cancelRequest()) status.textContent = '응답 대기를 중단했어요. 이미 전송한 요청에는 사용료가 발생할 수 있어요.';
    });
    generate.addEventListener('click', async () => {
      if (pending || generate.disabled) return;
      const reviewed = field.value;
      if (!reviewed.trim()) {
        status.textContent = '회고에 사용할 글을 입력해 주세요.';
        field.focus();
        return;
      }
      if (!pairing) {
        status.textContent = 'AI 실행기에 연결하려면 ' + launchHelp;
        return;
      }
      const controller = new AbortController();
      const observer = new MutationObserver(() => {
        if (!panel.isConnected || panel.closest('[hidden]') || !panel.open) {
          if (cancelRequest()) status.textContent = '응답 대기를 중단했어요.';
        }
      });
      pending = {controller, observer};
      observer.observe(document.body, {subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'open']});
      generate.disabled = true;
      stop.hidden = false;
      result.setAttribute('aria-busy', 'true');
      status.textContent = 'AI 회고를 생성하고 있어요.';
      try {
        const response = await fetch('http://127.0.0.1:' + pairing.port + '/api/reflection', {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + pairing.token},
          body: JSON.stringify({text: reviewed}),
          signal: controller.signal,
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          cache: 'no-store'
        });
        const payload = await response.json().catch(() => ({}));
        if (controller.signal.aborted || !panel.isConnected || panel.closest('[hidden]') || !panel.open || field.value !== reviewed) return;
        if (!response.ok || typeof payload?.text !== 'string' || !payload.text.trim()) {
          const detail = typeof payload?.error === 'string' ? payload.error
            .replaceAll(pairing.token, '•••').replace(/\bsk-[\w-]+/gi, '•••').slice(0, 600) : '';
          if (response.status === 401 || response.status === 403) {
            status.textContent = [detail || 'AI 실행기 연결을 다시 확인해 주세요.', launchHelp].join(' ');
          } else {
            status.textContent = detail || '회고를 생성하지 못했어요. 잠시 후 다시 시도해 주세요.';
          }
          return;
        }
        answer.textContent = payload.text;
        result.hidden = false;
        status.textContent = 'AI 회고가 완성됐어요.';
      } catch {
        if (!controller.signal.aborted) status.textContent = 'AI 실행기에 연결할 수 없어요. ' + launchHelp;
      } finally {
        if (pending?.controller === controller) {
          finishRequest();
          generate.disabled = !result.hidden;
        }
      }
    });

    select.addEventListener('change', () => {
      clearResult();
      preview.hidden = true;
      field.value = '';
      status.textContent = '';
    });
    prepare.addEventListener('click', () => {
      clearResult();
      const data = window.DiaryData;
      try {
        const scope = daily ? 'day' : select.value;
        let selected = data.dates();
        let range;
        switch (scope) {
          case 'day':
            selected = selected.filter(day => day === date);
            range = date;
            break;
          case 'week':
            selected = selected.filter(day => weekDays.includes(day));
            range = weekRange;
            break;
          case 'month':
            selected = selected.filter(day => day.slice(0, 7) === month);
            range = month;
            break;
          default:
            range = selected[0] + ' ~ ' + selected[selected.length - 1];
        }
        if (!selected.length) {
          preview.hidden = true;
          field.value = '';
          status.textContent = '선택한 기간에는 아직 기록이 없어요.';
          return;
        }
        const request = daily ? dayRequest : [...periodRequest, closingRequest[scope]];
        field.value = [request.join('\n'), '대상 기간  ' + range + '  ·  기록한 날 ' + selected.length + '일',
          selected.map(formatDay).join('\n\n')].join('\n\n');
        preview.hidden = false;
        status.textContent = selected.length + '일의 기록을 불러왔어요.';
      } catch {
        status.textContent = '기록을 열 수 없어요. 이 브라우저의 저장 설정을 확인해 주세요.';
      }
    });
    field.addEventListener('input', () => {
      status.textContent = clearResult() ? '글이 바뀌어 이전 응답 대기를 중단했어요.' : '';
    });
    copy.addEventListener('click', async () => {
      if (!field.value.trim()) {
        status.textContent = '복사할 글이 비어 있어요.';
        return;
      }
      try {
        await navigator.clipboard.writeText(field.value);
        status.textContent = '검토한 글을 복사했어요.';
      } catch {
        field.focus();
        field.select();
        let copied = false;
        try { copied = document.execCommand('copy'); } catch { /* Manual selection remains available. */ }
        status.textContent = copied ? '검토한 글을 복사했어요.' : '글을 선택했어요. 기기의 복사 기능을 사용해 주세요.';
      }
    });
    return panel;
  }
  window.createReflectionPrompt = createReflectionPrompt;
})();
