// @vitest-environment happy-dom
// Chat persistence: the transcript is per room, survives a reload, and goes away with the saved game.
import { beforeEach, describe, expect, it } from 'vitest';
import { store } from '../src/storage';
import { newMatch } from '../src/protocol';

beforeEach(() => localStorage.clear());

describe('saved chat', () => {
  it('round-trips for the same room only', () => {
    store.saveChat({ room: 'ABCDE', lines: [{ from: 'host', text: 'hi', at: 1 }, { from: 'guest', text: 'yo', at: 2 }], unread: 1 });
    expect(store.chat('ABCDE')).toEqual({ room: 'ABCDE', lines: [{ from: 'host', text: 'hi', at: 1 }, { from: 'guest', text: 'yo', at: 2 }], unread: 1 });
    expect(store.chat('ZZZZZ')).toEqual({ room: 'ZZZZZ', lines: [], unread: 0 });
  });
  it('is dropped when the saved game is dropped (new game / leave)', () => {
    const st = newMatch({ room: 'ABCDE', hostColor: 'w' });
    store.saveOnline({ role: 'host', room: 'ABCDE', state: st, savedAt: 1 });
    store.saveChat({ room: 'ABCDE', lines: [{ from: 'host', text: 'hi', at: 1 }], unread: 0 });
    store.saveOnline({ role: 'host', room: 'ABCDE', state: st, savedAt: 2 }); // a normal state save keeps it
    expect(store.chat('ABCDE').lines).toHaveLength(1);
    store.saveOnline(null);
    expect(store.chat('ABCDE').lines).toHaveLength(0);
  });
  it('survives corrupt data and clamps unread', () => {
    localStorage.setItem('chessduo.chat.v1', '{not json');
    expect(store.chat('ABCDE').lines).toEqual([]);
    localStorage.setItem('chessduo.chat.v1', JSON.stringify({ room: 'ABCDE', lines: [{ from: 'x', text: 'bad', at: 1 }, { from: 'guest', text: 'ok', at: 2 }], unread: 99 }));
    expect(store.chat('ABCDE')).toEqual({ room: 'ABCDE', lines: [{ from: 'guest', text: 'ok', at: 2 }], unread: 1 });
  });
});
