// PWA glue that is easy to get wrong, kept small and testable.

const PENDING_KEY = 'chessduo.pendingJoin.v1';
const PENDING_TTL_MS = 10 * 60 * 1000;

type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Remember a join code from a share link so it survives any reload (e.g. first SW install). */
export function stashPendingJoin(code: string, store: KV = sessionStorage, now = Date.now()) {
  try {
    store.setItem(PENDING_KEY, JSON.stringify({ code, at: now }));
  } catch {
    /* storage unavailable: the in-memory flow still works */
  }
}

/** The stashed join code, if one is pending and fresh. Does not remove it. */
export function pendingJoin(store: KV = sessionStorage, now = Date.now()): string | null {
  try {
    const raw = store.getItem(PENDING_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { code?: unknown; at?: unknown };
    if (typeof v.code !== 'string' || typeof v.at !== 'number' || now - v.at > PENDING_TTL_MS || now < v.at) {
      store.removeItem(PENDING_KEY);
      return null;
    }
    return v.code;
  } catch {
    return null;
  }
}

export function clearPendingJoin(store: KV = sessionStorage) {
  try {
    store.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
}

export interface SwContainer {
  readonly controller: unknown;
  addEventListener(type: 'controllerchange', fn: () => void): void;
  register(url: string, opts?: RegistrationOptions): Promise<ServiceWorkerRegistration>;
}

/**
 * Register the service worker. Reload on `controllerchange` only when the page was already
 * controlled (i.e. the user accepted an update). The very first install also fires
 * `controllerchange` (clients.claim), and reloading then would throw away the page state.
 */
export function registerServiceWorker(
  sw: SwContainer,
  reload: () => void,
  onUpdateReady: (w: ServiceWorker) => void,
): Promise<ServiceWorkerRegistration | null> {
  const hadController = !!sw.controller;
  let refreshing = false;
  sw.addEventListener('controllerchange', () => {
    if (!hadController || refreshing) return;
    refreshing = true;
    reload();
  });
  return sw
    .register('./sw.js', { scope: './' })
    .then((reg) => {
      if (reg.waiting && sw.controller) onUpdateReady(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => {
          if (w.state === 'installed' && sw.controller) onUpdateReady(w);
        });
      });
      setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
      return reg;
    })
    .catch(() => null);
}
