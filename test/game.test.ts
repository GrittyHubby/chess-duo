import { describe, expect, it } from 'vitest';
import { Chess, material, replay, ruleOutcome, sanList, tryMove, isValidHistory, kingSquare, describeOutcome } from '../src/game';

describe('rules engine', () => {
  it('perft from the start position', () => {
    const c = new Chess();
    expect(c.perft(1)).toBe(20);
    expect(c.perft(2)).toBe(400);
    expect(c.perft(3)).toBe(8902);
    expect(c.perft(4)).toBe(197281);
  }, 60000);

  it('perft "kiwipete" (castling, en passant, promotion edge cases)', () => {
    const c = new Chess('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
    expect(c.perft(1)).toBe(48);
    expect(c.perft(2)).toBe(2039);
    expect(c.perft(3)).toBe(97862);
  }, 60000);

  it('perft position 3 (en passant discovered checks)', () => {
    const c = new Chess('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1');
    expect(c.perft(3)).toBe(2812);
    expect(c.perft(4)).toBe(43238);
  }, 60000);

  it('castling both sides, and not through check', () => {
    const c = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    expect(tryMove(c, 'e1g1')?.san).toBe('O-O');
    expect(tryMove(c, 'e8c8')?.san).toBe('O-O-O');
    const blocked = new Chess('r3k2r/8/8/8/8/8/5r2/R3K2R w KQkq - 0 1'); // f-file attacked
    expect(tryMove(blocked, 'e1g1')).toBeNull();
    const inCheck = new Chess('r3k2r/8/8/8/8/8/4r3/R3K2R w KQkq - 0 1');
    expect(tryMove(inCheck, 'e1c1')).toBeNull();
  });

  it('en passant only immediately', () => {
    const c = replay(['e2e4', 'a7a6', 'e4e5', 'd7d5'])!;
    const ep = tryMove(c, 'e5d6');
    expect(ep?.san).toBe('exd6');
    expect(c.get('d5')).toBeFalsy();
    const late = replay(['e2e4', 'a7a6', 'e4e5', 'd7d5', 'h2h3', 'h7h6'])!;
    expect(tryMove(late, 'e5d6')).toBeNull();
  });

  it('promotion to any piece; plain pawn push to last rank is illegal', () => {
    for (const p of ['q', 'r', 'b', 'n']) {
      const c = new Chess('8/P7/8/8/8/8/8/k6K w - - 0 1');
      expect(tryMove(c, 'a7a8' + p)?.promotion).toBe(p);
    }
    expect(tryMove(new Chess('8/P7/8/8/8/8/8/k6K w - - 0 1'), 'a7a8')).toBeNull();
  });

  it('illegal moves are blocked (pinned piece, wrong turn, garbage)', () => {
    const c = new Chess('4k3/4r3/8/8/8/8/4B3/4K3 w - - 0 1'); // bishop pinned
    expect(tryMove(c, 'e2d3')).toBeNull();
    expect(tryMove(new Chess(), 'e7e5')).toBeNull();
    expect(tryMove(new Chess(), 'zz99')).toBeNull();
    expect(isValidHistory(['e2e4', 'e2e4'])).toBe(false);
  });

  it('checkmate', () => {
    const c = replay(['f2f3', 'e7e5', 'g2g4', 'd8h4'])!;
    expect(ruleOutcome(c)).toEqual({ over: true, winner: 'b', reason: 'checkmate' });
    expect(describeOutcome(ruleOutcome(c))).toMatch(/Black wins/);
    expect(kingSquare(c, 'w')).toBe('e1');
  });

  it('stalemate', () => {
    const c = new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    expect(ruleOutcome(c)).toEqual({ over: true, winner: null, reason: 'stalemate' });
  });

  it('threefold repetition', () => {
    const c = replay(['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8'])!;
    expect(ruleOutcome(c)).toMatchObject({ over: true, reason: 'threefold' });
  });

  it('50-move rule', () => {
    const c = new Chess('4k3/8/8/8/8/8/8/R3K3 w - - 99 80');
    expect(ruleOutcome(c).over).toBe(false);
    tryMove(c, 'a1a2');
    expect(ruleOutcome(c)).toMatchObject({ over: true, reason: 'fifty-move' });
  });

  it('insufficient material', () => {
    expect(ruleOutcome(new Chess('4k3/8/8/8/8/8/8/2B1K3 w - - 0 1'))).toMatchObject({ reason: 'insufficient' });
    expect(ruleOutcome(new Chess('4k3/8/8/8/8/8/8/4K1N1 w - - 0 1'))).toMatchObject({ reason: 'insufficient' });
    expect(ruleOutcome(new Chess('4k3/8/8/8/8/8/8/R3K3 w - - 0 1')).over).toBe(false);
  });

  it('captured pieces and material difference', () => {
    const c = replay(['e2e4', 'd7d5', 'e4d5', 'd8d5', 'b1c3', 'd5a2', 'a1a2'])!;
    const m = material(c);
    expect(m.captured.w).toEqual(['q', 'p']); // white took a pawn and the queen
    expect(m.captured.b).toEqual(['p', 'p']);
    expect(m.diff).toBe(8); // +10 taken, -2 lost
  });

  it('material survives promotion', () => {
    const c = new Chess('Q3k3/8/8/8/8/8/1PPPPPPP/RNBQKBNR b - - 0 1'); // a-pawn became a 2nd queen
    const m = material(c);
    expect(m.captured.b).toEqual([]); // nothing of white's was captured
    expect(m.captured.w).toEqual(['q', 'r', 'r', 'b', 'b', 'n', 'n', 'p', 'p', 'p', 'p', 'p', 'p', 'p', 'p']);
    expect(m.diff).toBe(47);
  });

  it('SAN list', () => {
    expect(sanList(['e2e4', 'e7e5', 'g1f3'])).toEqual(['e4', 'e5', 'Nf3']);
  });
});
