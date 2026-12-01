// DOM chessboard: tap-to-move + drag (pointer events), legal-move dots, highlights,
// animated moves and a promotion picker. Knows nothing about networking.
import { Chess, type Move, type PieceSymbol, type Square, type Side } from './game';
import wK from './pieces/wK.svg';
import wQ from './pieces/wQ.svg';
import wR from './pieces/wR.svg';
import wB from './pieces/wB.svg';
import wN from './pieces/wN.svg';
import wP from './pieces/wP.svg';
import bK from './pieces/bK.svg';
import bQ from './pieces/bQ.svg';
import bR from './pieces/bR.svg';
import bB from './pieces/bB.svg';
import bN from './pieces/bN.svg';
import bP from './pieces/bP.svg';

export const PIECE_IMG: Record<string, string> = { wK, wQ, wR, wB, wN, wP, bK, bQ, bR, bB, bN, bP };
export function pieceImg(color: Side, type: PieceSymbol) {
  return PIECE_IMG[color + type.toUpperCase()];
}

const FILES = 'abcdefgh';

export interface BoardView {
  fen: string;
  lastMove?: { from: Square; to: Square } | null;
  /** Side whose pieces this user may move right now (null = view only). */
  movable: Side | null;
  animate?: boolean;
}

export interface BoardCallbacks {
  onMove(uci: string): void;
  onIllegal?(): void;
  onPick?(): void; // a piece was picked up/selected
}

export class Board {
  readonly el: HTMLDivElement;
  private squares = new Map<Square, HTMLDivElement>();
  private pieces = new Map<Square, HTMLDivElement>();
  private pieceLayer: HTMLDivElement;
  private chess = new Chess();
  private view: BoardView = { fen: new Chess().fen(), movable: null };
  private orientation: Side = 'w';
  private selected: Square | null = null;
  private targets: Move[] = [];
  private drag: null | { from: Square; el: HTMLDivElement; startX: number; startY: number; moved: boolean; pointerId: number; wasSelected: boolean } = null;
  private dragOver: Square | null = null;
  private skipAnim = false;
  private promo: HTMLDivElement | null = null;
  private coords = true;

  constructor(private cb: BoardCallbacks) {
    this.el = document.createElement('div');
    this.el.className = 'board';
    this.el.setAttribute('role', 'grid');
    this.el.setAttribute('aria-label', 'Chess board');
    const sqLayer = document.createElement('div');
    sqLayer.className = 'sq-layer';
    for (let r = 7; r >= 0; r--)
      for (let f = 0; f < 8; f++) {
        const sq = (FILES[f] + (r + 1)) as Square;
        const d = document.createElement('div');
        d.className = 'sq ' + ((f + r) % 2 ? 'light' : 'dark');
        d.dataset.sq = sq;
        this.squares.set(sq, d);
        sqLayer.appendChild(d);
      }
    this.pieceLayer = document.createElement('div');
    this.pieceLayer.className = 'piece-layer';
    this.el.append(sqLayer, this.pieceLayer);

    this.el.addEventListener('pointerdown', (e) => this.down(e));
    this.el.addEventListener('pointermove', (e) => this.moveDrag(e));
    this.el.addEventListener('pointerup', (e) => this.up(e));
    this.el.addEventListener('pointercancel', (e) => this.drag?.pointerId === e.pointerId && this.cancelDrag());
    this.el.addEventListener('lostpointercapture', (e) => this.drag?.pointerId === e.pointerId && this.cancelDrag());
    // iOS Safari: stop the page from scrolling/zooming while a finger is on the board.
    this.el.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    this.layoutSquares();
  }

  setOrientation(side: Side) {
    if (side === this.orientation) return;
    this.orientation = side;
    this.layoutSquares();
    this.renderPieces(false);
  }
  getOrientation() {
    return this.orientation;
  }
  setCoords(on: boolean) {
    this.coords = on;
    this.layoutSquares();
    this.paintSquares();
  }

  private rendered = false;

  /** Re-draw pieces from the current position (e.g. after a rejected drop). */
  refresh() {
    this.skipAnim = false;
    this.closePromo();
    this.clearSelection();
    this.renderPieces(false);
  }

  set(view: BoardView) {
    const posChanged = view.fen !== this.view.fen || !this.rendered;
    this.rendered = true;
    this.view = view;
    this.chess = new Chess(view.fen);
    if (posChanged || !view.movable || (this.selected && this.chess.get(this.selected)?.color !== view.movable)) {
      this.clearSelection();
      this.closePromo();
    }
    if (posChanged) {
      this.renderPieces(!!view.animate && !this.skipAnim);
      this.skipAnim = false;
    }
    this.paintSquares();
  }

