// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { clearPendingJoin, pendingJoin, registerServiceWorker, stashPendingJoin, type SwContainer } from '../src/pwa';

function fakeSw(controller: unknown) {
  const listeners: (() => void)[] = [];
  const reg = { waiting: null, installing: null, addEventListener() {}, update: () => Promise.resolve() } as unknown as ServiceWorkerRegistration;
  const sw: SwContainer & { fire(): void } = {
    controller,
    addEventListener: (_t, fn) => listeners.push(fn),
    register: () => Promise.resolve(reg),
    fire: () => listeners.forEach((f) => f()),
  };
  return sw;
}

describe('service worker registration', () => {
  it('does NOT reload when the very first install claims the page', async () => {
    const sw = fakeSw(null);
    const reload = vi.fn();
    await registerServiceWorker(sw, reload, () => {});
    sw.fire(); // clients.claim() on first install
    expect(reload).not.toHaveBeenCalled();
  });
  it('reloads exactly once after an accepted update', async () => {
    const sw = fakeSw({});
    const reload = vi.fn();
    await registerServiceWorker(sw, reload, () => {});
    sw.fire();
    sw.fire();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('pending share-link join', () => {
  it('stashes, survives reads, expires and clears', () => {
    const now = 1_000_000;
    stashPendingJoin('ABCDE', sessionStorage, now);
    expect(pendingJoin(sessionStorage, now + 1000)).toBe('ABCDE');
    expect(pendingJoin(sessionStorage, now + 2000)).toBe('ABCDE'); // reading does not consume
    expect(pendingJoin(sessionStorage, now + 11 * 60 * 1000)).toBeNull(); // stale after 10 min
    stashPendingJoin('ABCDE', sessionStorage, now);
    clearPendingJoin();
    expect(pendingJoin(sessionStorage, now)).toBeNull();
    sessionStorage.setItem('chessduo.pendingJoin.v1', '{bad json');
    expect(pendingJoin()).toBeNull();
  });
});
