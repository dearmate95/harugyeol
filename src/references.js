(function () {
  'use strict';

  const lectureCards = [
    ['하루를 보는 세 가지 시선', '나를 돌본 일, 배우고 생각한 일, 몸의 상태를 3B에 나누어 적어요.'],
    ['왜 이 장면을 남길까', '오늘의 한 장면 옆에 그 순간을 기억하고 싶은 이유를 남겨요.'],
    ['여러 날을 함께 읽기', '월간 회고에서 수면과 걸음 수, 한 달의 장면을 함께 돌아봐요.'],
    ['기록에서 다음 시도로', 'LAB의 세 단계는 하루를 적고(Log), 기록을 살피고(Analyze), 다음에 할 행동을 정하는(Build) 흐름이에요.'],
    ['하루를 살피는 여섯 질문', '몸과 시간, 일, 기억할 장면, 새로 발견한 점, 남은 질문 가운데 오늘 눈에 들어오는 것부터 적어 보세요.'],
    ['근거를 남기는 회고', '개인정보를 가린 뒤 기록 속 근거를 찾아요. 그 근거에서 떠오른 해석은 다음 기록으로 확인할 가설로 남겨요.'],
    ['하루에서 건질 한 문장', '하루 기록을 AI와 돌아볼 때는 눈에 띄는 관찰과 한 문장 요약, 내일 이어갈 질문을 요청해요.'],
    ['오래된 패턴 다시 읽기', '여러 날에 걸쳐 되풀이된 점을 찾고, 그 단서가 된 문장 두세 개를 날짜와 함께 다시 읽어요.']
  ];
  let current = null;

  function el(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function openLibrary() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('harugyeol-reference-photos', 1);
      let blocked = false;
      request.onupgradeneeded = () => {
        request.result.createObjectStore('photos', { keyPath: 'id', autoIncrement: true });
      };
      request.onblocked = () => {
        blocked = true;
        reject(new Error('다른 창에서 자료 보관함을 사용하고 있어요.'));
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        db.onversionchange = () => db.close();
        resolve(db);
      };
    });
  }

  function listPhotos(db) {
    return new Promise((resolve, reject) => {
      const request = db.transaction('photos').objectStore('photos').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  window.readLectureNotesForExport = async () => {
    const photos = lectureCards.flatMap(([name, description], i) =>
      window.lectureImages?.[i] ? [{source: '기본 강의', name, description, type: 'image/jpeg'}] : []);
    let db;
    try {
      await current?.upload;
      db = await openLibrary();
      await new Promise((resolve, reject) => {
        const tx = db.transaction('photos');
        const request = tx.objectStore('photos').openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          const {name, blob} = cursor.value;
          photos.push({source: '추가한 사진', name, type: blob.type, size: blob.size});
          cursor.continue();
        };
        tx.oncomplete = resolve;
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
      return {photos, complete: true};
    } catch {
      return {photos, complete: false};
    } finally {
      db?.close();
    }
  };

  function savePhotos(db, photos) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('photos', 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('사진을 저장하지 못했어요.'));
      for (const photo of photos) tx.objectStore('photos').add(photo);
    });
  }

  async function isReadablePhoto(file) {
    if (!/^(image\/(jpeg|png|webp|gif|avif|bmp))$/i.test(file.type) &&
        (file.type || !/\.(jpe?g|png|webp|gif|avif|bmp)$/i.test(file.name))) return false;
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image.naturalWidth > 0;
    } catch {
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function clearReferences() {
    if (!current) return;
    const session = current;
    current = null;
    session.listeners.abort();
    if (session.dialog.open) session.dialog.close();
    session.db?.close();
    session.urls.forEach(url => URL.revokeObjectURL(url));
  }

  async function renderReferences(container) {
    clearReferences();
    const section = el('section', 'ref-library');
    const toolbar = el('div', 'ref-toolbar');
    const total = el('h2', 'ref-total');
    const add = el('button', 'ref-add', '사진 추가');
    add.type = 'button';
    add.disabled = true;
    const fileInput = el('input');
    fileInput.type = 'file';
    fileInput.multiple = true;
    fileInput.accept = 'image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp';
    fileInput.hidden = true;
    const status = el('p', 'ref-status');
    status.setAttribute('role', 'status');
    const grid = el('div', 'ref-grid');
    const dialog = el('dialog', 'ref-dialog');
    const dialogHead = el('div', 'ref-dialog-head');
    const dialogTitle = el('h2', 'ref-dialog-title');
    dialogTitle.id = 'reference-photo-title';
    dialog.setAttribute('aria-labelledby', dialogTitle.id);
    const close = el('button', 'ref-close', '닫기');
    close.type = 'button';
    const full = el('img', 'ref-full');
    const session = { listeners: new AbortController(), urls: [], db: null, dialog };
    current = session;
    const events = { signal: session.listeners.signal };
    dialogHead.append(dialogTitle, close);
    dialog.append(dialogHead, full);
    toolbar.append(total, add, fileInput);
    section.append(toolbar, status, grid, dialog);
    container.replaceChildren(section);
    close.addEventListener('click', () => dialog.close(), events);
    dialog.addEventListener('click', event => {
      if (event.target === dialog) {
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
      }
    }, events);
    dialog.addEventListener('close', () => full.removeAttribute('src'), events);
    add.addEventListener('click', () => fileInput.click(), events);

    function addCard(url, title, description) {
      const card = el('article', 'ref-card');
      const picture = el('button', 'ref-picture');
      picture.type = 'button';
      picture.setAttribute('aria-label', title + ' 사진 크게 보기');
      const thumb = el('img', 'ref-thumb');
      thumb.alt = '';
      thumb.loading = 'lazy';
      thumb.src = url;
      picture.append(thumb);
      picture.addEventListener('click', () => {
        dialogTitle.textContent = title;
        full.alt = title + ' 자료 사진';
        full.src = url;
        dialog.showModal();
      }, events);
      const caption = el('div', 'ref-caption');
      caption.append(el('h3', 'ref-name', title));
      if (description) caption.append(el('p', 'ref-description', description));
      card.append(picture, caption);
      grid.append(card);
      total.textContent = '보관한 사진 ' + grid.childElementCount + '장';
    }

    function addStoredPhoto(photo) {
      const url = URL.createObjectURL(photo.blob);
      session.urls.push(url);
      addCard(url, photo.name, '');
    }

    (window.lectureImages || []).forEach((src, i) => {
      if (src && lectureCards[i]) addCard(src, ...lectureCards[i]);
    });
    if (!grid.childElementCount) total.textContent = '보관한 사진 0장';

    try {
      const db = await openLibrary();
      if (session !== current) { db.close(); return; }
      session.db = db;
      const saved = await listPhotos(db);
      if (session !== current) return;
      saved.forEach(addStoredPhoto);
      add.disabled = false;
    } catch {
      if (session === current) status.textContent = '이 브라우저에서 사진 저장소를 열 수 없어요. 사진 추가는 저장소를 사용할 수 있는 브라우저에서 시도해 주세요.';
      return;
    }

    async function addSelectedPhotos() {
      const files = Array.from(fileInput.files);
      fileInput.value = '';
      if (!files.length) return;
      add.disabled = true;
      status.textContent = '사진을 확인하고 있어요…';
      try {
        const valid = [];
        for (const file of files) {
          if (session !== current) return;
          if (await isReadablePhoto(file)) valid.push({ name: file.name, blob: file });
        }
        if (session !== current) return;
        if (!valid.length) {
          status.textContent = '사진을 열 수 없어요. JPG, PNG, WebP, GIF, AVIF 또는 BMP 파일을 골라 주세요.';
          return;
        }
        await savePhotos(session.db, valid);
        if (session !== current) return;
        valid.forEach(addStoredPhoto);
        const skipped = files.length - valid.length;
        status.textContent = '사진 ' + valid.length + '장을 이 브라우저에 저장했어요.' +
          (skipped ? ' 열 수 없는 파일 ' + skipped + '개는 건너뛰었어요.' : '');
      } catch (error) {
        if (session === current) status.textContent = error.name === 'QuotaExceededError'
          ? '브라우저 저장 공간이 부족해요. 크기가 작은 사진으로 다시 시도해 주세요.'
          : '사진을 저장하지 못했어요. 브라우저의 저장 공간과 설정을 확인해 주세요.';
      } finally {
        if (session === current) add.disabled = false;
      }
    }
    fileInput.addEventListener('change', () => { session.upload = addSelectedPhotos(); }, events);
  }

  window.renderReferences = renderReferences;
  window.clearReferences = clearReferences;
})();
