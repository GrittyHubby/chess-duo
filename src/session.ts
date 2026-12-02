// Host / guest / local sessions on top of the pure reducer. Transport-agnostic:
// anything that can deliver ordered JSON messages implements `Link`.
import {
  ChatLimiter, sanitizeChat, PROTO, isAction, isMatchState, isMsg, sanitizeName, sanitizePersona, normalizeMatch, mergeOnHello, newId, reduce, roleOf,
  type Action, type MatchState, type Msg, type Persona, type Role,
} from './protocol';
import { replay } from './game';

export interface Link {
  send(m: Msg): void;
  close(): void;
  readonly open: boolean;
}

export interface SessionEvents {
  /** Called whenever the visible state changes. `local` = caused by this device. */
  onState(st: MatchState, local: boolean): void;
  onEmote?(e: string): void;
  /** A sanitized, rate-limited chat message from the other phone. */
  onChat?(text: string): void;
  onPeer?(connected: boolean): void;
  onReject?(reason: string): void;
  onError?(code: string, message: string): void;
}

export type ChatResult = { ok: true; text: string } | { ok: false; reason: 'empty' | 'offline' | 'limited' };

export interface Session {
  readonly role: Role | 'local';
  state: MatchState | null;
  act(a: Action, by?: Role): boolean;
  emote(e: string): void;
  chat(text: string): ChatResult;
  readonly peerConnected: boolean;
}

export class HostSession implements Session {
  readonly role = 'host' as const;
  link: Link | null = null;
  guestClientId: string | null = null;
  private inLimit = new ChatLimiter();
  private outLimit = new ChatLimiter();
  constructor(public state: MatchState, private ev: SessionEvents, private newGameId: () => string = () => newId()) {}

  get peerConnected() {
    return !!this.link?.open;
  }

  /** A new data connection arrived. It only becomes "the guest" after a valid hello. */
  attach(_link: Link) {}

  receive(link: Link, raw: unknown) {
    if (!isMsg(raw)) return;
    const m = raw;
    switch (m.t) {
      case 'hello': {
        if (m.proto !== PROTO) {
          link.send({ t: 'error', code: 'proto', message: 'Please refresh: the two phones run different versions.' });
          return;
        }
        if (m.room !== this.state.room) {
          link.send({ t: 'error', code: 'room', message: 'That room code belongs to another game.' });
          return;
        }
        // Another device may only take the seat if the current guest is gone.
        if (this.link && this.link !== link && this.link.open && (typeof m.clientId !== 'string' || this.guestClientId !== m.clientId)) {
          link.send({ t: 'error', code: 'busy', message: 'This game already has two players.' });
          return;
        }
        if (this.link && this.link !== link) this.link.close();
        this.link = link;
        this.guestClientId = typeof m.clientId === 'string' ? m.clientId.slice(0, 40) : null;
        let st = normalizeMatch(mergeOnHello(this.state, isMatchState(m.state) ? m.state : null));
        const name = sanitizeName(m.name);
        const persona = sanitizePersona(m.persona);
        let next = st;
        if (name && st.names.guest !== name) next = { ...next, names: { ...next.names, guest: name } };
        if (persona && st.personas.guest !== persona) next = { ...next, personas: { ...next.personas, guest: persona } };
        if (next !== st) next = { ...next, rev: st.rev + 1 };
        st = next;
        const changed = st !== this.state;
        this.state = st;
        link.send({ t: 'state', state: st });
        this.ev.onPeer?.(true);
        if (changed) this.ev.onState(st, false);
        return;
      }
      case 'act': {
        if (link !== this.link) return;
        if (!isAction(m.act)) {
          link.send({ t: 'state', state: this.state });
          return;
        }
        const r = reduce(this.state, m.act, 'guest', { newGameId: this.newGameId });
        if (r.ok && r.state !== this.state) {
          this.state = r.state;
          this.ev.onState(r.state, false);
        }
        // Always answer with the authoritative state so a rejected optimistic move snaps back.
        link.send({ t: 'state', state: this.state });
        return;
      }
      case 'emote':
        if (link === this.link) this.ev.onEmote?.(String(m.e).slice(0, 4));
        return;
      case 'chat': {
        if (link !== this.link || !this.inLimit.allow()) return;
        const text = sanitizeChat(m.text);
        if (text) this.ev.onChat?.(text);
        return;
      }
      case 'ping':
        link.send({ t: 'pong', ts: m.ts });
        return;
    }
  }

  detach(link: Link) {
    if (link === this.link) {
      this.link = null;
      this.ev.onPeer?.(false);
    }
  }

