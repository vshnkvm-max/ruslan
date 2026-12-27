function enablePhotoZoom(stage, image, button) {
  const pointers = new Map();
  let scale = 1, x = 0, y = 0;

  function setView(nextScale, nextX, nextY) {
    scale = Math.max(1, Math.min(5, nextScale));
    const fit = Math.min(stage.clientWidth / image.naturalWidth, stage.clientHeight / image.naturalHeight);
    const limitX = Math.max(0, (image.naturalWidth * fit * scale - stage.clientWidth) / 2);
    const limitY = Math.max(0, (image.naturalHeight * fit * scale - stage.clientHeight) / 2);
    x = Math.max(-limitX, Math.min(limitX, nextX));
    y = Math.max(-limitY, Math.min(limitY, nextY));
    image.style.transform = 'translate(' + x + 'px, ' + y + 'px) scale(' + scale + ')';
    stage.classList.toggle('is-enlarged', scale > 1);
    button.setAttribute('aria-pressed', String(scale > 1));
    button.textContent = scale > 1 ? 'Уместить' : 'Увеличить';
  }

  function point(event) {
    const rect = stage.getBoundingClientRect();
    return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
  }

  function midpoint(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  button.addEventListener('click', () => setView(scale > 1 ? 1 : 2, 0, 0));
  stage.addEventListener('pointerdown', event => {
    if (!image.naturalWidth || event.button !== 0 || pointers.size >= 2) return;
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, point(event));
  });
  stage.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    const previous = pointers.get(event.pointerId);
    const next = point(event);
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    pointers.set(event.pointerId, next);
    if (!other) {
      if (scale > 1) setView(scale, x + next.x - previous.x, y + next.y - previous.y);
      return;
    }
    const before = midpoint(previous, other);
    const after = midpoint(next, other);
    const initialDistance = Math.hypot(previous.x - other.x, previous.y - other.y);
    const distance = Math.hypot(next.x - other.x, next.y - other.y);
    const nextScale = Math.max(1, Math.min(5, scale * distance / Math.max(1, initialDistance)));
    const ratio = nextScale / scale;
    setView(nextScale, after.x - (before.x - x) * ratio, after.y - (before.y - y) * ratio);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stage.addEventListener(type, event => pointers.delete(event.pointerId));
  }
}

export function enableReviewPhotoViewer() {
  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-review-photo]');
    if (!trigger) return;
    const thumbnail = trigger.querySelector('img');
    if (!thumbnail) return;

    const dialog = document.createElement('dialog');
    dialog.className = 'review-photo-viewer';
    dialog.setAttribute('aria-label', 'Фото отзыва');
    dialog.innerHTML = '<div class="review-photo-controls">' +
      '<button type="button" class="review-photo-zoom" aria-pressed="false" disabled>Увеличить</button>' +
      '<button type="button" class="review-photo-close">Закрыть фото</button></div>' +
      '<div class="review-photo-stage"><img alt=""><p role="status">Загружаем фото…</p></div>';
    const image = dialog.querySelector('img');
    const stage = dialog.querySelector('.review-photo-stage');
    const zoom = dialog.querySelector('.review-photo-zoom');
    const status = dialog.querySelector('[role=status]');
    image.alt = thumbnail.alt;
    function loadFullPhoto() {
      const source = thumbnail.currentSrc || thumbnail.getAttribute('src');
      if (source && dialog.isConnected) image.src = source;
    }
    const showError = () => { status.hidden=false; status.textContent='Не удалось загрузить фото.'; };
    image.addEventListener('load', () => { status.hidden=true; zoom.disabled=false; });
    image.addEventListener('error', showError);
    thumbnail.addEventListener('load', loadFullPhoto);
    thumbnail.addEventListener('error', showError);
    enablePhotoZoom(stage, image, zoom);
    dialog.querySelector('.review-photo-close').addEventListener('click', () => dialog.close());
    function outside(event) {
      const box = dialog.getBoundingClientRect();
      return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    }
    let startedOutside=false;
    dialog.addEventListener('pointerdown', event => { startedOutside=outside(event); });
    dialog.addEventListener('click', event => {
      if (event.target===dialog && startedOutside && outside(event)) dialog.close();
    });
    dialog.addEventListener('keydown', event => {
      if (event.key==='Escape') event.stopPropagation();
    });
    dialog.addEventListener('close', () => {
      thumbnail.removeEventListener('load',loadFullPhoto);
      thumbnail.removeEventListener('error',showError);
      dialog.remove();
      if(trigger.isConnected)trigger.focus({preventScroll:true});
    },{once:true});
    document.body.append(dialog);
    dialog.showModal();
    loadFullPhoto();
  });
}
