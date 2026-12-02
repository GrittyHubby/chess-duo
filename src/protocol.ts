// Match state, actions and the authoritative reducer. Pure and transport-agnostic.
import { Chess, replay, ruleOutcome, tryMove, UCI_RE, type Outcome, type Side, type Uci } from './game';

export const PROTO = 1;
export type Role = 'host' | 'guest';
export type OfferKind = 'draw' | 'takeback' | 'rematch';
export type Persona = 'dad' | 'kid' | '';
export function sanitizePersona(x: unknown): Persona {
  return x === 'dad' || x === 'kid' ? x : '';
}

export interface Note {
  rev: number;
  kind: 'offer' | 'accepted' | 'declined' | 'cancelled' | 'resigned' | 'rematch';
  offer?: OfferKind;
  by: Role;
}

export interface MatchState {
  v: 1;
  room: string; // '' for pass-and-play
  gameId: string; // changes on every rematch
  gameNo: number;
  rev: number; // bumped by the host on every accepted change
  hostColor: Side;
  moves: Uci[];
  ended: null | { reason: 'resign' | 'agreement'; winner: Side | null };
  offer: null | { kind: OfferKind; by: Role };
  names: { host: string; guest: string };
  personas: { host: Persona; guest: Persona };
  score: { host: number; guest: number }; // running match score (draw = 0.5 each)
  note: Note | null;
}

export type Action =
  | { a: 'move'; gameId: string; ply: number; uci: Uci }
  | { a: 'resign'; gameId: string }
  | { a: 'offer'; gameId: string; kind: OfferKind }
  | { a: 'answer'; gameId: string; kind: OfferKind; accept: boolean }
  | { a: 'cancel'; gameId: string; kind: OfferKind }
  | { a: 'name'; name: string; persona?: Persona };

export type Msg =
  | { t: 'hello'; proto: number; room: string; clientId: string; name: string; persona?: Persona; state: MatchState | null }
  | { t: 'state'; state: MatchState }
  | { t: 'act'; act: Action }
  | { t: 'emote'; e: string }
  | { t: 'chat'; text: string }
  | { t: 'ping'; ts: number }
  | { t: 'pong'; ts: number }
  | { t: 'error'; code: 'proto' | 'room' | 'busy'; message: string };

export const OFFER_KINDS: readonly OfferKind[] = ['draw', 'takeback', 'rematch'];
const isStr = (x: unknown): x is string => typeof x === 'string';

/** Strip control characters and cap the length; anything that isn't a string becomes ''. */
export function sanitizeName(x: unknown): string {
  if (typeof x !== 'string') return '';
  return x.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 20);
}

/** Strict structural check for actions arriving from the other phone. */
export function isAction(x: unknown): x is Action {
  if (!x || typeof x !== 'object') return false;
  const a = x as Record<string, unknown>;
  switch (a.a) {
    case 'name':
      return isStr(a.name) && (a.persona === undefined || a.persona === '' || a.persona === 'dad' || a.persona === 'kid');
    case 'move':
      return isStr(a.gameId) && Number.isInteger(a.ply) && (a.ply as number) >= 0 && isStr(a.uci) && UCI_RE.test(a.uci);
    case 'resign':
      return isStr(a.gameId);
    case 'offer':
    case 'cancel':
      return isStr(a.gameId) && OFFER_KINDS.includes(a.kind as OfferKind);
    case 'answer':
      return isStr(a.gameId) && OFFER_KINDS.includes(a.kind as OfferKind) && typeof a.accept === 'boolean';
    default:
      return false;
  }
}

export const EMOTES = ['👍', '😮', '😂', '😬', '🔥', '🤝', 'GG'];

// ---- chat (1.2.0). Sent as { t: 'chat', text } over the same link as emotes; never stored in MatchState.
export const CHAT_MAX = 140;
export const CHAT_KEEP = 100; // transcript lines kept per room
export interface ChatLine {
  from: Role;
  text: string;
  at: number;
}

/** Strip control and bidi-override characters, flatten whitespace, trim, cap at CHAT_MAX characters. Non-strings become ''. */
export function sanitizeChat(x: unknown): string {
  if (typeof x !== 'string') return '';
  const flat = x
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(flat).slice(0, CHAT_MAX).join('').trim();
}

