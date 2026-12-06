const storageKey = 'admin-miniapp-session';
const validSession = value => /^[a-f0-9]{64}$/i.test(value ?? '');

export function readMiniappSession() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (validSession(saved)) return saved;
  } catch { /* Some WebViews only allow storage for the current page. */ }

  try {
    const saved = sessionStorage.getItem(storageKey);
    if (validSession(saved)) {
      saveMiniappSession(saved);
      return saved;
    }
  } catch { /* Login still works with an in-memory session. */ }
  return '';
}

export function saveMiniappSession(session, previousSession) {
  for (const storage of ['localStorage', 'sessionStorage']) {
    try {
      const store = window[storage];
      if (validSession(session)) store.setItem(storageKey, session);
      else if (store.getItem(storageKey) === previousSession) store.removeItem(storageKey);
    } catch { /* The other store or the in-memory session may still be available. */ }
  }
}
