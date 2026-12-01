import { describe, expect, it } from 'vitest';
import {
  afterDialTimeout, DIRECT_DIAL_MS, fallbackIceServers, iceServers, MSG_DIRECT_FAIL, MSG_RELAY_FAIL, MSG_STILL_TRYING,
} from '../src/transport';
import { celebrationKind, newMatch } from '../src/protocol';

/** Frozen 1.0.2 default ICE list. Changing this array means changing the Android↔iPhone success path. */
const ICE_1_0_2 = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: ['turn:freeturn.net:3478', 'turns:freeturn.net:5349'], username: 'free', credential: 'free' },
];

describe('1.0.2 direct ICE path is unchanged', () => {
  it('iceServers() with no custom TURN is identical to 1.0.2', () => {
    expect(iceServers()).toEqual(ICE_1_0_2);
    expect(iceServers({})).toEqual(ICE_1_0_2);
    expect(DIRECT_DIAL_MS).toBe(15000);
  });
  it('fallback servers are a strict superset and are not used on the first attempt', () => {
    const fb = fallbackIceServers();
    expect(fb.slice(0, ICE_1_0_2.length)).toEqual(ICE_1_0_2);
    expect(fb.length).toBeGreaterThan(ICE_1_0_2.length);
    expect(JSON.stringify(fb)).toContain('turn.evan-brass.net:443?transport=tcp');
  });
  it('a failed first guest dial is the only thing that switches to relay', () => {
    expect(afterDialTimeout({ role: 'join', iceMode: 'direct' })).toEqual({
      nextMode: 'relay', usedFallback: true, recutPeer: true, waitMs: 400, message: MSG_DIRECT_FAIL,
    });
    expect(afterDialTimeout({ role: 'join', iceMode: 'relay' }).message).toBe(MSG_RELAY_FAIL);
    // Host never falls back (would change the listening Peer that an iPhone is already talking to)
    expect(afterDialTimeout({ role: 'host', iceMode: 'direct' })).toEqual({
      nextMode: 'direct', usedFallback: false, recutPeer: false, waitMs: 0, message: MSG_STILL_TRYING,
    });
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
