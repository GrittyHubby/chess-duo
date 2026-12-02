// @vitest-environment happy-dom
// P1 regression: a share link opened on a first visit must keep its join across a reload
// (e.g. the one a first service-worker install used to trigger).
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('peerjs', () => {
  class FakePeer {
    handlers: Record<string, ((...a: unknown[]) => void)[]> = {};
    open = false;
    destroyed = false;
    disconnected = false;
    on(ev: string, fn: (...a: unknown[]) => void) {
      (this.handlers[ev] ||= []).push(fn);
      return this;
    }
    connect() {
      return { on() {}, close() {}, open: false };
    }
    reconnect() {}
    destroy() {
      this.destroyed = true;
    }
  }
  return { default: FakePeer };
});

async function boot(url: string) {
  vi.resetModules();
  document.body.innerHTML = '<div id="app"></div>';
  history.replaceState(null, '', url);
  await import('../src/main');
}
const codeInput = () => document.querySelector<HTMLInputElement>('#f-code');

beforeEach(() => {
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
  localStorage.clear();
  sessionStorage.clear();
});

describe('share link on first visit', () => {
  it('no name yet: join sheet opens with the code, and again after a reload', async () => {
    await boot('/chess-duo/#join=K7QXM');
    expect(location.hash).toBe('');
    expect(codeInput()?.value).toBe('K7QXM');
    await boot('/chess-duo/'); // reload with the hash already stripped
    expect(codeInput()?.value).toBe('K7QXM');
  });

  it('with a saved name: joins directly, and keeps joining after a reload', async () => {
    localStorage.setItem('chessduo.settings.v1', JSON.stringify({ name: 'Sam' }));
    await boot('/chess-duo/#join=K7QXM');
    expect(document.body.textContent).toContain('Joining room K7QXM');
    await boot('/chess-duo/');
    expect(document.body.textContent).toContain('Joining room K7QXM');
  });

  it('a plain visit with no pending join shows the home screen', async () => {
    localStorage.setItem('chessduo.family.v1', JSON.stringify({ me: 'mom' }));
    await boot('/chess-duo/');
    expect(document.body.textContent).toContain('Play Dad');
    expect(document.body.textContent).toContain('Other ways to join');
  });
});
