// Family play: deterministic pairing ids, seat swapping, and the picker / home / lobby flow.
import { describe, expect, it } from 'vitest';
import { PEOPLE, isFamilyRoom, pairRoom, peerIdFor, personFromHash, playLink, sanitizeProfile } from '../src/family';
import { newMatch, outcomeOf, reduce, swapRoles, type MatchState } from '../src/protocol';
import { GuestSession, HostSession } from '../src/session';
import { pair } from './fake-transport';

describe('pair rooms', () => {
  const ids = PEOPLE.map((p) => p.id);
  it('is the same for both phones, whoever is "me"', () => {
    for (const a of ids) for (const b of ids) if (a !== b) expect(pairRoom(a, b)).toBe(pairRoom(b, a));
  });
  it('differs for every pair, and is a valid PeerJS id', () => {
    const rooms = new Set<string>();
    for (const a of ids) for (const b of ids) if (a < b) rooms.add(pairRoom(a, b));
    expect(rooms.size).toBe(6);
    for (const r of rooms) {
      expect(isFamilyRoom(r)).toBe(true);
      expect(peerIdFor(r, 'chessduo-v1-')).toMatch(/^chessduo-fam-v1-[0-9a-f]{20}$/);
    }
  });
  it('is stable (a changed salt or hash would strand phones on different ids)', () => {
    expect(pairRoom('dad', 'mom')).toBe('fam-' + pairRoom('mom', 'dad').slice(4));
    expect(pairRoom('dad', 'kid1')).toBe('fam-0ce44f47b650320ee375');
  });
  it('leaves code rooms on their 1.x peer id', () => {
    expect(peerIdFor('K7QXM', 'chessduo-v1-')).toBe('chessduo-v1-k7qxm');
  });
});

describe('profile and links', () => {
  it('has no real names built in and repairs bad data', () => {
    const d = sanitizeProfile(null);
    expect(d).toEqual({ me: '', names: { dad: 'Dad', mom: 'Mom', kid1: 'Kid 1', kid2: 'Kid 2' } });
    const p = sanitizeProfile({ me: 'nobody', names: { kid1: '  Sam\u0000 ', mom: '', dad: 5 } });
    expect(p.me).toBe('');
    expect(p.names).toEqual({ dad: 'Dad', mom: 'Mom', kid1: 'Sam', kid2: 'Kid 2' });
    expect(sanitizeProfile({ me: 'kid2' }).me).toBe('kid2');
  });
  it('#play links round-trip and ignore junk', () => {
    for (const p of PEOPLE) expect(personFromHash(playLink('https://x.test/chess-duo/', p.id).split('/chess-duo/')[1])).toBe(p.id);
    expect(personFromHash('#play=grandma')).toBeNull();
    expect(personFromHash('#join=K7QXM')).toBeNull();
    expect(personFromHash('')).toBeNull();
  });
});

describe('swapRoles', () => {
  const play = (st: MatchState, ucis: string[]): MatchState => {
    for (const u of ucis) {
      const turn = st.moves.length % 2 === 0 ? 'w' : 'b';
      const by = (turn === st.hostColor ? 'host' : 'guest') as 'host' | 'guest';
      const r = reduce(st, { a: 'move', gameId: st.gameId, ply: st.moves.length, uci: u }, by);
      expect(r.ok).toBe(true);
      st = r.state;
    }
    return st;
  };
  const base = () => {
    let st = newMatch({ room: 'fam-x', hostColor: 'w', hostName: 'Dad', guestName: 'Mom', hostPersona: 'dad', gameId: 'g1' });
    st = { ...st, score: { host: 2, guest: 0.5 } };
    return play(st, ['e2e4', 'e7e5']);
  };
  it('is its own inverse and keeps the game and the people', () => {
    const st = base();
    const sw = swapRoles(st);
    expect(swapRoles(sw)).toEqual(st);
    expect(sw.moves).toEqual(st.moves);
    expect(sw.hostColor).toBe('b');
    expect(sw.names).toEqual({ host: 'Mom', guest: 'Dad' });
    expect(sw.personas).toEqual({ host: '', guest: 'dad' });
    expect(sw.score).toEqual({ host: 0.5, guest: 2 });
  });
  it('whose turn it is does not change: the same person is still to move', () => {
    const st = base(); // white (host Dad) to move
    const sw = swapRoles(st);
    const toMove = (s: MatchState) => (s.moves.length % 2 === 0 ? 'w' : 'b') === s.hostColor ? s.names.host : s.names.guest;
    expect(toMove(sw)).toBe(toMove(st));
  });
  it('swaps a pending offer', () => {
    const r = reduce(base(), { a: 'offer', gameId: 'g1', kind: 'draw' }, 'host');
    expect(r.ok).toBe(true);
    expect(swapRoles(r.state).offer).toEqual({ kind: 'draw', by: 'guest' });
  });
  it('a phone that switches seats can carry on the same game with the other phone', () => {
    // Dad hosted and played two moves; Mom (guest) now hosts the same game and Dad rejoins as guest.
    const dadsGame = base();
    const [hl, gl] = pair();
    const momHost = new HostSession(swapRoles(dadsGame), { onState() {} });
    const dadGuest = new GuestSession(dadsGame.room, swapRoles(dadsGame), 'dad-phone', 'Dad', { onState() {} });
    hl.onMessage = (m) => momHost.receive(hl, m);
    gl.onMessage = (m) => dadGuest.receive(gl, m);
    momHost.attach(hl);
    dadGuest.attach(gl);
    expect(dadGuest.peerConnected).toBe(true);
    expect(dadGuest.state!.moves).toEqual(['e2e4', 'e7e5']);
    expect(dadGuest.state!.names).toEqual({ host: 'Mom', guest: 'Dad' });
    // White (Dad) moves next; as guest he can.
    expect(dadGuest.act({ a: 'move', gameId: 'g1', ply: 2, uci: 'g1f3' })).toBe(true);
    expect(momHost.state.moves).toHaveLength(3);
    expect(outcomeOf(momHost.state).over).toBe(false);
  });
});
