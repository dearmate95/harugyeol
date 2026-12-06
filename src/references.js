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
      return {photos: [], complete: false};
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
    for (const dialog of [session.zoom, session.move, session.manage]) if (dialog.open) dialog.close();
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
    const folderActions = el('div', 'ref-folder-actions');
    const renameFolder = button('이름 변경', 'ref-rename');
    const deleteFolder = button('폴더 삭제', 'ref-delete');
    for (const control of [renameFolder, deleteFolder]) {
      control.setAttribute('aria-haspopup', 'dialog');
      control.setAttribute('aria-controls', 'ref-manage');
      control.setAttribute('aria-describedby', total.id);
    }
    const protectedNote = el('p', 'ref-folder-protected', '미분류는 폴더에서 옮긴 사진을 보관하는 기본 폴더예요.');
    folderActions.append(renameFolder, deleteFolder, protectedNote);
    const empty = el('p', 'ref-empty');
    const grid = el('div', 'ref-grid');
    contents.append(toolbar, folderActions, empty, grid);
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

    const manage = el('dialog', 'ref-manage-dialog');
    manage.id = 'ref-manage';
    const manageForm = el('form');
    const manageTitle = el('h2', 'ref-manage-title');
    manageTitle.id = 'ref-manage-title';
    const description = el('p', 'ref-manage-description');
    description.id = 'ref-manage-description';
    manage.setAttribute('aria-labelledby', manageTitle.id);
    manage.setAttribute('aria-describedby', description.id);
    const renameField = el('div', 'ref-rename-field');
    const renameLabel = el('label', '', '새 폴더 이름');
    renameLabel.htmlFor = 'ref-rename-name';
    const renameInput = el('input');
    renameInput.id = renameLabel.htmlFor;
    renameInput.type = 'text';
    renameInput.maxLength = 80;
    renameInput.required = true;
    renameInput.autocomplete = 'off';
    renameField.append(renameLabel, renameInput);
    const choices = el('fieldset', 'ref-delete-options');
    choices.append(el('legend', '', '폴더 안의 사진'));
    function deleteOption(value, text) {
      const label = el('label', 'ref-delete-option');
      const input = el('input');
      input.type = 'radio';
      input.name = 'ref-delete-mode';
      input.value = value;
      label.append(input, el('span', '', text));
      choices.append(label);
      return input;
    }
    const toUnfiled = deleteOption('unfiled', '미분류로 옮기기');
    const toFolder = deleteOption('folder', '다른 폴더로 옮기기');
    const destinationField = el('div', 'ref-delete-destination');
    const destinationLabel = el('label', '', '사진을 옮길 폴더');
    destinationLabel.htmlFor = 'ref-delete-target';
    const destinationSelect = el('select');
    destinationSelect.id = destinationLabel.htmlFor;
    destinationField.append(destinationLabel, destinationSelect);
    choices.append(destinationField);
    const removePhotos = deleteOption('delete', '사진도 함께 삭제하기');
    const warning = el('p', 'ref-delete-warning', '이 기기의 사진기록에서 삭제한 사진은 복구할 수 없어요.');
    warning.id = 'ref-delete-warning';
    removePhotos.setAttribute('aria-describedby', warning.id);
    const manageStatus = el('p', 'ref-manage-status');
    manageStatus.setAttribute('role', 'status');
    const manageActions = el('div', 'ref-dialog-actions');
    const cancelManage = button('취소');
    const submitManage = button('저장', '', 'submit');
    manageActions.append(cancelManage, submitManage);
    manageForm.append(manageTitle, description, renameField, choices, warning, manageStatus, manageActions);
    manage.append(manageForm);

    const session = {
      db: null, ready: false, busy: false, pending: null, gridVersion: 0,
      grid, full, zoom, move, manage, urls: new Set(), listeners: new AbortController()
    };
    current = session;
    let snapshot = {folders: [], photos: []};
    let folderId = 'lectures';
    let pickingFor = null;
    let movingPhoto = null;
    let editing = null;
    const events = {signal: session.listeners.signal};
    section.append(foldersSection, status, contents, zoom, move, manage);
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
      renameFolder.disabled = locked;
      deleteFolder.disabled = locked;
      renameInput.disabled = locked || manage.dataset.action !== 'rename';
      choices.disabled = locked;
      submitManage.disabled = locked;
      cancelManage.disabled = session.busy;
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
      protectedNote.hidden = folder.id !== 'unfiled';
      renameFolder.hidden = deleteFolder.hidden = !protectedNote.hidden;
      count.textContent = '사진 ' + photos.length + '장';
      add.setAttribute('aria-describedby', total.id);
      empty.hidden = photos.length > 0;
      empty.textContent = '이 폴더에 첫 사진을 추가해 보세요.';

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
        moveButton.hidden = snapshot.folders.length < 2;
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
      if (!snapshot.folders.some(folder => folder.id === folderId)) folderId = 'unfiled';
      drawFolderList();
      drawFolder();
      updateControls();
    }

    function hideOutdatedList() {
      session.ready = false;
      for (const dialog of [zoom, move, manage]) if (dialog.open) dialog.close();
      contents.hidden = true;
      folderList.replaceChildren();
      clearGrid(session);
    }

    // Keep a dialog's original selection until the transaction verifies it.
    function canRefresh() {
      return session.ready && !session.busy && !pickingFor && !zoom.open && !move.open && !manage.open;
    }
    window.addEventListener('focus', async () => {
      if (!canRefresh()) return;
      const before = snapshot;
      try {
        const latest = await library.list(session.db, lectureCards);
        if (current !== session || snapshot !== before || !canRefresh()) return;
        if (JSON.stringify(latest) !== JSON.stringify(before)) {
          snapshot = latest;
          draw();
          status.textContent = '사진기록을 최신 상태로 불러왔어요.';
        }
      } catch { /* Keep the open view when a background refresh is unavailable. */ }
    }, events);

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

    function showDeleteChoice() {
      const mode = removePhotos.checked ? 'delete' : (toFolder.checked ? 'folder' : 'unfiled');
      manage.dataset.deleteMode = mode;
      destinationField.hidden = mode !== 'folder';
      warning.hidden = mode !== 'delete';
      submitManage.textContent = mode === 'delete' ? '폴더와 사진 삭제' : '폴더 삭제';
    }

    function openManager(action) {
      if (session.busy || !session.ready || folderId === 'unfiled') return;
      const folder = snapshot.folders.find(item => item.id === folderId);
      if (!folder) return;
      editing = {id: folder.id, name: folder.name};
      manage.dataset.action = action;
      manageStatus.textContent = '';
      renameField.hidden = action !== 'rename';
      renameInput.setCustomValidity('');
      delete manage.dataset.deleteMode;
      const isRename = action === 'rename';
      choices.hidden = true;
      warning.hidden = true;
      if (isRename) {
        manageTitle.textContent = '폴더 이름 변경';
        description.textContent = '현재 이름은 ‘' + folder.name + '’이에요.';
        renameInput.value = folder.name;
        submitManage.textContent = '저장';
      } else {
        manageTitle.textContent = '폴더 삭제';
        editing.photoIds = snapshot.photos.filter(photo => photo.folderId === folder.id).map(photo => photo.id);
        const size = editing.photoIds.length;
        choices.hidden = size === 0;
        description.textContent = size ? '‘' + folder.name + '’ 폴더의 사진 ' + size + '장을 어떻게 할까요?' :
          '‘' + folder.name + '’ 폴더에는 사진이 0장이에요. 빈 폴더를 삭제할까요?';
        const others = snapshot.folders.filter(item => item.id !== folder.id && item.id !== 'unfiled');
        toFolder.parentElement.hidden = others.length === 0;
        toFolder.disabled = others.length === 0;
        destinationSelect.replaceChildren(...others.map(item => new Option(item.name, item.id)));
        toUnfiled.checked = true;
        showDeleteChoice();
      }
      updateControls();
      manage.showModal();
      if (isRename) { renameInput.focus(); renameInput.select(); }
      else cancelManage.focus();
    }
    renameFolder.addEventListener('click', () => openManager('rename'), events);
    deleteFolder.addEventListener('click', () => openManager('delete'), events);
    choices.addEventListener('change', showDeleteChoice, events);
    renameInput.addEventListener('input', () => renameInput.setCustomValidity(''), events);
    cancelManage.addEventListener('click', () => manage.close(), events);
    manage.addEventListener('cancel', event => {
      if (session.busy) event.preventDefault();
    }, events);

    manageForm.addEventListener('submit', event => {
      event.preventDefault();
      if (!manage.open || !editing || session.busy) return;
      const {id, name, photoIds} = editing;
      if (manage.dataset.action === 'rename') {
        const newName = renameInput.value.trim();
        if (!newName) {
          renameInput.setCustomValidity('폴더 이름을 입력해 주세요.');
          renameInput.reportValidity();
          return;
        }
        runChange(async () => {
          const folder = await library.renameFolder(session.db, id, newName, name);
          return {focus: true, message: '폴더 이름을 ‘' + folder.name + '’로 저장했어요.'};
        });
        return;
      }
      const mode = manage.dataset.deleteMode === 'delete' ? 'delete' : 'move';
      const targetId = manage.dataset.deleteMode === 'folder' ? destinationSelect.value : 'unfiled';
      const targetFolder = snapshot.folders.find(item => item.id === targetId);
      if (!targetFolder || targetId === id) return;
      const options = {mode, expectedName: name, expectedPhotoIds: photoIds};
      if (mode === 'move') {
        options.targetFolderId = targetId;
        options.expectedTargetName = targetFolder.name;
      }
      runChange(async () => {
        const {count} = await library.deleteFolder(session.db, id, options);
        let message = '‘' + name + '’ 폴더를 삭제했어요.';
        if (count && mode === 'move') message += ' 사진 ' + count + '장은 ‘' + targetFolder.name + '’로 옮겼어요.';
        if (count && mode === 'delete') message = '‘' + name + '’ 폴더와 사진 ' + count + '장을 삭제했어요.';
        return {focus: true, selectFolder: targetId, message};
      });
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
              hideOutdatedList();
              status.textContent = '변경 사항을 저장했어요. 새 목록을 보려면 사진기록을 다시 열어 주세요.';
            }
            return;
          }
          if (current !== session) return;
          const focusHeading = result.focus && !zoom.open;
          if (result.selectFolder) folderId = result.selectFolder;
          if (result.created && !folderForm.hidden) setCreateForm(false);
          for (const dialog of [move, manage]) if (dialog.open) dialog.close();
          draw();
          status.textContent = result.message;
          if (focusHeading) total.focus({preventScroll: true});
        } catch (error) {
          if (current !== session) return;
          if (error.name === 'StaleFolderError') {
            if (manage.open) manage.close();
            try {
              snapshot = await library.list(session.db, lectureCards);
              if (current !== session) return;
              draw();
              total.focus({preventScroll: true});
              status.textContent = '다른 탭에서 폴더나 사진이 바뀌었어요. 최신 목록을 확인한 뒤 다시 시도해 주세요.';
            } catch {
              if (current !== session) return;
              hideOutdatedList();
              status.textContent = '최신 목록을 불러오려면 사진기록을 다시 열어 주세요.';
            }
            return;
          }
          const message = error.name === 'QuotaExceededError'
            ? '브라우저 저장 공간이 부족해요. 크기가 작은 사진으로 다시 시도해 주세요.'
            : (error instanceof RangeError ? error.message : '저장하지 못했어요. 브라우저의 저장 공간과 설정을 확인해 주세요.');
          if (move.open) moveStatus.textContent = message;
          if (manage.open) manageStatus.textContent = message;
          status.textContent = message;
        } finally {
          session.busy = false;
          if (current === session) {
            updateControls();
            if (manage.open && manage.dataset.action === 'rename') renameInput.focus();
          }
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
    fileInput.addEventListener('cancel', () => { pickingFor = null; }, events);
    fileInput.addEventListener('change', () => {
      const files = Array.from(fileInput.files);
      fileInput.value = '';
      const destination = pickingFor || folderId;
      pickingFor = null;
      if (!files.length) return;
      const folder = snapshot.folders.find(item => item.id === destination);
      if (!folder) {
        status.textContent = '사진을 담을 폴더를 다시 선택해 주세요.';
        return;
      }
      const name = folder.name;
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

    updateControls();
    contents.hidden = true;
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
      contents.hidden = false;
      draw();
      status.textContent = '';
    } catch (error) {
      if (current === session) {
        session.db?.close();
        session.db = null;
        status.textContent = error.name === 'BlockedError'
          ? '다른 탭의 하루결이 사진 저장소를 사용 중이에요. 해당 탭을 닫고 사진기록을 다시 열어 주세요.'
          : '사진 저장소를 열 수 없어 보관한 사진을 표시할 수 없어요. 브라우저의 저장소 접근을 허용한 뒤 사진기록을 다시 열어 주세요.';
      }
    }
  }

  window.readPhotoRecordsForExport = readPhotoRecordsForExport;
  window.readLectureNotesForExport = readPhotoRecordsForExport;
  window.renderReferences = renderReferences;
  window.clearReferences = clearReferences;
})();