/** Light sliding-window limiter: at most `max` messages per `windowMs`, and `minGapMs` between two. */
export class ChatLimiter {
  private times: number[] = [];
  constructor(private max = 8, private windowMs = 10_000, private minGapMs = 250) {}
  allow(now = Date.now()): boolean {
    this.times = this.times.filter((t) => now - t < this.windowMs && t <= now);
    const last = this.times[this.times.length - 1];
    if (this.times.length >= this.max || (last !== undefined && now - last < this.minGapMs)) return false;
    this.times.push(now);
    return true;
  }
}

/** Ready-made banter. The "nice try" line follows who you are playing: a kid gets "kid", Dad gets "old man", anyone else a plain one. */
export function taunts(opponent: Persona): string[] {
  const nice = opponent === 'kid' ? 'Nice try, kid 😎' : opponent === 'dad' ? 'Nice try, old man 😎' : 'Nice try 😎';
  return ['Is that your final move?', 'Checkmate incoming 😏', nice, 'Rematch?', 'GG', 'Ouch! 😬'];
}

export function other(s: Side): Side {
  return s === 'w' ? 'b' : 'w';
}
export function otherRole(r: Role): Role {
  return r === 'host' ? 'guest' : 'host';
}
export function colorOf(st: MatchState, r: Role): Side {
  return r === 'host' ? st.hostColor : other(st.hostColor);
}
export function roleOf(st: MatchState, s: Side): Role {
  return st.hostColor === s ? 'host' : 'guest';
}

export function newId(len = 8): string {
  const a = new Uint8Array(len);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => (b % 36).toString(36)).join('');
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
export function newRoomCode(len = 5): string {
  const a = new Uint8Array(len);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}
export function isRoomCode(s: string): boolean {
  return new RegExp(`^[${CODE_ALPHABET}]{4,8}$`).test(s);
}

export function newMatch(opts: { room: string; hostColor: Side; hostName?: string; guestName?: string; hostPersona?: Persona; guestPersona?: Persona; gameId?: string }): MatchState {
  return {
    v: 1,
    room: opts.room,
    gameId: opts.gameId ?? newId(),
    gameNo: 1,
    rev: 0,
    hostColor: opts.hostColor,
    moves: [],
    ended: null,
    offer: null,
    names: { host: opts.hostName ?? '', guest: opts.guestName ?? '' },
    personas: { host: sanitizePersona(opts.hostPersona), guest: sanitizePersona(opts.guestPersona) },
    score: { host: 0, guest: 0 },
    note: null,
  };
}

/** Full outcome: agreed/resigned result first, then the rules. */
export function outcomeOf(st: MatchState, chess?: Chess): Outcome {
  if (st.ended) return { over: true, winner: st.ended.winner, reason: st.ended.reason };
  const c = chess ?? replay(st.moves);
  if (!c) return { over: false };
  return ruleOutcome(c);
}

/** How many plies a takeback asked by `by` would undo right now (0 = not possible). */
export function takebackPlies(st: MatchState, by: Role): number {
  const n = st.moves.length;
  if (n === 0) return 0;
  const mine = colorOf(st, by);
  const lastMover: Side = n % 2 === 1 ? 'w' : 'b';
  if (lastMover === mine) return 1;
  return n >= 2 ? 2 : 0; // opponent replied: undo their reply and my move
}

export interface ReduceResult {
  state: MatchState;
  ok: boolean;
  error?: string;
}

export interface ReduceOpts {
  newGameId?: () => string;
}

function bump(st: MatchState, note: Note['kind'] | null, by: Role, offer?: OfferKind): MatchState {
  const rev = st.rev + 1;
  return { ...st, rev, note: note ? { rev, kind: note, by, ...(offer ? { offer } : {}) } : st.note };
}

function scoreAfter(st: MatchState, o: Outcome): MatchState['score'] {
  if (!o.over) return st.score;
  const s = { ...st.score };
  if (o.winner === null) {
    s.host += 0.5;
    s.guest += 0.5;
  } else s[roleOf(st, o.winner)] += 1;
  return s;
}

/**
 * The single authoritative state transition. The host (or the pass-and-play device)
 * runs every action through this; guests only use it for optimistic local moves.
 */
