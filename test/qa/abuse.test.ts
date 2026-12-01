import { describe, it, expect } from 'vitest';
import { HostSession } from '../../src/session';
import { newMatch, mergeOnHello, PROTO } from '../../src/protocol';
const mkLink = () => { const sent: any[] = []; return { sent, open: true, send: (m: any) => sent.push(m), close() {} }; };
const host = () => { const states: any[] = []; const h = new HostSession(newMatch({ room: 'ABCDE', hostColor: 'w', hostName: 'Dad' }), { onState: (s) => states.push(s) }); return { h, states }; };
const hello = (h: HostSession, link: any, state: any = null) => h.receive(link, { t: 'hello', proto: PROTO, room: 'ABCDE', clientId: 'c1', name: 'Sam', state });
describe('guest abuse', () => {
  it('unknown action type does not throw on host', () => {
    const { h } = host(); const l = mkLink(); hello(h, l);
    expect(() => h.receive(l, { t: 'act', act: { a: 'bogus', gameId: h.state.gameId } })).not.toThrow();
  });
  it('act with no act field does not throw', () => {
    const { h } = host(); const l = mkLink(); hello(h, l);
    expect(() => h.receive(l, { t: 'act' })).not.toThrow();
  });
  it('offer with invalid kind is rejected', () => {
    const { h } = host(); const l = mkLink(); hello(h, l);
    h.receive(l, { t: 'act', act: { a: 'offer', gameId: h.state.gameId, kind: 'pwn' } });
    expect(h.state.offer).toBeNull();
  });
  it('name must be a string, not an object', () => {
    const { h } = host(); const l = mkLink(); hello(h, l);
    h.receive(l, { t: 'act', act: { a: 'name', name: { toString: 1 } } });
    expect(typeof h.state.names.guest).toBe('string');
  });
  it('hello with non-string name does not throw', () => {
    const { h } = host(); const l = mkLink();
    expect(() => h.receive(l, { t: 'hello', proto: PROTO, room: 'ABCDE', clientId: 'c1', name: 12345, state: null })).not.toThrow();
  });
  it('guest cannot forge score/ended when host storage is fresh', () => {
    const fresh = newMatch({ room: 'ABCDE', hostColor: 'w' });
    const forged = { ...fresh, gameId: 'x', rev: 5, score: { host: 0, guest: 99 }, ended: { reason: 'resign', winner: 'b' }, hostColor: 'b' as const };
    const m = mergeOnHello(fresh, forged as any);
    expect(m.score.guest).toBe(0);
  });
  it('guest cannot move host pieces via hello extension', () => {
    const st = newMatch({ room: 'ABCDE', hostColor: 'w' });
    const m = mergeOnHello({ ...st, rev: 1 }, { ...st, rev: 1, moves: ['e2e4'] } as any);
    expect(m.moves).toEqual([]);
  });
});

// ---- additional hardening tests (1.0.1) ----
import { reduce, isAction, isMatchState, sanitizeName } from '../../src/protocol';
describe('action validation', () => {
  const st = newMatch({ room: 'ABCDE', hostColor: 'w', gameId: 'g' });
  it('rejects bad field types without throwing', () => {
    const bad: unknown[] = [
      null, 42, 'move', {}, { a: 'move', gameId: 'g', ply: '0', uci: 'e2e4' }, { a: 'move', gameId: 'g', ply: -1, uci: 'e2e4' },
      { a: 'move', gameId: 'g', ply: 0, uci: 12 }, { a: 'move', gameId: 7, ply: 0, uci: 'e2e4' },
      { a: 'answer', gameId: 'g', kind: 'draw', accept: 'yes' }, { a: 'cancel', gameId: 'g', kind: 'pwn' }, { a: 'resign' },
      { a: '__proto__' }, { a: 'name' },
    ];
    for (const b of bad) {
      expect(isAction(b)).toBe(false);
      const r = reduce(st, b as any, 'guest');
      expect(r.ok).toBe(false);
      expect(r.error).toBe('bad-action');
      expect(r.state).toBe(st);
    }
  });
  it('host still answers with the authoritative state after junk', () => {
    const { h } = host(); const l = mkLink(); hello(h, l);
    const before = l.sent.length;
    h.receive(l, { t: 'act', act: { a: 'offer', gameId: h.state.gameId, kind: 'pwn' } });
    expect(l.sent.length).toBe(before + 1);
    expect(l.sent.at(-1).t).toBe('state');
    // draw offers still work afterwards
    h.receive(l, { t: 'act', act: { a: 'move', gameId: h.state.gameId, ply: 0, uci: 'e2e4' } }); // not guest's turn: rejected
    h.act({ a: 'move', gameId: h.state.gameId, ply: 0, uci: 'e2e4' });
    h.receive(l, { t: 'act', act: { a: 'offer', gameId: h.state.gameId, kind: 'draw' } });
    expect(h.state.offer).toEqual({ kind: 'draw', by: 'guest' });
  });
  it('names are sanitized and length-limited', () => {
    expect(sanitizeName({})).toBe('');
    expect(sanitizeName(12345)).toBe('');
    expect(sanitizeName('  Sam\u0000\u001b  ')).toBe('Sam');
    expect(sanitizeName('x'.repeat(50))).toHaveLength(20);
    const { h } = host(); const l = mkLink();
    h.receive(l, { t: 'hello', proto: PROTO, room: 'ABCDE', clientId: 'c1', name: 'y'.repeat(99), state: null });
    expect(h.state.names.guest).toHaveLength(20);
  });
  it('rev-0 recovery keeps host colors/names/score and re-validates moves', () => {
    const fresh = newMatch({ room: 'ABCDE', hostColor: 'w', hostName: 'Dad', gameId: 'new' });
    const guest = { ...newMatch({ room: 'ABCDE', hostColor: 'b', hostName: 'Evil', gameId: 'old' }), rev: 3, moves: ['e2e4', 'e7e5'], score: { host: 0, guest: 9 } };
    const m = mergeOnHello(fresh, guest as any);
    expect(m.moves).toEqual(['e2e4', 'e7e5']);
    expect(m.gameId).toBe('old');
    expect(m.hostColor).toBe('w');
    expect(m.names.host).toBe('Dad');
    expect(m.score).toEqual({ host: 0, guest: 0 });
    expect(mergeOnHello(fresh, { ...guest, moves: ['e2e4', 'e2e4'] } as any)).toBe(fresh);
  });
  it('incoming states with bad shapes are rejected', () => {
    const ok = newMatch({ room: 'ABCDE', hostColor: 'w' });
    expect(isMatchState(ok)).toBe(true);
    expect(isMatchState({ ...ok, names: { host: {}, guest: '' } })).toBe(false);
    expect(isMatchState({ ...ok, offer: { kind: 'pwn', by: 'guest' } })).toBe(false);
    expect(isMatchState({ ...ok, ended: { reason: 'boom', winner: 'w' } })).toBe(false);
    expect(isMatchState({ ...ok, score: null })).toBe(false);
  });
});
