// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { Board } from '../src/board';
import { Chess } from '../src/game';

const RECT = { left: 0, top: 0, width: 800, height: 800, right: 800, bottom: 800, x: 0, y: 0, toJSON() {} } as DOMRect;
function xy(sq: string, orient: 'w' | 'b') {
  const f = 'abcdefgh'.indexOf(sq[0]);
  const r = +sq[1] - 1;
  const col = orient === 'w' ? f : 7 - f;
  const row = orient === 'w' ? 7 - r : r;
  return { clientX: col * 100 + 50, clientY: row * 100 + 50 };
}
function ev(b: Board, type: string, id: number, p: { clientX: number; clientY: number }) {
  const Ev = (window as any).PointerEvent ?? MouseEvent;
  b.el.dispatchEvent(new Ev(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', button: 0, ...p }));
}
function make() {
  const moves: string[] = [];
  const b = new Board({ onMove: (u) => moves.push(u) });
  document.body.appendChild(b.el);
  b.el.getBoundingClientRect = () => RECT;
  b.set({ fen: new Chess().fen(), movable: 'w' });
  return { b, moves };
}
const color = (b: Board, sq: string) => {
  const el = b.el.querySelector(`.sq[data-sq="${sq}"]`)!;
  return el.classList.contains('dark') ? 'dark' : el.classList.contains('light') ? 'light' : '?';
};
/** Which square is drawn at the bottom-left corner of the screen. */
const bottomLeft = (b: Board) => (b.el.querySelector('.sq[style*="grid-column: 1"][style*="grid-row: 8"]') as HTMLElement | null)?.dataset.sq;

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('board colors', () => {
  it('a1 and h8 are dark, h1 and a8 light, in both orientations', () => {
    const { b } = make();
    for (const o of ['w', 'b'] as const) {
      b.setOrientation(o);
      expect([color(b, 'a1'), color(b, 'h8'), color(b, 'h1'), color(b, 'a8')]).toEqual(['dark', 'dark', 'light', 'light']);
      // every square: dark iff file+rank is even (a1 = 1+1)
      for (let f = 0; f < 8; f++) for (let r = 1; r <= 8; r++) expect(color(b, 'abcdefgh'[f] + r)).toBe((f + 1 + r) % 2 === 0 ? 'dark' : 'light');
    }
    b.setOrientation('w');
    expect(bottomLeft(b)).toBe('a1'); // white's left corner is the dark a1
    b.setOrientation('b');
    expect(bottomLeft(b)).toBe('h8'); // black's left corner is the dark h8
  });
});

describe('drag handling', () => {
  it('a second finger during a drag cannot select or move', () => {
    const { b, moves } = make();
    ev(b, 'pointerdown', 1, xy('e2', 'w'));
    ev(b, 'pointermove', 1, { clientX: 450, clientY: 600 }); // past the drag threshold
    ev(b, 'pointerdown', 2, xy('e4', 'w')); // second finger taps a legal target
    ev(b, 'pointerup', 2, xy('e4', 'w'));
    ev(b, 'pointercancel', 2, xy('e4', 'w')); // and its cancel must not end finger 1's drag
    expect(moves).toEqual([]);
    expect(b.el.querySelector('.piece.dragging')).toBeTruthy();
    ev(b, 'pointermove', 1, { clientX: 450, clientY: 495 }); // e4 centre + the finger-lift offset
    ev(b, 'pointerup', 1, { clientX: 450, clientY: 495 });
    expect(moves).toEqual(['e2e4']); // exactly one move, from finger 1's drop
  });

  it('small jitter is a tap, not a drag; pointercancel puts the piece back', () => {
    const { b, moves } = make();
    ev(b, 'pointerdown', 1, xy('g1', 'w'));
    ev(b, 'pointermove', 1, { clientX: 652, clientY: 753 }); // < 6px
    ev(b, 'pointerup', 1, { clientX: 652, clientY: 753 });
    expect(b.el.querySelector('.piece.dragging')).toBeNull();
    expect(b.el.querySelectorAll('.sq.hint').length).toBe(2); // selected by tap: Nf3, Nh3
    ev(b, 'pointerdown', 3, xy('g1', 'w'));
    ev(b, 'pointermove', 3, { clientX: 600, clientY: 500 });
    ev(b, 'pointercancel', 3, { clientX: 600, clientY: 500 });
    expect(b.el.querySelector('.piece.dragging')).toBeNull();
    const knight = b.el.querySelector('.piece[data-sq="g1"]') as HTMLElement;
    expect(knight.style.transform).toBe('translate(600%, 700%)');
    expect(moves).toEqual([]);
  });
});