export function reduce(st: MatchState, act: Action, by: Role, opts: ReduceOpts = {}): ReduceResult {
  const fail = (error: string): ReduceResult => ({ state: st, ok: false, error });
  if (!isAction(act)) return fail('bad-action');
  if (act.a === 'name') {
    const name = sanitizeName(act.name);
    const personas = st.personas ?? { host: '' as const, guest: '' as const };
    const persona = act.persona !== undefined ? sanitizePersona(act.persona) : personas[by];
    if (st.names[by] === name && personas[by] === persona) return { state: st, ok: true };
    return { state: bump({ ...st, names: { ...st.names, [by]: name }, personas: { ...personas, [by]: persona } }, null, by), ok: true };
  }
  if (act.gameId !== st.gameId) return fail('stale-game');
  const chess = replay(st.moves);
  if (!chess) return fail('corrupt');
  const out = outcomeOf(st, chess);
  const me = colorOf(st, by);

  switch (act.a) {
    case 'move': {
      if (out.over) return fail('game-over');
      if (act.ply !== st.moves.length) return fail('wrong-ply');
      if (chess.turn() !== me) return fail('not-your-turn');
      if (typeof act.uci !== 'string' || !UCI_RE.test(act.uci)) return fail('bad-move');
      const mv = tryMove(chess, act.uci);
      if (!mv) return fail('illegal');
      // A pending offer from the opponent is implicitly declined by moving.
      const offer = st.offer && st.offer.by !== by ? null : st.offer;
      let next: MatchState = { ...st, moves: [...st.moves, act.uci], offer };
      const after = ruleOutcome(chess);
      if (after.over) next = { ...next, offer: null, score: scoreAfter(st, after) };
      return { state: bump(next, null, by), ok: true };
    }
    case 'resign': {
      if (out.over) return fail('game-over');
      const ended = { reason: 'resign' as const, winner: other(me) };
      const next = { ...st, ended, offer: null };
      return { state: bump({ ...next, score: scoreAfter(st, { over: true, ...ended }) }, 'resigned', by), ok: true };
    }
    case 'offer': {
      if (st.offer) return fail('offer-pending');
      if (act.kind === 'rematch') {
        if (!out.over) return fail('game-not-over');
      } else {
        if (out.over) return fail('game-over');
        if (act.kind === 'takeback' && takebackPlies(st, by) === 0) return fail('nothing-to-take-back');
      }
      return { state: bump({ ...st, offer: { kind: act.kind, by } }, 'offer', by, act.kind), ok: true };
    }
    case 'cancel': {
      if (!st.offer || st.offer.by !== by || st.offer.kind !== act.kind) return fail('no-offer');
      return { state: bump({ ...st, offer: null }, 'cancelled', by, act.kind), ok: true };
    }
    case 'answer': {
      if (!st.offer || st.offer.kind !== act.kind || st.offer.by === by) return fail('no-offer');
      if (!act.accept) return { state: bump({ ...st, offer: null }, 'declined', by, act.kind), ok: true };
      const asker = st.offer.by;
      if (act.kind === 'draw') {
        if (out.over) return fail('game-over');
        const ended = { reason: 'agreement' as const, winner: null };
        const next = { ...st, offer: null, ended, score: scoreAfter(st, { over: true, ...ended }) };
        return { state: bump(next, 'accepted', by, 'draw'), ok: true };
      }
      if (act.kind === 'takeback') {
        if (out.over) return fail('game-over');
        const n = takebackPlies(st, asker);
        if (n === 0) return fail('nothing-to-take-back');
        const next = { ...st, offer: null, moves: st.moves.slice(0, st.moves.length - n) };
        return { state: bump(next, 'accepted', by, 'takeback'), ok: true };
      }
      // rematch: fresh game, colors swapped, score kept
      if (!out.over) return fail('game-not-over');
      const next: MatchState = {
        ...st,
        gameId: opts.newGameId ? opts.newGameId() : newId(),
        gameNo: st.gameNo + 1,
        hostColor: other(st.hostColor),
        moves: [],
        ended: null,
        offer: null,
      };
      return { state: bump(next, 'rematch', by, 'rematch'), ok: true };
    }
    default:
      return fail('bad-action');
  }
}

/**
 * Host-side reconciliation when a guest (re)connects with its own copy.
 * Host is authoritative, except: (1) the same game where the guest holds a longer,
 * fully legal history that extends the host's (e.g. a move sent just before a drop),
 * or (2) the host lost its storage (rev 0, no moves) and the guest knows this room.
 */
