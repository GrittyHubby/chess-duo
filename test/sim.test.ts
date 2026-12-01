// Two simulated phones talking through an in-memory transport.
import { describe, expect, it } from 'vitest';
import { GuestSession, HostSession, LocalSession } from '../src/session';
import { newMatch, outcomeOf, type MatchState } from '../src/protocol';
import { pair, type FakeLink } from './fake-transport';

function setup(hostColor: 'w' | 'b' = 'w') {
  const log = { host: [] as MatchState[], guest: [] as MatchState[], emotes: [] as string[], errors: [] as string[], rejects: [] as string[] };
  let n = 1;
  const host = new HostSession(newMatch({ room: 'ROOMX', hostColor, hostName: 'Dad', gameId: 'game1' }), {
    onState: (s) => log.host.push(s),
    onEmote: (e) => log.emotes.push('host<-' + e),
  }, () => 'game' + ++n);
  const guest = new GuestSession('ROOMX', null, 'phone-2', 'Sam', {
    onState: (s) => log.guest.push(s),
    onEmote: (e) => log.emotes.push('guest<-' + e),
    onError: (c) => log.errors.push(c),
    onReject: (r) => log.rejects.push(r),
  });
  return { host, guest, log };
}

function connect(host: HostSession, guest: GuestSession, auto = true): [FakeLink, FakeLink] {
  const [hl, gl] = pair(auto);
  hl.onMessage = (m) => host.receive(hl, m);
  gl.onMessage = (m) => guest.receive(gl, m);
  hl.onClose = () => host.detach(hl);
  gl.onClose = () => guest.detach(gl);
  host.attach(hl);
  guest.attach(gl);
  return [hl, gl];
}

const g = (s: { state: MatchState | null }) => s.state!;
function move(sess: HostSession | GuestSession, uci: string) {
  const st = g(sess);
  return sess.act({ a: 'move', gameId: st.gameId, ply: st.moves.length, uci });
}

