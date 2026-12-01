import { describe, expect, it } from 'vitest';
import { mergeOnHello, newMatch, normalizeCode, isRoomCode, newRoomCode, outcomeOf, reduce, takebackPlies, type Action, type MatchState, type Role } from '../src/protocol';

const G = 'g1';
const mv = (ply: number, uci: string): Action => ({ a: 'move', gameId: G, ply, uci });
function play(st: MatchState, ucis: string[]): MatchState {
  for (const u of ucis) {
    const turnRole: Role = (st.moves.length % 2 === 0 ? 'w' : 'b') === st.hostColor ? 'host' : 'guest';
    const r = reduce(st, mv(st.moves.length, u), turnRole);
    expect(r.ok, `${u}: ${r.error}`).toBe(true);
    st = r.state;
  }
  return st;
}
const fresh = (hostColor: 'w' | 'b' = 'w') => newMatch({ room: 'ABCDE', hostColor, gameId: G });

describe('room codes', () => {
  it('generates unambiguous codes', () => {
    for (let i = 0; i < 50; i++) expect(isRoomCode(newRoomCode())).toBe(true);
    expect(normalizeCode(' ab-cd e ')).toBe('ABCDE');
    expect(isRoomCode('AB0DE')).toBe(false);
  });
});

describe('reducer', () => {
  it('enforces turn order, ply and legality', () => {
    const s = fresh('b'); // host is black
    expect(reduce(s, mv(0, 'e2e4'), 'host').error).toBe('not-your-turn');
    expect(reduce(s, mv(1, 'e2e4'), 'guest').error).toBe('wrong-ply');
    expect(reduce(s, mv(0, 'e2e5'), 'guest').error).toBe('illegal');
    expect(reduce(s, { a: 'move', gameId: 'other', ply: 0, uci: 'e2e4' }, 'guest').error).toBe('stale-game');
    const r = reduce(s, mv(0, 'e2e4'), 'guest');
    expect(r.ok).toBe(true);
    expect(r.state.rev).toBe(1);
    expect(s.moves).toEqual([]); // immutable
  });

  it('checkmate ends the game and scores it', () => {
    const s = play(fresh(), ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    expect(outcomeOf(s)).toMatchObject({ over: true, winner: 'b' });
    expect(s.score).toEqual({ host: 0, guest: 1 });
    expect(reduce(s, mv(4, 'a2a3'), 'host').error).toBe('game-over');
  });

  it('draw offers: decline, accept, implicit decline by moving', () => {
    let s = play(fresh(), ['e2e4']);
    let r = reduce(s, { a: 'offer', gameId: G, kind: 'draw' }, 'host');
    expect(r.ok).toBe(true);
    s = r.state;
    expect(reduce(s, { a: 'offer', gameId: G, kind: 'takeback' }, 'guest').error).toBe('offer-pending');
    expect(reduce(s, { a: 'answer', gameId: G, kind: 'draw', accept: true }, 'host').error).toBe('no-offer');
    r = reduce(s, { a: 'answer', gameId: G, kind: 'draw', accept: false }, 'guest');
    expect(r.state.offer).toBeNull();
    expect(r.state.note).toMatchObject({ kind: 'declined', offer: 'draw', by: 'guest' });
    // offer again, opponent just moves: offer cleared
    s = reduce(r.state, { a: 'offer', gameId: G, kind: 'draw' }, 'host').state;
    s = play(s, ['e7e5']);
    expect(s.offer).toBeNull();
    s = reduce(s, { a: 'offer', gameId: G, kind: 'draw' }, 'guest').state;
    r = reduce(s, { a: 'answer', gameId: G, kind: 'draw', accept: true }, 'host');
    expect(outcomeOf(r.state)).toEqual({ over: true, winner: null, reason: 'agreement' });
    expect(r.state.score).toEqual({ host: 0.5, guest: 0.5 });
  });

  it('own offer survives own move; can be cancelled', () => {
    let s = play(fresh(), ['e2e4', 'e7e5']);
    s = reduce(s, { a: 'offer', gameId: G, kind: 'draw' }, 'host').state;
    s = play(s, ['g1f3']);
    expect(s.offer).toEqual({ kind: 'draw', by: 'host' });
    const r = reduce(s, { a: 'cancel', gameId: G, kind: 'draw' }, 'host');
    expect(r.state.offer).toBeNull();
    expect(r.state.note?.kind).toBe('cancelled');
  });

  it('takeback undoes 1 ply (my last move) or 2 (after opponent replied)', () => {
    let s = play(fresh(), ['e2e4']);
    expect(takebackPlies(s, 'host')).toBe(1);
    expect(takebackPlies(s, 'guest')).toBe(0);
    expect(reduce(s, { a: 'offer', gameId: G, kind: 'takeback' }, 'guest').error).toBe('nothing-to-take-back');
    s = play(s, ['e7e5']);
    expect(takebackPlies(s, 'host')).toBe(2);
    s = reduce(s, { a: 'offer', gameId: G, kind: 'takeback' }, 'host').state;
    const r = reduce(s, { a: 'answer', gameId: G, kind: 'takeback', accept: true }, 'guest');
    expect(r.state.moves).toEqual([]);
    expect(r.state.note).toMatchObject({ kind: 'accepted', offer: 'takeback' });
  });

  it('resign', () => {
    const s = play(fresh('b'), ['e2e4']);
    const r = reduce(s, { a: 'resign', gameId: G }, 'host');
    expect(outcomeOf(r.state)).toEqual({ over: true, winner: 'w', reason: 'resign' });
    expect(r.state.score).toEqual({ host: 0, guest: 1 });
    expect(reduce(r.state, { a: 'resign', gameId: G }, 'guest').error).toBe('game-over');
  });

  it('rematch only after the game, swaps colors, keeps score', () => {
    let s = play(fresh(), ['e2e4']);
    expect(reduce(s, { a: 'offer', gameId: G, kind: 'rematch' }, 'host').error).toBe('game-not-over');
    s = reduce(s, { a: 'resign', gameId: G }, 'guest').state;
    s = reduce(s, { a: 'offer', gameId: G, kind: 'rematch' }, 'guest').state;
    const r = reduce(s, { a: 'answer', gameId: G, kind: 'rematch', accept: true }, 'host', { newGameId: () => 'g2' });
    expect(r.state).toMatchObject({ gameId: 'g2', gameNo: 2, hostColor: 'b', moves: [], ended: null, score: { host: 1, guest: 0 } });
  });
});

describe('mergeOnHello', () => {
  it('host wins by default; guest extension adopted only if legal and same game', () => {
    const host = play(fresh(), ['e2e4']);
    const guestAhead = play(host, ['e7e5']);
    expect(mergeOnHello(host, guestAhead).moves).toEqual(['e2e4', 'e7e5']);
    expect(mergeOnHello(host, { ...guestAhead, gameId: 'zzz' })).toBe(host);
    expect(mergeOnHello(host, { ...guestAhead, moves: ['d2d4', 'e7e5'] })).toBe(host);
    expect(mergeOnHello(host, { ...guestAhead, moves: ['e2e4', 'e7e5', 'g1f3'] }).moves).toEqual(['e2e4', 'e7e5']); // guest can't move host's pieces
    expect(mergeOnHello(guestAhead, host)).toBe(guestAhead); // shorter guest history ignored
    expect(mergeOnHello(host, { ...guestAhead, room: 'OTHER' })).toBe(host);
  });
  it('a host that lost its storage recovers the game from the guest', () => {
    const lost = newMatch({ room: 'ABCDE', hostColor: 'w', gameId: 'new' });
    const guest = play(fresh(), ['e2e4', 'e7e5']);
    const m = mergeOnHello(lost, guest);
    expect(m.moves).toEqual(['e2e4', 'e7e5']);
    expect(m.gameId).toBe(G);
  });
});
