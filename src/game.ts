// Pure chess helpers around chess.js. No DOM here, so everything is unit-testable.
import { Chess, type Move, type Square, type PieceSymbol, type Color } from 'chess.js';

export type { Square, PieceSymbol, Color, Move };
export type Side = 'w' | 'b';

export type Outcome =
  | { over: false }
  | {
      over: true;
      winner: Side | null; // null = draw
      reason:
        | 'checkmate'
        | 'stalemate'
        | 'threefold'
        | 'fifty-move'
        | 'insufficient'
        | 'resign'
        | 'agreement';
    };

/** A move in long algebraic / UCI form, e.g. "e2e4" or "e7e8q". */
export type Uci = string;

export const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export function uciOf(m: { from: string; to: string; promotion?: string }): Uci {
  return m.from + m.to + (m.promotion ?? '');
}

export function parseUci(uci: Uci): { from: Square; to: Square; promotion?: PieceSymbol } {
  return {
    from: uci.slice(0, 2) as Square,
    to: uci.slice(2, 4) as Square,
    promotion: (uci[4] as PieceSymbol | undefined) || undefined,
  };
}

/** Try to apply one UCI move. Returns the verbose move, or null if illegal. Never throws. */
export function tryMove(chess: Chess, uci: Uci): Move | null {
  if (!UCI_RE.test(uci)) return null;
  try {
    return chess.move(parseUci(uci));
  } catch {
    return null;
  }
}

/** Replay a UCI list from the start position. Returns null if any move is illegal. */
export function replay(moves: readonly Uci[]): Chess | null {
  const chess = new Chess();
  for (const m of moves) if (!tryMove(chess, m)) return null;
  return chess;
}

export function isValidHistory(moves: readonly Uci[]): boolean {
  return replay(moves) !== null;
}

/** Rules-based outcome (resign / agreement are layered on top by the session). */
export function ruleOutcome(chess: Chess): Outcome {
  if (chess.isCheckmate()) return { over: true, winner: chess.turn() === 'w' ? 'b' : 'w', reason: 'checkmate' };
  if (chess.isStalemate()) return { over: true, winner: null, reason: 'stalemate' };
  if (chess.isInsufficientMaterial()) return { over: true, winner: null, reason: 'insufficient' };
  if (chess.isThreefoldRepetition()) return { over: true, winner: null, reason: 'threefold' };
  if (chess.isDrawByFiftyMoves()) return { over: true, winner: null, reason: 'fifty-move' };
  return { over: false };
}

export const PIECE_VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const START_COUNT: Record<PieceSymbol, number> = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 };
const ORDER: PieceSymbol[] = ['q', 'r', 'b', 'n', 'p'];

export interface Material {
  /** Pieces of the *opponent* that each side has captured, sorted by value. */
  captured: Record<Side, PieceSymbol[]>;
  /** Material difference from white's point of view (positive = white ahead). */
  diff: number;
}

/** Captured pieces derived from what is left on the board (promotion-safe). */
export function material(chess: Chess): Material {
  const count: Record<Side, Record<PieceSymbol, number>> = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
  };
  let score = 0;
  for (const row of chess.board())
    for (const sq of row) {
      if (!sq) continue;
      count[sq.color][sq.type]++;
      score += (sq.color === 'w' ? 1 : -1) * PIECE_VALUE[sq.type];
    }
  const lost = (side: Side): PieceSymbol[] => {
    const out: PieceSymbol[] = [];
    // Promotions can push a count above its start; absorb the surplus as missing pawns.
    let extra = 0;
    for (const t of ['q', 'r', 'b', 'n'] as PieceSymbol[]) extra += Math.max(0, count[side][t] - START_COUNT[t]);
    for (const t of ORDER) {
      let missing = Math.max(0, START_COUNT[t] - count[side][t]);
      if (t === 'p') missing = Math.max(0, missing - extra);
      for (let i = 0; i < missing; i++) out.push(t);
    }
    return out;
  };
  return { captured: { w: lost('b'), b: lost('w') }, diff: score };
}

export function legalTargets(chess: Chess, from: Square): Move[] {
  return chess.moves({ square: from, verbose: true }) as Move[];
}

export function kingSquare(chess: Chess, side: Side): Square | null {
  return (chess.findPiece({ type: 'k', color: side })[0] as Square | undefined) ?? null;
}

/** SAN list for a UCI history (for the move list). */
export function sanList(moves: readonly Uci[]): string[] {
  const chess = new Chess();
  const out: string[] = [];
  for (const m of moves) {
    const mv = tryMove(chess, m);
    if (!mv) break;
    out.push(mv.san);
  }
  return out;
}

export function pgnOf(moves: readonly Uci[], headers: Record<string, string> = {}): string {
  const chess = replay(moves) ?? new Chess();
  for (const [k, v] of Object.entries(headers)) chess.setHeader(k, v);
  return chess.pgn();
}

export function describeOutcome(o: Outcome): string {
  if (!o.over) return '';
  const who = o.winner === 'w' ? 'White' : o.winner === 'b' ? 'Black' : '';
  switch (o.reason) {
    case 'checkmate': return `Checkmate — ${who} wins`;
    case 'resign': return `${o.winner === 'w' ? 'Black' : 'White'} resigned — ${who} wins`;
    case 'stalemate': return 'Draw by stalemate';
    case 'threefold': return 'Draw by threefold repetition';
    case 'fifty-move': return 'Draw by the 50-move rule';
    case 'insufficient': return 'Draw — insufficient material';
    case 'agreement': return 'Draw by agreement';
  }
}

export { Chess };