describe('two-peer sync', () => {
  it('join, sync names, play to checkmate', () => {
    const { host, guest } = setup('b'); // guest is white
    connect(host, guest);
    expect(guest.peerConnected).toBe(true);
    expect(g(guest).names).toEqual({ host: 'Dad', guest: 'Sam' });
    expect(move(host, 'e2e4')).toBe(false); // host is black: not its turn
    for (const [who, u] of [[guest, 'e2e4'], [host, 'e7e5'], [guest, 'f1c4'], [host, 'b8c6'], [guest, 'd1h5'], [host, 'g8f6'], [guest, 'h5f7']] as const)
      expect(move(who, u)).toBe(true);
    expect(g(host)).toEqual(g(guest));
    expect(outcomeOf(g(host))).toMatchObject({ over: true, winner: 'w', reason: 'checkmate' });
    expect(g(host).score).toEqual({ host: 0, guest: 1 });
  });

  it('draw offer declined then accepted', () => {
    const { host, guest } = setup();
    connect(host, guest);
    move(host, 'e2e4');
    guest.act({ a: 'offer', gameId: 'game1', kind: 'draw' });
    expect(g(host).offer).toEqual({ kind: 'draw', by: 'guest' });
    host.act({ a: 'answer', gameId: 'game1', kind: 'draw', accept: false });
    expect(g(guest).offer).toBeNull();
    expect(g(guest).note).toMatchObject({ kind: 'declined', by: 'host' });
    host.act({ a: 'offer', gameId: 'game1', kind: 'draw' });
    guest.act({ a: 'answer', gameId: 'game1', kind: 'draw', accept: true });
    expect(outcomeOf(g(host))).toMatchObject({ reason: 'agreement' });
    expect(g(guest)).toEqual(g(host));
  });

  it('takeback request approved by the opponent', () => {
    const { host, guest } = setup();
    connect(host, guest);
    move(host, 'e2e4');
    move(guest, 'e7e5');
    move(host, 'd1h5'); // oops
    host.act({ a: 'offer', gameId: 'game1', kind: 'takeback' });
    expect(g(guest).offer).toEqual({ kind: 'takeback', by: 'host' });
    guest.act({ a: 'answer', gameId: 'game1', kind: 'takeback', accept: true });
    expect(g(host).moves).toEqual(['e2e4', 'e7e5']);
    expect(g(guest).moves).toEqual(['e2e4', 'e7e5']);
  });

  it('resign then rematch swaps colors on both phones', () => {
    const { host, guest } = setup('w');
    connect(host, guest);
    move(host, 'e2e4');
    guest.act({ a: 'resign', gameId: 'game1' });
    expect(outcomeOf(g(host))).toMatchObject({ winner: 'w', reason: 'resign' });
    guest.act({ a: 'offer', gameId: 'game1', kind: 'rematch' });
    host.act({ a: 'answer', gameId: 'game1', kind: 'rematch', accept: true });
    expect(g(guest)).toMatchObject({ gameId: 'game2', gameNo: 2, hostColor: 'b', moves: [], score: { host: 1, guest: 0 } });
    expect(move(guest, 'd2d4')).toBe(true); // guest now plays white
    expect(g(host).moves).toEqual(['d2d4']);
  });

  it('guest move made during a drop is reconciled on reconnect', () => {
    const { host, guest } = setup();
    const [hl] = connect(host, guest);
    move(host, 'e2e4');
    hl.close();
    expect(guest.peerConnected).toBe(false);
    expect(host.peerConnected).toBe(false);
    expect(move(guest, 'c7c5')).toBe(true); // optimistic, queued in local state
    guest.act({ a: 'offer', gameId: 'game1', kind: 'draw' }); // queued in outbox
    expect(g(host).moves).toEqual(['e2e4']);
    connect(host, guest);
    expect(g(host).moves).toEqual(['e2e4', 'c7c5']);
    expect(g(host).offer).toEqual({ kind: 'draw', by: 'guest' });
    expect(g(guest)).toEqual(g(host));
  });

  it('host moves during the drop reach the guest on reconnect', () => {
    const { host, guest } = setup();
    const [hl] = connect(host, guest);
    hl.close();
    move(host, 'e2e4');
    connect(host, guest);
    expect(g(guest).moves).toEqual(['e2e4']);
  });

  it('host that reloaded with no storage recovers the game from the guest', () => {
    const { host, guest } = setup();
    const [hl] = connect(host, guest);
    move(host, 'e2e4');
    move(guest, 'e7e5');
    hl.close();
    const reborn = new HostSession(newMatch({ room: 'ROOMX', hostColor: 'w', gameId: 'fresh' }), { onState: () => {} });
    connect(reborn, guest);
    expect(reborn.state.moves).toEqual(['e2e4', 'e7e5']);
    expect(reborn.state.gameId).toBe('game1');
  });

  it('optimistic illegal/raced guest move is snapped back by the host', () => {
    const { host, guest } = setup();
    const [, gl] = connect(host, guest, false); // manual delivery to create a race
    const hl = gl.peer;
    hl.deliver(); // host gets hello
    gl.deliver(); // guest gets state
    move(host, 'e2e4'); // state sent, not yet delivered to guest
    // Guest still thinks it's white's turn → its local reducer refuses
    expect(move(guest, 'e7e5')).toBe(false);
    gl.deliver();
    expect(move(guest, 'e7e5')).toBe(true);
    // Simulate a forged/out-of-date act arriving at the host
    hl.onMessage({ t: 'act', act: { a: 'move', gameId: 'game1', ply: 1, uci: 'e7e5' } });
    hl.onMessage({ t: 'act', act: { a: 'move', gameId: 'game1', ply: 1, uci: 'd7d5' } }); // duplicate ply → rejected
    expect(host.state.moves).toEqual(['e2e4', 'e7e5']);
    gl.deliver();
    expect(g(guest).moves).toEqual(['e2e4', 'e7e5']);
  });

  it('a third device is refused while the guest is connected; protocol mismatch reported', () => {
    const { host, guest } = setup();
    connect(host, guest);
    const intruder = new GuestSession('ROOMX', null, 'phone-3', 'X', { onState: () => {}, onError: (c) => errs.push(c) });
    const errs: string[] = [];
    connect(host, intruder);
    expect(errs).toEqual(['busy']);
    expect(host.guestClientId).toBe('phone-2');
    const [hl] = pair();
    const got: unknown[] = [];
    hl.peer.onMessage = (m) => got.push(m);
    host.receive(hl, { t: 'hello', proto: 99, room: 'ROOMX', clientId: 'q', name: '', state: null });
    expect(got[0]).toMatchObject({ t: 'error', code: 'proto' });
  });

  it('emotes and ping/pong', () => {
    const { host, guest, log } = setup();
    const [hl, gl] = connect(host, guest);
    host.emote('🔥');
    guest.emote('GG');
    expect(log.emotes).toEqual(['guest<-🔥', 'host<-GG']);
    const before = gl.sent.length;
    hl.send({ t: 'ping', ts: 5 });
    expect(gl.sent.slice(before)).toEqual([{ t: 'pong', ts: 5 }]);
  });

  it('garbage on the wire is ignored', () => {
    const { host, guest } = setup();
    const [hl, gl] = connect(host, guest);
    host.receive(hl, null);
    host.receive(hl, { t: 'nope' });
    guest.receive(gl, { t: 'state', state: { v: 1, gameId: 'x', rev: 1, hostColor: 'w', moves: ['e2e5'] } });
    expect(g(guest).gameId).toBe('game1');
  });
});

describe('pass-and-play', () => {
  it('side to move acts; offers answered by the other side', () => {
    let last: MatchState | null = null;
    const s = new LocalSession(newMatch({ room: '', hostColor: 'w' }), { onState: (st) => (last = st) });
    const id = s.state.gameId;
    expect(s.act({ a: 'move', gameId: id, ply: 0, uci: 'e2e4' })).toBe(true);
    expect(s.act({ a: 'move', gameId: id, ply: 1, uci: 'e2e4' })).toBe(false);
    s.act({ a: 'move', gameId: id, ply: 1, uci: 'e7e5' });
    s.act({ a: 'offer', gameId: id, kind: 'takeback' }, 'guest');
    s.act({ a: 'answer', gameId: id, kind: 'takeback', accept: true }, 'host');
    expect(last!.moves).toEqual(['e2e4']);
  });
});
