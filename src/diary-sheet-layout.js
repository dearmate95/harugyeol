(() => {
  'use strict';

  function column(header, width, format = 'text', role = 'optional') {
    return Object.freeze({header, width, format, role});
  }

  function definition(name, columns) {
    return Object.freeze({name, columns: Object.freeze(columns)});
  }

  const metrics = [
    ['기록한 날', 13], ['돌봄을 기록한 날', 19], ['배움을 기록한 날', 19],
    ['몸을 기록한 날', 18], ['장면을 기록한 날', 19], ['평균 수면 시간', 17],
    ['수면 입력일', 14], ['평균 걸음 수', 16], ['걸음 입력일', 14]
  ].map(([name, width]) => column(name, width, 'number', 'reference'));

  const definitions = Object.freeze({
    daily: definition('일간 기록', [
      column('날짜', 14, 'date', 'required'), column('오늘의 한 장면', 42),
      column('이 장면을 남기고 싶은 이유', 36), column('나를 돌본 시간', 30),
      column('배우고 생각한 시간', 30), column('오늘 몸의 상태', 28),
      column('수면 시간', 13, 'number'), column('걸음 수', 13, 'integer'),
      column('오늘의 업무', 34), column('오늘의 발견', 36), column('내일의 질문', 36),
      column('내일 해 볼 작은 실험', 36)
    ]),
    events: definition('시간 기록', [
      column('날짜', 14, 'date', 'required'), column('순서', 9, 'integer'),
      column('시간', 11, 'time'), column('활동', 54)
    ]),
    weekly: definition('주간 회고', [
      column('시작일', 14, 'date', 'required'), column('종료일', 14, 'date'),
      column('다음 주에 해 볼 한 가지', 48), ...metrics
    ]),
    monthly: definition('월간 회고', [
      column('월', 13, 'month', 'required'), column('다음 달에 해 볼 한 가지', 48), ...metrics
    ]),
    photos: definition('사진기록', [
      column('폴더', 24, 'text', 'reference'), column('구분', 15, 'text', 'reference'),
      column('제목 또는 파일명', 40, 'text', 'reference'), column('설명', 64, 'text', 'reference'),
      column('파일 형식', 18, 'text', 'reference'), column('파일 크기(바이트)', 21, 'integer', 'reference')
    ])
  });

  function sheet(key, rows) {
    return {...definitions[key], rows};
  }

  function templateSheets() {
    const guide = {
      name: '작성 안내',
      columns: [column('시트', 16), column('항목', 32), column('구분', 14),
        column('입력 예', 38), column('작성 방법', 80)],
      rows: [
        ['시작하기', '입력 위치', '', '', '작성할 시트를 열고 2행부터 입력하세요. 아래 예시는 이 안내 시트에만 있습니다.'],
        ['공통', '필수 항목과 빈칸', '', '', '작성할 행마다 날짜·시작일·월 중 해당 항목을 채우세요. 선택 항목은 필요한 만큼만 입력하세요.'],
        ['공통', '기존 기록 바꾸기', '', '', '기존 기록을 바꾸는 옵션을 선택하면 채운 항목만 반영되고 빈칸의 기존 값은 유지됩니다. 같은 날짜의 시간 기록을 넣으면 그날의 활동 목록 전체가 교체됩니다.'],
        ['일간 기록', '날짜', '필수', '2026-12-07', '하루에 한 행을 사용하세요. 연·월·일을 모두 입력하세요.'],
        ['일간 기록', '오늘의 한 장면', '선택', '점심을 먹고 동네 한 바퀴를 걸었다.', '날짜 옆에 남기고 싶은 장면을 한 줄로 적으세요. 나머지 글 항목도 자유롭게 채울 수 있어요.'],
        ['일간 기록', '수면 시간', '선택', '7.5', '시간 단위로 0부터 24까지 입력하세요. 7시간 30분은 7.5입니다.'],
        ['일간 기록', '걸음 수', '선택', '3200', '0 이상의 정수를 입력하세요. 수면과 걸음 수 모두 빈칸은 미입력, 0은 실제 측정값입니다.'],
        ['시간 기록', '날짜', '필수', '2026-12-07', '활동 한 건에 한 행을 쓰세요. 같은 날짜에 여러 행을 입력할 수 있어요.'],
        ['시간 기록', '순서', '선택', '1', '활동은 이른 시각부터 정렬되고, 시간이 없는 활동은 맨 아래에 표시됩니다. 같은 시각끼리는 순서 번호를 따르고, 번호가 없으면 그 뒤에 행 순서대로 표시됩니다. 번호는 같은 날에 겹치지 않는 1 이상의 정수를 쓰세요.'],
        ['시간 기록', '시간 · 활동', '선택', '09:10  /  도서관까지 걷기', '시간과 활동 중 하나 이상을 입력하세요. 시간은 24시간제로 시·분까지 씁니다. 일간 기록이 없는 날짜도 작성할 수 있어요.'],
        ['주간 회고', '시작일', '필수', '2026-12-07', '회고하는 주의 월요일 날짜를 입력하세요.'],
        ['주간 회고', '종료일', '선택', '2026-12-13', '입력하는 경우 같은 주 일요일 날짜를 쓰세요.'],
        ['주간 회고', '다음 주에 해 볼 한 가지', '선택', '점심시간에 두 번 산책하기', '한 주에 한 행을 사용하세요.'],
        ['월간 회고', '월', '필수', '2026-12', '연도와 월을 입력하세요. 엑셀 날짜로 2026-12-01을 입력해도 2026-12로 표시됩니다.'],
        ['월간 회고', '다음 달에 해 볼 한 가지', '선택', '잠자기 전 책 한 쪽 읽기', '한 달에 한 행을 사용하세요.'],
        ['주간·월간 회고', '기록한 날 · 평균 수면 시간 등', '참고', '', '회색 머리글의 통계는 하루결이 일간 기록에서 계산합니다. 입력할 때는 비워 두세요.'],
        ['사진기록', '전체 열', '참고', '', '내보낸 사진 목록을 확인하는 시트입니다. 사진 원본과 폴더는 하루결의 사진기록 화면에서 관리하세요.']
      ]
    };
    const blanks = Object.keys(definitions).map(key => ({...sheet(key, []), inputTemplate: true}));
    return [guide, ...blanks];
  }

  function downloadTemplate() {
    return globalThis.DiaryWorkbook.download(templateSheets(), '하루결-기록-입력양식.xlsx');
  }

  globalThis.DiarySheets = Object.freeze({definitions, sheet, templateSheets, downloadTemplate});
})();
