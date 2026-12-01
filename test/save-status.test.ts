// @vitest-environment happy-dom
// "Game saved" honesty: when localStorage refuses writes, the app must warn and must not
// promise that a left game can be resumed.
import { describe, expect, it, vi } from 'vitest';
import { newMatch } from '../src/protocol';

vi.mock('peerjs', () => {
  class FakePeer {
    open = false;
    destroyed = false;
    disconnected = false;
    on() {
      return this;
    }
    connect() {
      return { on() {}, close() {}, open: false };
    }
    reconnect() {}
    destroy() {}
  }
  return { default: FakePeer };
});

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('save status', () => {
  it('warns when saving fails and the leave dialog does not claim the game is saved', async () => {
    (globalThis as any).ResizeObserver ??= class {
      observe() {}
      disconnect() {}
    };
    document.body.innerHTML = '<div id="app"></div>';
    Element.prototype.getBoundingClientRect = function () {
      return { left: 0, top: 0, width: 800, height: 800, right: 800, bottom: 800, x: 0, y: 0, toJSON() {} } as DOMRect;
    };
    const st = { ...newMatch({ room: 'ABCDE', hostColor: 'w', hostName: 'Dad', guestName: 'Sam' }), rev: 1 };
    // A storage that still reads the earlier save but refuses every new write (e.g. quota full).
    const data = new Map<string, string>([['chessduo.online.v1', JSON.stringify({ role: 'host', room: 'ABCDE', state: st, savedAt: Date.now() })]]);
    const failing = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
      removeItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    Object.defineProperty(window, 'localStorage', { value: failing, configurable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: failing, configurable: true });
    await import('../src/main'); // auto-resumes the saved host game
    const Ev = (window as any).PointerEvent ?? MouseEvent;
    const at = (x: number, y: number, t: string) =>
      document.querySelector('.board')!.dispatchEvent(new Ev(t, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: y }));
    at(450, 650, 'pointerdown');
    at(450, 650, 'pointerup');
    at(450, 450, 'pointerdown');
    at(450, 450, 'pointerup'); // e2e4 → persist fails
    expect(document.querySelector('#moves')!.textContent).toContain('e4');
    expect(document.body.textContent).toMatch(/can't save the game/);
    (document.querySelector('[data-act="more"]') as HTMLElement).click();
    (document.querySelector('[data-m="leave"]') as HTMLElement).click();
    await wait(10);
    const text = Array.from(document.querySelectorAll('.sheet')).map((s) => s.textContent).join(' ');
    expect(text).toMatch(/couldn't save the game/);
    expect(text).not.toMatch(/stays saved/);
  });
});