  // ---- geometry -------------------------------------------------------
  private pos(sq: Square): [number, number] {
    const f = FILES.indexOf(sq[0]);
    const r = +sq[1] - 1;
    return this.orientation === 'w' ? [f, 7 - r] : [7 - f, r];
  }
  private squareAt(x: number, y: number): Square | null {
    const b = this.el.getBoundingClientRect();
    const col = Math.floor(((x - b.left) / b.width) * 8);
    const row = Math.floor(((y - b.top) / b.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    const f = this.orientation === 'w' ? col : 7 - col;
    const r = this.orientation === 'w' ? 7 - row : row;
    return (FILES[f] + (r + 1)) as Square;
  }

  private layoutSquares() {
    for (const [sq, d] of this.squares) {
      const [c, r] = this.pos(sq);
      d.style.gridColumn = String(c + 1);
      d.style.gridRow = String(r + 1);
      d.querySelectorAll('.coord').forEach((n) => n.remove());
      if (this.coords) {
        if (r === 7) d.insertAdjacentHTML('beforeend', `<span class="coord file">${sq[0]}</span>`);
        if (c === 0) d.insertAdjacentHTML('beforeend', `<span class="coord rank">${sq[1]}</span>`);
      }
    }
  }

  private place(el: HTMLElement, sq: Square) {
    const [c, r] = this.pos(sq);
    el.style.transform = `translate(${c * 100}%, ${r * 100}%)`;
  }

  // ---- rendering ------------------------------------------------------
  private renderPieces(animate: boolean) {
    this.pieceLayer.textContent = '';
    this.pieces.clear();
    const lm = this.view.lastMove;
    const anims: [HTMLDivElement, Square, Square][] = [];
    for (const row of this.chess.board())
      for (const p of row) {
        if (!p) continue;
        const el = document.createElement('div');
        el.className = 'piece';
        el.style.backgroundImage = `url("${pieceImg(p.color, p.type)}")`;
        el.dataset.sq = p.square;
        this.place(el, p.square);
        this.pieceLayer.appendChild(el);
        this.pieces.set(p.square, el);
        if (animate && lm && p.square === lm.to) anims.push([el, lm.from, lm.to]);
      }
    // Castling: also glide the rook.
    if (animate && lm) {
      const k = this.chess.get(lm.to);
      if (k?.type === 'k' && Math.abs(FILES.indexOf(lm.from[0]) - FILES.indexOf(lm.to[0])) === 2) {
        const rank = lm.to[1];
        const kingside = lm.to[0] === 'g';
        const rf = ((kingside ? 'h' : 'a') + rank) as Square;
        const rt = ((kingside ? 'f' : 'd') + rank) as Square;
        const rook = this.pieces.get(rt);
        if (rook) anims.push([rook, rf, rt]);
      }
    }
    for (const [el, from, to] of anims) {
      el.classList.add('no-anim');
      this.place(el, from);
      void el.offsetWidth; // flush
      el.classList.remove('no-anim');
      el.classList.add('gliding');
      this.place(el, to);
      el.addEventListener('transitionend', () => el.classList.remove('gliding'), { once: true });
    }
  }

  private paintSquares() {
    const lm = this.view.lastMove;
    const inCheck = this.chess.inCheck();
    const turn = this.chess.turn();
    const tset = new Map(this.targets.map((m) => [m.to, m]));
    for (const [sq, d] of this.squares) {
      d.classList.toggle('last', !!lm && (lm.from === sq || lm.to === sq));
      d.classList.toggle('selected', this.selected === sq);
      const p = this.chess.get(sq);
      d.classList.toggle('check', inCheck && !!p && p.type === 'k' && p.color === turn);
      d.classList.toggle('over', this.dragOver === sq);
      const m = tset.get(sq);
      d.classList.toggle('hint', !!m && !p && m.flags.indexOf('e') < 0);
      d.classList.toggle('hint-cap', !!m && (!!p || m.flags.includes('e')));
    }
    this.el.classList.toggle('movable', !!this.view.movable);
  }

  // ---- selection & moving ---------------------------------------------
  private select(sq: Square) {
    this.selected = sq;
    this.targets = this.chess.moves({ square: sq, verbose: true }) as Move[];
    this.cb.onPick?.();
    this.paintSquares();
  }
  private clearSelection() {
    this.selected = null;
    this.targets = [];
    this.dragOver = null;
    this.paintSquares();
  }
  private ownPiece(sq: Square | null): boolean {
    if (!sq || !this.view.movable) return false;
    const p = this.chess.get(sq);
    return !!p && p.color === this.view.movable && this.chess.turn() === this.view.movable;
  }

  /** Attempt from→to; handles promotion. Returns true if it was a legal target. */
  private tryMove(from: Square, to: Square, byDrag: boolean): boolean {
    const cands = this.targets.filter((m) => m.from === from && m.to === to);
    if (!cands.length) return false;
    if (cands.some((m) => m.promotion)) {
      this.openPromo(from, to, byDrag);
      return true;
    }
    this.commit(from + to, byDrag);
    return true;
  }
  private commit(uci: string, byDrag: boolean) {
    this.skipAnim = byDrag;
    this.clearSelection();
    this.cb.onMove(uci);
  }

  private down(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    // One gesture at a time: a second finger during a drag must not select or move anything.
    if (this.drag) {
      e.preventDefault();
      return;
    }
    if (this.promo) return;
    const sq = this.squareAt(e.clientX, e.clientY);
    if (!sq) return;
    // Tap on a legal target of the current selection → move.
    if (this.selected && this.selected !== sq && this.targets.some((m) => m.to === sq)) {
      e.preventDefault();
      this.tryMove(this.selected, sq, false);
      return;
    }
    if (this.ownPiece(sq)) {
      e.preventDefault();
      const wasSelected = this.selected === sq;
      if (!wasSelected) this.select(sq);
      const el = this.pieces.get(sq);
      if (el) {
        this.drag = { from: sq, el, startX: e.clientX, startY: e.clientY, moved: false, pointerId: e.pointerId, wasSelected };
        try {
          this.el.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
      }
      return;
    }
    if (this.selected) {
      if (this.view.movable && this.chess.get(sq) == null) this.cb.onIllegal?.();
      this.clearSelection();
    }
  }

  private moveDrag(e: PointerEvent) {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
    if (!d.moved && dist < 6) return;
    if (!d.moved) {
      d.moved = true;
      d.el.classList.add('dragging');
    }
    const b = this.el.getBoundingClientRect();
    const size = b.width / 8;
    const lift = e.pointerType === 'touch' ? size * 0.45 : 0; // keep the piece visible above the finger
    const x = e.clientX - b.left - size / 2;
    const y = e.clientY - b.top - size / 2 - lift;
    d.el.style.transform = `translate(${x}px, ${y}px)`;
    const over = this.squareAt(e.clientX, e.clientY - lift);
    if (over !== this.dragOver) {
      this.dragOver = over;
      this.paintSquares();
    }
  }

  private up(e: PointerEvent) {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    this.drag = null;
    if (!d.moved) {
      // A tap on an already-selected piece toggles it off.
      if (d.wasSelected) this.clearSelection();
      return;
    }
    d.el.classList.remove('dragging');
    const b = this.el.getBoundingClientRect();
    const lift = e.pointerType === 'touch' ? b.width / 8 * 0.45 : 0;
    const to = this.squareAt(e.clientX, e.clientY - lift);
    this.dragOver = null;
    if (to && to !== d.from && this.tryMove(d.from, to, true)) {
      // keep the dragged piece where it was dropped until the new position renders
      this.place(d.el, to);
      return;
    }
    d.el.classList.add('no-anim');
    this.place(d.el, d.from);
    void d.el.offsetWidth;
    d.el.classList.remove('no-anim');
    if (to && to !== d.from) this.cb.onIllegal?.();
    this.paintSquares();
  }

  private cancelDrag() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    d.el.classList.remove('dragging');
    this.place(d.el, d.from);
    this.dragOver = null;
    this.paintSquares();
  }

  // ---- promotion ------------------------------------------------------
  private openPromo(from: Square, to: Square, byDrag: boolean) {
    this.closePromo();
    const color = this.chess.get(from)!.color;
    const [c, r] = this.pos(to);
    const down = r === 0; // picker grows away from the edge
    const wrap = document.createElement('div');
    wrap.className = 'promo';
    const col = document.createElement('div');
    col.className = 'promo-col';
    col.style.left = `${c * 12.5}%`;
    col.style.top = down ? '0' : 'auto';
    col.style.bottom = down ? 'auto' : '0';
    for (const t of ['q', 'n', 'r', 'b'] as PieceSymbol[]) {
      const btn = document.createElement('button');
      btn.className = 'promo-btn';
      btn.setAttribute('aria-label', { q: 'Queen', n: 'Knight', r: 'Rook', b: 'Bishop', k: '', p: '' }[t]);
      btn.style.backgroundImage = `url("${pieceImg(color, t)}")`;
      btn.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        this.closePromo();
        this.commit(from + to + t, byDrag);
      });
      col.appendChild(btn);
    }
    if (!down) col.append(...Array.from(col.children).reverse());
    wrap.appendChild(col);
    wrap.addEventListener('pointerdown', (e) => {
      if (e.target === wrap) {
        e.stopPropagation();
        this.closePromo();
        this.renderPieces(false);
        this.clearSelection();
      }
    });
    this.promo = wrap;
    this.el.appendChild(wrap);
  }
  private closePromo() {
    this.promo?.remove();
    this.promo = null;
  }
}
