export function enableReviewPhotoViewer() {
  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-review-photo]');
    if (!trigger) return;
    const thumbnail = trigger.querySelector('img');
    if (!thumbnail) return;

    const dialog = document.createElement('dialog');
    dialog.className = 'review-photo-viewer';
    dialog.setAttribute('aria-label', 'Фото отзыва');
    dialog.innerHTML = `<div class="review-photo-controls">
      <button type="button" class="review-photo-zoom" aria-pressed="false" disabled>Увеличить</button>
      <button type="button" class="review-photo-close">Закрыть фото</button>
    </div>
    <div class="review-photo-stage"><img alt=""><p role="status">Загружаем фото…</p></div>`;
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
    zoom.addEventListener('click', () => {
      const enlarged = dialog.classList.toggle('is-enlarged');
      zoom.setAttribute('aria-pressed',String(enlarged));
      zoom.textContent = enlarged?'Уместить':'Увеличить';
      stage.scrollTo(0,0);
    });
    dialog.querySelector('.review-photo-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => { if (event.target===dialog) dialog.close(); });
    dialog.addEventListener('keydown', event => {
      // Escape closes this photo without dismissing the review underneath it.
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
