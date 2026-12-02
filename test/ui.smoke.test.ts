// @vitest-environment happy-dom
// DOM smoke test of the real app shell (no browser): boots main.ts, plays pass-and-play
// moves through the board's pointer handlers, and opens an online lobby with a fake PeerJS.
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('peerjs', () => {
  class FakePeer {
    handlers: Record<string, ((...a: unknown[]) => void)[]> = {};
    open = false;
    destroyed = false;
    disconnected = false;
    constructor(public id?: unknown) {
      setTimeout(() => {
        this.open = true;
        this.emit('open', this.id);
      }, 0);
    }
    on(ev: string, fn: (...a: unknown[]) => void) {
      (this.handlers[ev] ||= []).push(fn);
      return this;
    }
    emit(ev: string, ...a: unknown[]) {
      (this.handlers[ev] || []).forEach((f) => f(...a));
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

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const $ = (s: string) => document.querySelector(s) as HTMLElement;
const click = (s: string) => {
  const el = $(s);
  if (!el) throw new Error('missing ' + s);
  el.click();
};

function squareXY(sq: string, orient: 'w' | 'b') {
  const f = 'abcdefgh'.indexOf(sq[0]);
  const r = +sq[1] - 1;
  const col = orient === 'w' ? f : 7 - f;
  const row = orient === 'w' ? 7 - r : r;
  return { clientX: col * 100 + 50, clientY: row * 100 + 50 };
}
function pointer(type: string, xy: { clientX: number; clientY: number }) {
  const el = $('.board');
  const Ev = (window as any).PointerEvent ?? MouseEvent;
  el.dispatchEvent(new Ev(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', button: 0, ...xy }));
}
function tapMove(from: string, to: string, orient: 'w' | 'b') {
  pointer('pointerdown', squareXY(from, orient));
  pointer('pointerup', squareXY(from, orient));
  pointer('pointerdown', squareXY(to, orient));
  pointer('pointerup', squareXY(to, orient));
}
function dragMove(from: string, to: string, orient: 'w' | 'b') {
  const a = squareXY(from, orient);
  const b = squareXY(to, orient);
  const lift = 45; // board lifts dragged pieces above the finger by ~0.45 squares
  pointer('pointerdown', a);
  pointer('pointermove', { clientX: a.clientX, clientY: a.clientY + 20 });
  pointer('pointermove', { clientX: b.clientX, clientY: b.clientY + lift });
  pointer('pointerup', { clientX: b.clientX, clientY: b.clientY + lift });
}

beforeAll(async () => {
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
  document.body.innerHTML = '<div id="app"></div>';
  Element.prototype.getBoundingClientRect = function () {
    return { left: 0, top: 0, width: 800, height: 800, right: 800, bottom: 800, x: 0, y: 0, toJSON() {} } as DOMRect;
  };
  localStorage.clear();
  localStorage.setItem('chessduo.family.v1', JSON.stringify({ me: 'dad' })); // already picked who they are
  await import('../src/main');
});

describe('app shell (happy-dom)', () => {
  it('renders the home screen', () => {
    expect(document.body.textContent).toContain('Play Mom');
    expect(document.body.textContent).toContain('Pass & play');
    // the old room-code flow is hidden until asked for
    expect(document.body.textContent).not.toContain('Create online game');
    expect(document.body.textContent).toContain('Other ways to join');
  });

  it('pass & play: tap and drag moves, auto-flip, move list, captures', async () => {
    click('[data-act="local"]');
    click('#go'); // who's-who sheet
    expect(document.querySelectorAll('.board .piece').length).toBe(32);
    tapMove('e2', 'e4', 'w');
    expect($('#moves').textContent).toContain('e4');
    await wait(650); // auto-flip to black
    dragMove('d7', 'd5', 'b');
    expect($('#moves').textContent).toContain('d5');
    await wait(650);
    tapMove('e4', 'd5', 'w');
    expect($('#moves').textContent).toContain('exd5');
    expect(document.querySelectorAll('.board .piece').length).toBe(31);
    expect(document.querySelectorAll('.caps img').length).toBe(1);
    // an illegal tap does nothing
    await wait(650);
    tapMove('e8', 'e6', 'b');
    expect($('#moves').textContent).not.toContain('Ke6');
  });

  it('pass & play: legal-move dots appear on selection', () => {
    const turnBlackBottom = 'b';
    pointer('pointerdown', squareXY('g8', turnBlackBottom));
    pointer('pointerup', squareXY('g8', turnBlackBottom));
    expect(document.querySelectorAll('.sq.hint').length).toBe(2); // Nf6, Nh6 (e7 is blocked by a pawn)
  });

  it('pass & play: takeback and resign with confirm', async () => {
    click('[data-act="takeback"]');
    expect($('#moves').textContent).not.toContain('exd5');
    click('[data-act="resign"]');
    await wait(10);
    click('.sheet [data-ok]');
    await wait(100);
    expect($('#status').textContent).toMatch(/resigned/);
    expect(document.body.textContent).toMatch(/wins!/);
  });

  it('online: create a room shows code, QR and waiting status', async () => {
    document.querySelectorAll('.sheet-back').forEach((n) => n.remove());
    click('[data-act="home"]');
    click('[data-act="more-ways"]'); // Other ways to join
    click('[data-act="create"]');
    (document.querySelector('#f-name') as HTMLInputElement).value = 'Dad';
    click('#go');
    await wait(10);
    expect(document.querySelectorAll('.code span').length).toBe(5);
    expect($('.qr svg')).toBeTruthy();
    expect($('#lobby-status').textContent).toMatch(/Waiting for your opponent/);
    const saved = JSON.parse(localStorage.getItem('chessduo.online.v1')!);
    expect(saved.role).toBe('host');
    expect(saved.state.names.host).toBe('Dad');
  });

  it('settings sheet switches board theme', () => {
    click('[data-act="leave"]');
    return wait(10).then(() => {
      click('[data-act="settings"]');
      click('[data-theme="candy"]');
      expect(document.documentElement.dataset.theme).toBe('candy');
    });
  });
});