  act(a: Action): boolean {
    const r = reduce(this.state, a, 'host', { newGameId: this.newGameId });
    if (!r.ok) {
      this.ev.onReject?.(r.error ?? 'rejected');
      return false;
    }
    if (r.state === this.state) return true;
    this.state = r.state;
    this.ev.onState(r.state, true);
    this.broadcast();
    return true;
  }

  broadcast() {
    if (this.link?.open) this.link.send({ t: 'state', state: this.state });
  }

  emote(e: string) {
    if (this.link?.open) this.link.send({ t: 'emote', e });
  }

  chat(raw: string): ChatResult {
    const text = sanitizeChat(raw);
    if (!text) return { ok: false, reason: 'empty' };
    if (!this.link?.open) return { ok: false, reason: 'offline' };
    if (!this.outLimit.allow()) return { ok: false, reason: 'limited' };
    this.link.send({ t: 'chat', text });
    return { ok: true, text };
  }
}

export class GuestSession implements Session {
  readonly role = 'guest' as const;
  link: Link | null = null;
  synced = false;
  outbox: Action[] = [];
  private inLimit = new ChatLimiter();
  private outLimit = new ChatLimiter();
  constructor(
    public room: string,
    public state: MatchState | null,
    private clientId: string,
    private name: string,
    private ev: SessionEvents,
    private persona: Persona = '',
  ) {}

  get peerConnected() {
    return !!this.link?.open && this.synced;
  }

  attach(link: Link) {
    this.link = link;
    this.synced = false;
    link.send({ t: 'hello', proto: PROTO, room: this.room, clientId: this.clientId, name: this.name, persona: this.persona, state: this.state });
  }

  detach(link: Link) {
    if (link !== this.link) return;
    this.link = null;
    this.synced = false;
    this.ev.onPeer?.(false);
  }

  receive(link: Link, raw: unknown) {
    if (link !== this.link || !isMsg(raw)) return;
    const m = raw;
    switch (m.t) {
      case 'state': {
        if (!isMatchState(m.state) || !replay(m.state.moves)) return;
        const first = !this.synced;
        this.synced = true;
        const prev = this.state;
        this.state = normalizeMatch(m.state);
        if (first) this.ev.onPeer?.(true);
        if (!prev || JSON.stringify(prev) !== JSON.stringify(m.state)) this.ev.onState(m.state, false);
        if (first) this.flush();
        return;
      }
      case 'emote':
        this.ev.onEmote?.(String(m.e).slice(0, 4));
        return;
      case 'chat': {
        if (!this.inLimit.allow()) return;
        const text = sanitizeChat(m.text);
        if (text) this.ev.onChat?.(text);
        return;
      }
      case 'ping':
        link.send({ t: 'pong', ts: m.ts });
        return;
      case 'error':
        this.ev.onError?.(String(m.code), String(m.message ?? '').slice(0, 200));
        return;
    }
  }

  private flush() {
    const box = this.outbox;
    this.outbox = [];
    for (const a of box) this.link?.send({ t: 'act', act: a });
  }

  act(a: Action): boolean {
    if (!this.state) return false;
    // Validate locally first; moves are applied optimistically for snappy play.
    const r = reduce(this.state, a, 'guest');
    if (!r.ok) {
      this.ev.onReject?.(r.error ?? 'rejected');
      return false;
    }
    if (a.a === 'move') {
      this.state = r.state;
      this.ev.onState(r.state, true);
    }
    if (this.link?.open && this.synced) this.link.send({ t: 'act', act: a });
    else if (a.a !== 'move') this.outbox.push(a); // moves travel inside the next hello
    return true;
  }

  emote(e: string) {
    if (this.link?.open && this.synced) this.link.send({ t: 'emote', e });
  }

  chat(raw: string): ChatResult {
    const text = sanitizeChat(raw);
    if (!text) return { ok: false, reason: 'empty' };
    if (!this.link?.open || !this.synced) return { ok: false, reason: 'offline' };
    if (!this.outLimit.allow()) return { ok: false, reason: 'limited' };
    this.link.send({ t: 'chat', text });
    return { ok: true, text };
  }
}

/** Pass-and-play on one device: the side to move acts; this device is the authority. */
export class LocalSession implements Session {
  readonly role = 'local' as const;
  readonly peerConnected = true;
  constructor(public state: MatchState, private ev: SessionEvents) {}
  act(a: Action, by?: Role): boolean {
    const chess = replay(this.state.moves);
    const who: Role = by ?? (chess ? roleOf(this.state, chess.turn()) : 'host');
    const r = reduce(this.state, a, who);
    if (!r.ok) {
      this.ev.onReject?.(r.error ?? 'rejected');
      return false;
    }
    this.state = r.state;
    this.ev.onState(r.state, true);
    return true;
  }
  emote() {}
  chat(): ChatResult {
    return { ok: false, reason: 'offline' }; // no chat in pass-and-play
  }
}
