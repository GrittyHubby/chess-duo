import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  afterDialTimeout, DIRECT_DIAL_MS, RELAY_DIAL_MS, fallbackIceServers, iceServers, loadRemoteIce, MSG_DIRECT_FAIL, MSG_RELAY_FAIL,
  MSG_STILL_TRYING, remoteIceReady,
} from '../src/transport';
import { REMOTE_ICE_URL, STATIC_TURN } from '../src/turn-config';
import { celebrationKind, newMatch } from '../src/protocol';

const flat = (l: RTCIceServer[]) => l.flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]));

describe('relay configuration (1.2.1)', () => {
  it('always carries STUN plus TURN over UDP, TCP and TLS on 443 — in the very first attempt', () => {
    const urls = flat(iceServers());
    expect(urls.some((u) => u.startsWith('stun:'))).toBe(true);
    expect(urls.some((u) => /^turn:[^?]*$/.test(u))).toBe(true); // UDP
    expect(urls.some((u) => /^turn:.*transport=tcp/.test(u))).toBe(true);
    expect(urls.some((u) => /^turns:.*:443\?transport=tcp/.test(u))).toBe(true);
    expect(iceServers().some((s) => s.username && s.credential)).toBe(true);
  });
  it('no longer references the dead freeturn.net relay', () => {
    expect(JSON.stringify(iceServers())).not.toContain('freeturn');
    expect(JSON.stringify(STATIC_TURN)).not.toContain('freeturn');
  });
  it('relay-only retry uses the same servers; a custom TURN from Settings is added', () => {
    expect(fallbackIceServers()).toEqual(iceServers());
    const custom = iceServers({ turnUrl: 'turn:a.example:3478, turns:a.example:443', turnUser: 'u', turnPass: 'p' });
    expect(flat(custom)).toContain('turns:a.example:443');
    expect(custom.length).toBe(iceServers().length + 1);
  });
  it('first dial is 15s; a failed first dial retries relay-only and says so', () => {
    expect(DIRECT_DIAL_MS).toBe(15000);
    expect(RELAY_DIAL_MS).toBeGreaterThan(DIRECT_DIAL_MS);
    expect(MSG_DIRECT_FAIL).toBe('Connecting via relay…');
    expect(afterDialTimeout({ role: 'join', iceMode: 'direct' })).toEqual({
      nextMode: 'relay', usedFallback: true, recutPeer: true, waitMs: 400, message: MSG_DIRECT_FAIL,
    });
    // relay-only keeps retrying with a fresh Peer (fresh ICE gathering) instead of giving up
    expect(afterDialTimeout({ role: 'join', iceMode: 'relay' })).toEqual({
      nextMode: 'relay', usedFallback: true, recutPeer: true, waitMs: 3000, message: MSG_RELAY_FAIL,
    });
    // host never changes its listening Peer
    expect(afterDialTimeout({ role: 'host', iceMode: 'direct' })).toEqual({
      nextMode: 'direct', usedFallback: false, recutPeer: false, waitMs: 0, message: MSG_STILL_TRYING,
    });
  });
});

describe('optional managed relay (REMOTE_ICE_URL)', () => {
  afterEach(() => vi.restoreAllMocks());
  it('ships disabled and is instantly ready', () => {
    expect(REMOTE_ICE_URL).toBe('');
    expect(remoteIceReady()).toBe(true);
    expect(remoteIceReady('https://x.example/api')).toBe(false);
  });
  it('merges fetched servers ahead of the static ones, and survives a failed fetch', async () => {
    await loadRemoteIce('https://x.example/fail', (async () => {
      throw new Error('offline');
    }) as any);
    expect(remoteIceReady('https://x.example/fail')).toBe(true); // tried once: proceed with static relays
    expect(JSON.stringify(iceServers())).not.toContain('metered.example');
    const ok = (async () => ({ ok: true, json: async () => [{ urls: 'turns:metered.example:443', username: 'a', credential: 'b' }] })) as any;
    await loadRemoteIce('https://x.example/ok', ok);
    const l = iceServers();
    expect(flat(l)).toContain('turns:metered.example:443');
    expect(flat(l)).toContain('turns:turn.evan-brass.net:443?transport=tcp');
  });
});

describe('celebration roles', () => {
  it('plays Dad or Kid only when the winner has a unique role', () => {
    const st = newMatch({ room: 'A', hostColor: 'w', hostPersona: 'dad', guestPersona: 'kid' });
    expect(celebrationKind(st, 'w')).toBe('dad');
    expect(celebrationKind(st, 'b')).toBe('kid');
    expect(celebrationKind(st, null)).toBe('generic');
    const same = newMatch({ room: 'A', hostColor: 'w', hostPersona: 'dad', guestPersona: 'dad' });
    expect(celebrationKind(same, 'w')).toBe('generic');
    const unknown = newMatch({ room: 'A', hostColor: 'w' });
    expect(celebrationKind(unknown, 'w')).toBe('generic');
  });
});
