// Family play: no room codes. Each phone says who it is once; two people always meet at the same
// deterministic PeerJS id, so whichever phone opens first hosts and the other joins as guest.
import { sanitizeName, type Persona } from './protocol';

export type PersonId = 'dad' | 'mom' | 'kid1' | 'kid2';
export interface Person {
  id: PersonId;
  label: string; // default display name (editable locally; no real names are built in)
  persona: Persona; // drives the Dad/Kid checkmate party and taunts
}
export const PEOPLE: readonly Person[] = [
  { id: 'dad', label: 'Dad', persona: 'dad' },
  { id: 'mom', label: 'Mom', persona: '' },
  { id: 'kid1', label: 'Kid 1', persona: 'kid' },
  { id: 'kid2', label: 'Kid 2', persona: 'kid' },
];

/** Fixed app salt. Not a secret (the repo is public): it only keeps our ids apart from other apps' ids. */
export const FAMILY_SALT = 'daddys-chess/family/v1';
export const FAMILY_ROOM_PREFIX = 'fam-';
export const PEER_ID_FAMILY_PREFIX = 'chessduo-fam-v1-';

export interface FamilyProfile {
  me: PersonId | '';
  names: Record<PersonId, string>;
}

export function isPersonId(x: unknown): x is PersonId {
  return PEOPLE.some((p) => p.id === x);
}
export const personOf = (id: PersonId): Person => PEOPLE.find((p) => p.id === id)!;

export function defaultProfile(): FamilyProfile {
  return { me: '', names: { dad: 'Dad', mom: 'Mom', kid1: 'Kid 1', kid2: 'Kid 2' } };
}

/** Clean up a saved or typed profile; unknown ids and blank names fall back to the defaults. */
export function sanitizeProfile(x: unknown): FamilyProfile {
  const d = defaultProfile();
  const r = (x && typeof x === 'object' ? x : {}) as { me?: unknown; names?: Record<string, unknown> };
  for (const p of PEOPLE) d.names[p.id] = sanitizeName(r.names?.[p.id]) || p.label;
  d.me = isPersonId(r.me) ? r.me : '';
  return d;
}

/** cyrb53: small, fast, well-spread 53-bit string hash. Identity, not security. */
export function hash53(str: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** The room for an unordered pair: the same on both phones, whoever is "me". */
export function pairRoom(a: PersonId, b: PersonId): string {
  const key = [a, b].sort().join('+');
  const hex = (n: number) => n.toString(16).padStart(14, '0');
  return FAMILY_ROOM_PREFIX + hex(hash53(`${FAMILY_SALT}|${key}`)) + hex(hash53(`${key}|${FAMILY_SALT}`, 7)).slice(0, 6);
}
export const isFamilyRoom = (room: string) => room.startsWith(FAMILY_ROOM_PREFIX);

/** PeerJS id for a room. Code rooms keep their 1.x id; family rooms get the fam prefix. */
export function peerIdFor(room: string, codePrefix: string): string {
  return isFamilyRoom(room) ? PEER_ID_FAMILY_PREFIX + room.slice(FAMILY_ROOM_PREFIX.length) : codePrefix + room.toLowerCase();
}

/** `#play=<person>` link: opens straight into a game with that person (the sender, usually). */
export function playLink(base: string, who: PersonId): string {
  return `${base}#play=${who}`;
}
export function personFromHash(text: string): PersonId | null {
  const m = text.match(/[#&?]play=([a-z0-9]+)/i);
  const id = m?.[1].toLowerCase();
  return isPersonId(id) ? id : null;
}
