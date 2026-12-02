// Chat (1.2.0): sanitizing, rate limit, taunts, wire format, and two-peer delivery.
import { describe, expect, it } from 'vitest';
import { CHAT_MAX, ChatLimiter, isMsg, newMatch, sanitizeChat, taunts } from '../src/protocol';
import { GuestSession, HostSession, LocalSession } from '../src/session';
import { pair } from './fake-transport';

describe('sanitizeChat', () => {
  it('trims, flattens whitespace and strips control / bidi characters', () => {
    expect(sanitizeChat('  hi\u0000 there\n\tfriend\u202e  ')).toBe('hi there friend');
    expect(sanitizeChat('\u200bboo\u0007')).toBe('boo');
  });
  it('caps at 140 characters without splitting an emoji', () => {
    const out = sanitizeChat('😂'.repeat(300));
    expect(Array.from(out).length).toBe(CHAT_MAX);
    expect(out.endsWith('😂')).toBe(true);
    expect(sanitizeChat('a'.repeat(500)).length).toBe(CHAT_MAX);
  });
  it('rejects non-strings and blanks', () => {
    for (const x of [undefined, null, 5, {}, [], '', '   ', '\n\u0000']) expect(sanitizeChat(x)).toBe('');
  });
  it('keeps normal text, punctuation and emoji', () => {
    expect(sanitizeChat("Nice try, kid 😎 <b>&'\"")).toBe("Nice try, kid 😎 <b>&'\"");
  });
});

describe('ChatLimiter', () => {
  it('allows 8 per 10s and enforces a small gap', () => {
    const l = new ChatLimiter();
    expect(l.allow(1000)).toBe(true);
    expect(l.allow(1100)).toBe(false); // too fast
    for (let i = 1; i < 8; i++) expect(l.allow(1000 + i * 300)).toBe(true);
    expect(l.allow(1000 + 8 * 300)).toBe(false); // 9th inside the window
    expect(l.allow(1000 + 10_500)).toBe(true); // window slid
  });
});

describe('taunts', () => {
  it('gives six, with the nice-try line following who you are playing', () => {
    expect(taunts('kid')).toHaveLength(6);
    expect(taunts('kid')).toContain('Nice try, kid 😎');
    expect(taunts('dad')).toContain('Nice try, old man 😎');
    expect(taunts('')).toContain('Nice try 😎'); // e.g. Mom
    for (const p of ['dad', 'kid', ''] as const) for (const t of taunts(p)) expect(sanitizeChat(t)).toBe(t);
  });
});

describe('wire format', () => {
  it('isMsg accepts chat and still rejects unknown types', () => {
    expect(isMsg({ t: 'chat', text: 'hi' })).toBe(true);
    expect(isMsg({ t: 'shout', text: 'hi' })).toBe(false);
  });
});

function duo(auto = true) {
  const got = { host: [] as string[], guest: [] as string[] };
  const host = new HostSession(newMatch({ room: 'ROOMX', hostColor: 'w', hostName: 'Dad', gameId: 'g1' }), { onState() {}, onChat: (t) => got.host.push(t) });
  const guest = new GuestSession('ROOMX', null, 'phone-2', 'Sam', { onState() {}, onChat: (t) => got.guest.push(t) });
  const [hl, gl] = pair(auto);
  hl.onMessage = (m) => host.receive(hl, m);
  gl.onMessage = (m) => guest.receive(gl, m);
  hl.onClose = () => host.detach(hl);
  gl.onClose = () => guest.detach(gl);
  host.attach(hl);
  guest.attach(gl);
  return { host, guest, hl, gl, got };
}

describe('chat between two phones', () => {
  it('delivers both ways with sanitized text', () => {
    const { host, guest, got } = duo();
    expect(host.chat('  hello\nkid ')).toEqual({ ok: true, text: 'hello kid' });
    expect(got.guest).toEqual(['hello kid']);
    expect(guest.chat('Nice try, old man 😎')).toEqual({ ok: true, text: 'Nice try, old man 😎' });
    expect(got.host).toEqual(['Nice try, old man 😎']);
  });

  it('refuses blanks and a disconnected peer without sending anything', () => {
    const { host, guest, hl, got } = duo();
    expect(host.chat('   ')).toEqual({ ok: false, reason: 'empty' });
    hl.close();
    expect(host.chat('hi')).toEqual({ ok: false, reason: 'offline' });
    expect(guest.chat('hi')).toEqual({ ok: false, reason: 'offline' });
    expect(got.guest).toEqual([]);
  });

  it('rate-limits the sender, and also the receiver against a hostile peer', () => {
    const { host, hl, gl, got } = duo();
    expect(host.chat('one')).toMatchObject({ ok: true });
    expect(host.chat('two')).toEqual({ ok: false, reason: 'limited' }); // same instant: too fast
    // A modified peer that skips the sender limit: the receiver still drops the flood.
    for (let i = 0; i < 40; i++) gl.send({ t: 'chat', text: 'spam ' + i });
    expect(got.host.length).toBeLessThanOrEqual(8);
    void hl;
  });

  it('ignores malformed chat and chat from a stale link', () => {
    const { host, guest, gl, got } = duo();
    gl.send({ t: 'chat', text: 123 as unknown as string });
    gl.send({ t: 'chat', text: '\u0000\u0001' });
    expect(got.host).toEqual([]);
    // an unrelated link (e.g. a third device) can't inject chat into the host
    const [x, y] = pair();
    host.receive(y, { t: 'chat', text: 'intruder' });
    expect(got.host).toEqual([]);
    void guest; void x;
  });

  it('is not available in pass-and-play', () => {
    const l = new LocalSession(newMatch({ room: '', hostColor: 'w' }), { onState() {} });
    expect(l.chat()).toEqual({ ok: false, reason: 'offline' });
  });

  it('chat does not touch the game state', () => {
    const { host, guest } = duo();
    const before = JSON.stringify(host.state);
    host.chat('hello');
    guest.chat('yo');
    expect(JSON.stringify(host.state)).toBe(before);
  });
});
