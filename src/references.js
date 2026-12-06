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

  const writes = new Set();

  function button(label, className, type = 'button') {
    const element = el('button', className, label);
    element.type = type;
    return element;
  }

  async function readPhotoRecordsForExport() {
    let db;
    try {
      await Promise.all([...writes]);
      db = await window.PhotoLibrary.open();
      const {photos} = await window.PhotoLibrary.list(db, lectureCards);
      return {photos, complete: true};
    } catch {
      return {photos: window.PhotoLibrary.fallback(lectureCards).photos, complete: false};
    } finally { db?.close(); }
  }

  function clearGrid(session) {
    session.gridVersion++;
    session.observer?.disconnect();
    session.grid.replaceChildren();
    for (const url of session.urls) {
      if (session.zoom.open && session.full.getAttribute('src') === url) {
        session.previewUrl = url;
      } else URL.revokeObjectURL(url);
    }
    session.urls.clear();
  }

  function clearReferences() {
    if (!current) return;
    const session = current;
    current = null;
    session.listeners.abort();
    for (const dialog of [session.zoom, session.move]) if (dialog.open) dialog.close();
    session.full.removeAttribute('src');
    clearGrid(session);
    if (session.previewUrl) URL.revokeObjectURL(session.previewUrl);
    // Finish a file selection even if its folder is no longer on screen.
    if (session.pending) session.pending.then(() => session.db?.close());
    else session.db?.close();
  }

  async function renderReferences(container) {
    clearReferences();
    const library = window.PhotoLibrary;
    const section = el('section', 'ref-library');
    const foldersSection = el('section', 'ref-folders');
    const folderHead = el('div', 'ref-folder-head');
    const folderHeading = el('h2', '', '폴더');
    folderHeading.id = 'ref-folders-title';
    foldersSection.setAttribute('aria-labelledby', folderHeading.id);
    const newFolder = button('새 폴더', 'ref-new-folder');
    newFolder.setAttribute('aria-expanded', 'false');
    newFolder.setAttribute('aria-controls', 'ref-folder-form');
    const folderForm = el('form', 'ref-folder-form');
    folderForm.hidden = true;
    folderForm.id = 'ref-folder-form';
    const nameLabel = el('label', '', '폴더 이름');
    nameLabel.htmlFor = 'ref-folder-name';
    const nameInput = el('input');
    nameInput.id = nameLabel.htmlFor;
    nameInput.type = 'text';
    nameInput.maxLength = 80;
    nameInput.required = true;
    nameInput.autocomplete = 'off';
    nameInput.placeholder = '예) 반려식물';
    const create = button('만들기', '', 'submit');
    const cancelCreate = button('취소');
    folderForm.append(nameLabel, nameInput, create, cancelCreate);
    const folderList = el('div', 'ref-folder-list');
    folderList.setAttribute('role', 'group');
    folderList.setAttribute('aria-labelledby', folderHeading.id);
    folderHead.append(folderHeading, newFolder);
    foldersSection.append(folderHead, folderForm, folderList);

    const contents = el('section', 'ref-contents');
    const toolbar = el('div', 'ref-toolbar');
    const heading = el('div');
    const total = el('h2', 'ref-total');
    total.id = 'ref-folder-title';
    total.tabIndex = -1;
    contents.setAttribute('aria-labelledby', total.id);
    const count = el('p', 'ref-folder-summary');
    heading.append(total, count);
    const add = button('사진 추가', 'ref-add');
    const fileInput = el('input');
    fileInput.type = 'file';
    fileInput.multiple = true;
    fileInput.accept = 'image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp';
    fileInput.hidden = true;
    toolbar.append(heading, add, fileInput);
    const empty = el('p', 'ref-empty');
    const grid = el('div', 'ref-grid');
    contents.append(toolbar, empty, grid);
    const status = el('p', 'ref-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    const zoom = el('dialog', 'ref-dialog');
    const zoomHead = el('div', 'ref-dialog-head');
    const zoomTitle = el('h2', 'ref-dialog-title');
    zoomTitle.id = 'reference-photo-title';
    zoom.setAttribute('aria-labelledby', zoomTitle.id);
    const zoomClose = button('닫기', 'ref-close');
    const full = el('img', 'ref-full');
    zoomHead.append(zoomTitle, zoomClose);
    zoom.append(zoomHead, full);

    const move = el('dialog', 'ref-move-dialog');
    const moveForm = el('form');
    const moveHeading = el('h2', '', '사진 폴더 이동');
    moveHeading.id = 'ref-move-title';
    move.setAttribute('aria-labelledby', moveHeading.id);
    const moveName = el('p', 'ref-move-name');
    const moveLabel = el('label', '', '이동할 폴더');
    const target = el('select');
    target.id = 'ref-move-target';
    moveLabel.htmlFor = target.id;
    const moveStatus = el('p', 'ref-move-status');
    moveStatus.setAttribute('role', 'status');
    const cancelMove = button('취소');
    const submitMove = button('이동', '', 'submit');
    const moveActions = el('div', 'ref-move-actions');
    moveActions.append(cancelMove, submitMove);
    moveForm.append(moveHeading, moveName, moveLabel, target, moveStatus, moveActions);
    move.append(moveForm);

    const session = {
      db: null, ready: false, busy: false, pending: null, gridVersion: 0,
      grid, full, zoom, move, urls: new Set(), listeners: new AbortController()
    };
    current = session;
    let snapshot = library.fallback(lectureCards);
    let folderId = 'lectures';
    let pickingFor = null;
    let movingPhoto = null;
    const events = {signal: session.listeners.signal};
    section.append(foldersSection, status, contents, zoom, move);
    container.replaceChildren(section);

    function updateControls() {
      const locked = !session.ready || session.busy;
      newFolder.disabled = locked;
      add.disabled = locked;
      create.disabled = locked;
      nameInput.disabled = locked;
      cancelCreate.disabled = session.busy;
      target.disabled = locked;
      submitMove.disabled = locked;
      cancelMove.disabled = session.busy;
      for (const btn of grid.querySelectorAll('.ref-move')) btn.disabled = locked;
    }

    function drawFolderList() {
      const focusedId = folderList.contains(document.activeElement) ? document.activeElement.dataset.folderId : null;
      const buttons = snapshot.folders.map(folder => {
        const choose = button('', 'ref-folder-button');
        choose.dataset.folderId = folder.id;
        choose.setAttribute('aria-label', folder.name);
        choose.setAttribute('aria-pressed', String(folder.id === folderId));
        const icon = el('span');
        icon.dataset.icon = 'folder';
        const folderCount = el('span', 'ref-folder-count', String(folder.count) + '장');
        if (!session.ready) folderCount.hidden = true;
        choose.append(icon, el('span', 'ref-folder-name', folder.name), folderCount);
        return choose;
      });
      folderList.replaceChildren(...buttons);
      window.decorateIcons?.(folderList);
      if (focusedId) buttons.find(btn => btn.dataset.folderId === focusedId)?.focus({preventScroll: true});
    }

    function drawFolder() {
      clearGrid(session);
      const version = session.gridVersion;
      const stillVisible = () => current === session && version === session.gridVersion;
      const folder = snapshot.folders.find(item => item.id === folderId);
      const photos = snapshot.photos.filter(photo => photo.folderId === folderId);
      total.textContent = folder.name;
      count.textContent = session.ready ? '사진 ' + photos.length + '장' :
        (photos.length ? '기본 사진 ' + photos.length + '장' : '');
      add.setAttribute('aria-describedby', total.id);
      empty.hidden = photos.length > 0;
      empty.textContent = session.ready ? '이 폴더에 첫 사진을 추가해 보세요.' : '저장한 사진을 확인하려면 브라우저 저장소에 접근할 수 있어야 해요.';

      // Only load the bytes for photos that are approaching the viewport.
      const loaders = new WeakMap();
      if ('IntersectionObserver' in window) {
        session.observer = new IntersectionObserver(entries => {
          for (const entry of entries) if (entry.isIntersecting && stillVisible()) {
            session.observer.unobserve(entry.target);
            loaders.get(entry.target)?.();
          }
        }, {rootMargin: '320px'});
      }
      for (const photo of photos) {
        const card = el('article', 'ref-card');
        const picture = button('', 'ref-picture');
        picture.setAttribute('aria-label', photo.name + ' 사진 크게 보기');
        const thumb = el('img', 'ref-thumb');
        thumb.alt = '';
        thumb.loading = 'lazy';
        picture.append(thumb);
        const caption = el('div', 'ref-caption');
        const name = el('h3', 'ref-name', photo.name);
        caption.append(name);
        if (photo.description) caption.append(el('p', 'ref-description', photo.description));
        const moveButton = button('폴더 이동', 'ref-move');
        moveButton.setAttribute('aria-haspopup', 'dialog');
        moveButton.disabled = !session.ready || session.busy;
        caption.append(moveButton);
        card.append(picture, caption);
        grid.append(card);

        let url = photo.builtinIndex != null ? window.lectureImages[photo.builtinIndex] : null;
        let pending;
        function loadImage() {
          if (url) return Promise.resolve(url);
          if (!pending) {
            pending = library.getBlob(session.db, photo.id).then(blob => {
              if (!stillVisible()) return null;
              url = URL.createObjectURL(blob);
              session.urls.add(url);
              thumb.src = url;
              return url;
            }).catch(() => {
              if (stillVisible()) {
                thumb.alt = photo.name + ' · 사진을 불러오지 못했어요';
                picture.setAttribute('aria-label', photo.name + ' 사진 다시 열기');
              }
              pending = null;
              return null;
            });
          }
          return pending;
        }
        if (url) thumb.src = url;
        else if (session.observer) {
          loaders.set(card, loadImage);
          session.observer.observe(card);
        } else loadImage();

        picture.addEventListener('click', async () => {
          const src = await loadImage();
          if (!stillVisible()) return;
          if (!src) {
            status.textContent = '사진을 열지 못했어요. 사진기록을 다시 열어 주세요.';
            return;
          }
          if (zoom.open) return;
          zoomTitle.textContent = photo.name;
          full.alt = photo.name;
          full.src = src;
          zoom.showModal();
        });
        moveButton.addEventListener('click', () => {
          movingPhoto = photo;
          moveName.textContent = photo.name;
          moveStatus.textContent = '';
          const others = snapshot.folders.filter(item => item.id !== photo.folderId);
          target.replaceChildren(...others.map(item => new Option(item.name, item.id)));
          move.showModal();
          target.focus();
        });
      }
    }

    function draw() {
      drawFolderList();
      drawFolder();
      updateControls();
    }

    function setCreateForm(open) {
      folderForm.hidden = !open;
      newFolder.setAttribute('aria-expanded', String(open));
      nameInput.setCustomValidity('');
      if (open) nameInput.focus();
      else { nameInput.value = ''; newFolder.focus(); }
    }
    newFolder.addEventListener('click', () => setCreateForm(folderForm.hidden), events);
    cancelCreate.addEventListener('click', () => setCreateForm(false), events);
    nameInput.addEventListener('input', () => nameInput.setCustomValidity(''), events);
    folderList.addEventListener('click', event => {
      const chosen = event.target.closest('[data-folder-id]');
      if (!chosen || chosen.dataset.folderId === folderId) return;
      folderId = chosen.dataset.folderId;
      for (const item of folderList.children) item.setAttribute('aria-pressed', String(item === chosen));
      if (session.ready && !session.busy) status.textContent = '';
      drawFolder();
    }, events);
    zoomClose.addEventListener('click', () => zoom.close(), events);
    zoom.addEventListener('click', event => {
      if (event.target !== zoom) return;
      const rect = zoom.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) zoom.close();
    }, events);
    zoom.addEventListener('close', () => {
      if (zoom.open) return;
      full.removeAttribute('src');
      if (session.previewUrl) {
        URL.revokeObjectURL(session.previewUrl);
        session.previewUrl = null;
      }
    }, events);
    cancelMove.addEventListener('click', () => move.close(), events);
    move.addEventListener('cancel', event => {
      if (session.busy) event.preventDefault();
    }, events);

    function runChange(work) {
      if (!session.ready || session.busy) return;
      session.busy = true;
      updateControls();
      const task = (async () => {
        try {
          const result = await work();
          if (current !== session) return;
          try { snapshot = await library.list(session.db, lectureCards); }
          catch {
            if (current === session) {
              session.ready = false;
              if (move.open) move.close();
              status.textContent = '변경 사항을 저장했어요. 새 목록을 보려면 사진기록을 다시 열어 주세요.';
            }
            return;
          }
          if (current !== session) return;
          const focusHeading = result.focus && !zoom.open;
          if (result.selectFolder) folderId = result.selectFolder;
          if (result.created && !folderForm.hidden) setCreateForm(false);
          if (move.open) move.close();
          draw();
          status.textContent = result.message;
          if (focusHeading) total.focus({preventScroll: true});
        } catch (error) {
          if (current !== session) return;
          const message = error.name === 'QuotaExceededError'
            ? '브라우저 저장 공간이 부족해요. 크기가 작은 사진으로 다시 시도해 주세요.'
            : (error instanceof RangeError ? error.message : '저장하지 못했어요. 브라우저의 저장 공간과 설정을 확인해 주세요.');
          if (move.open) moveStatus.textContent = message;
          status.textContent = message;
        } finally {
          session.busy = false;
          if (current === session) updateControls();
        }
      })();
      writes.add(task);
      session.pending = task;
      task.then(() => { writes.delete(task); session.pending = null; });
    }

    folderForm.addEventListener('submit', event => {
      event.preventDefault();
      const text = nameInput.value.trim();
      if (!text) {
        nameInput.setCustomValidity('폴더 이름을 입력해 주세요.');
        nameInput.reportValidity();
        return;
      }
      const original = folderId;
      runChange(async () => {
        const folder = await library.createFolder(session.db, text);
        return {created: true, selectFolder: original === folderId ? folder.id : null, focus: original === folderId,
          message: '‘' + folder.name + '’ 폴더를 만들었어요.'};
      });
    }, events);

    add.addEventListener('click', () => { pickingFor = folderId; fileInput.click(); }, events);
    fileInput.addEventListener('change', () => {
      const files = Array.from(fileInput.files);
      fileInput.value = '';
      const destination = pickingFor || folderId;
      pickingFor = null;
      if (!files.length) return;
      const name = snapshot.folders.find(folder => folder.id === destination).name;
      status.textContent = '사진을 확인하고 있어요…';
      runChange(async () => {
        const valid = [];
        for (const file of files) if (await isReadablePhoto(file)) valid.push({name: file.name, blob: file});
        if (!valid.length) throw new RangeError('사진을 열 수 없어요. JPG, PNG, WebP, GIF, AVIF 또는 BMP 파일을 골라 주세요.');
        await library.addPhotos(session.db, destination, valid);
        const skipped = files.length - valid.length;
        return {message: '‘' + name + '’에 사진 ' + valid.length + '장을 저장했어요.' +
          (skipped ? ' 열 수 없는 파일 ' + skipped + '개는 건너뛰었어요.' : '')};
      });
    }, events);
    moveForm.addEventListener('submit', event => {
      event.preventDefault();
      const photo = movingPhoto;
      const destination = snapshot.folders.find(folder => folder.id === target.value);
      if (!photo || !destination) return;
      runChange(async () => {
        await library.movePhoto(session.db, photo.id, destination.id);
        return {message: '‘' + destination.name + '’ 폴더로 사진을 옮겼어요.', focus: move.open};
      });
    }, events);

    draw();
    status.textContent = '사진 보관함을 열고 있어요.';
    try {
      await Promise.all([...writes]);
      if (current !== session) return;
      const db = await library.open();
      if (current !== session) { db.close(); return; }
      session.db = db;
      snapshot = await library.list(db, lectureCards);
      if (current !== session) return;
      session.ready = true;
      draw();
      status.textContent = '';
    } catch (error) {
      if (current === session) {
        session.db?.close();
        session.db = null;
        status.textContent = error.name === 'BlockedError'
          ? '다른 탭의 하루결이 사진 저장소를 사용 중이에요. 해당 탭을 닫고 사진기록을 다시 열어 주세요.'
          : '이 브라우저의 사진 저장소를 열 수 없어 기본 강의 사진만 보여드려요. 저장소 접근을 허용한 뒤 사진기록을 다시 열어 주세요.';
      }
    }
  }

  window.readPhotoRecordsForExport = readPhotoRecordsForExport;
  window.readLectureNotesForExport = readPhotoRecordsForExport;
  window.renderReferences = renderReferences;
  window.clearReferences = clearReferences;
})();