export function mergeOnHello(host: MatchState, guest: MatchState | null): MatchState {
  if (!guest || guest.v !== 1 || guest.room !== host.room) return host;
  if (host.rev === 0 && host.moves.length === 0 && guest.rev > 0) {
    // Recover only the game itself (id + moves, re-validated). Colors, names, score and
    // results stay the host's own, so a guest can't forge them into a fresh room.
    if (typeof guest.gameId !== 'string' || !guest.gameId || !Array.isArray(guest.moves) || !replay(guest.moves)) return host;
    let st: MatchState = { ...host, gameId: guest.gameId.slice(0, 32), moves: [], offer: null, ended: null, note: null };
    for (let i = 0; i < guest.moves.length; i++) {
      const c = replay(st.moves)!;
      const by = roleOf(st, c.turn());
      const r = reduce(st, { a: 'move', gameId: st.gameId, ply: i, uci: guest.moves[i] }, by);
      if (!r.ok) return host;
      st = r.state;
    }
    return { ...st, score: host.score, rev: Math.max(st.rev, guest.rev) + 1 };
  }
  if (guest.gameId !== host.gameId || host.ended) return host;
  if (guest.moves.length <= host.moves.length) return host;
  for (let i = 0; i < host.moves.length; i++) if (host.moves[i] !== guest.moves[i]) return host;
  // Re-validate the extension move by move through the reducer, as the guest.
  let st = host;
  for (let i = host.moves.length; i < guest.moves.length; i++) {
    const r = reduce(st, { a: 'move', gameId: st.gameId, ply: i, uci: guest.moves[i] }, 'guest');
    if (!r.ok) return st;
    st = r.state;
  }
  return st;
}

/** Light structural validation of anything that comes off the wire. */
export function isMsg(x: unknown): x is Msg {
  if (!x || typeof x !== 'object') return false;
  const t = (x as { t?: unknown }).t;
  return typeof t === 'string' && ['hello', 'state', 'act', 'emote', 'chat', 'ping', 'pong', 'error'].includes(t);
}

export function isMatchState(x: unknown): x is MatchState {
  const s = x as MatchState;
  return (
    !!s &&
    s.v === 1 &&
    typeof s.gameId === 'string' &&
    typeof s.rev === 'number' &&
    (s.hostColor === 'w' || s.hostColor === 'b') &&
    Array.isArray(s.moves) &&
    s.moves.every((m) => typeof m === 'string' && UCI_RE.test(m)) &&
    typeof s.room === 'string' &&
    typeof s.gameNo === 'number' &&
    !!s.names && typeof s.names.host === 'string' && typeof s.names.guest === 'string' &&
    !!s.score && typeof s.score.host === 'number' && typeof s.score.guest === 'number' &&
    (s.offer === null || (OFFER_KINDS.includes(s.offer?.kind) && (s.offer?.by === 'host' || s.offer?.by === 'guest'))) &&
    (s.ended === null || ((s.ended?.reason === 'resign' || s.ended?.reason === 'agreement') && [null, 'w', 'b'].includes(s.ended?.winner)))
  );
}

/** Who's-who for the checkmate party. Same role on both sides, or missing roles → generic. */
export function celebrationKind(st: MatchState, winner: Side | null): 'dad' | 'kid' | 'generic' {
  if (!winner) return 'generic';
  const personas = st.personas ?? { host: '' as Persona, guest: '' as Persona };
  const w = personas[roleOf(st, winner)];
  const l = personas[roleOf(st, other(winner))];
  if ((w === 'dad' || w === 'kid') && w !== l) return w;
  return 'generic';
}

/** Fill fields added after 1.0.2 so a saved or peer state never crashes the UI. */
export function normalizeMatch(s: MatchState): MatchState {
  return {
    ...s,
    personas: {
      host: sanitizePersona(s.personas?.host),
      guest: sanitizePersona(s.personas?.guest),
    },
  };
}

/**
 * Re-read a match from the other seat's point of view (host <-> guest). Used by family play,
 * where whichever phone opens first hosts, so a saved game may have been saved in the other role.
 * Moves, game id, revision and results are untouched; it is its own inverse.
 */
export function swapRoles(s: MatchState): MatchState {
  return {
    ...s,
    hostColor: other(s.hostColor),
    names: { host: s.names.guest, guest: s.names.host },
    personas: { host: sanitizePersona(s.personas?.guest), guest: sanitizePersona(s.personas?.host) },
    score: { host: s.score.guest, guest: s.score.host },
    offer: s.offer ? { ...s.offer, by: otherRole(s.offer.by) } : null,
    note: s.note ? { ...s.note, by: otherRole(s.note.by) } : null,
  };
}
