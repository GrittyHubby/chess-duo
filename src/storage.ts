import type { ChatLine, MatchState, Persona, Role } from './protocol';
import { newId, sanitizePersona } from './protocol';
import { sanitizeProfile, type FamilyProfile, type PersonId } from './family';

export type ThemeId = 'emerald' | 'walnut' | 'midnight' | 'candy';
export interface Settings {
  name: string;
  persona: Persona;
  theme: ThemeId;
  sound: boolean;
  haptics: boolean;
  autoFlip: boolean;
  coords: boolean;
  turnUrl: string;
  turnUser: string;
  turnPass: string;
  relayUrl: string;
}
export interface SavedOnline {
  role: Role;
  room: string;
  state: MatchState | null;
  savedAt: number;
  /** Family play: who the game is against. Absent for code rooms. */
  peer?: PersonId;
}

/** Chat transcript for one online room. Lives beside the saved game and goes away with it. */
export interface SavedChat {
  room: string;
  lines: ChatLine[];
  unread: number;
  /** Role these lines' `from` was recorded in; family phones can swap roles between sessions. */
  as?: Role;
}

const K = {
  chat: 'chessduo.chat.v1',
  family: 'chessduo.family.v1',
  settings: 'chessduo.settings.v1',
  client: 'chessduo.client.v1',
  online: 'chessduo.online.v1',
  local: 'chessduo.local.v1',
};

const DEFAULTS: Settings = {
  name: '',
  persona: '',
  theme: 'emerald',
  sound: true,
  haptics: true,
  autoFlip: true,
  coords: true,
  turnUrl: '',
  turnUser: '',
  turnPass: '',
  relayUrl: '',
};

function read<T>(key: string): T | null {
  try {
    const s = localStorage.getItem(key);
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
}
let lastWriteOk = true;
/** Returns false when the browser refused to store (private mode, quota, storage disabled). */
function write(key: string, v: unknown): boolean {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
    lastWriteOk = true;
  } catch {
    lastWriteOk = false; // play on without persistence, but never claim the game is saved
  }
  return lastWriteOk;
}

export const store = {
  /** Whether the most recent save succeeded. */
  savesWorking(): boolean {
    return lastWriteOk;
  },
  settings(): Settings {
    const raw = { ...DEFAULTS, ...(read<Partial<Settings>>(K.settings) ?? {}) };
    raw.persona = sanitizePersona(raw.persona);
    return raw;
  },
  saveSettings(s: Settings): boolean {
    return write(K.settings, s);
  },
  family(): FamilyProfile {
    return sanitizeProfile(read<FamilyProfile>(K.family));
  },
  saveFamily(p: FamilyProfile): boolean {
    return write(K.family, p);
  },
  clientId(): string {
    let id = read<string>(K.client);
    if (!id) {
      id = newId(12);
      write(K.client, id);
    }
    return id;
  },
  online(): SavedOnline | null {
    return read<SavedOnline>(K.online);
  },
  saveOnline(v: SavedOnline | null): boolean {
    if (v === null) write(K.chat, null); // leaving or abandoning a game drops its chat too
    return write(K.online, v);
  },
  /** The saved transcript for this room; a different room's chat is never returned. */
  chat(room: string): SavedChat {
    const c = read<SavedChat>(K.chat);
    if (!c || c.room !== room || !Array.isArray(c.lines)) return { room, lines: [], unread: 0 };
    const lines = c.lines.filter((l) => l && (l.from === 'host' || l.from === 'guest') && typeof l.text === 'string' && typeof l.at === 'number');
    return { room, lines, unread: Math.max(0, Math.min(Number(c.unread) || 0, lines.length)), as: c.as === 'host' || c.as === 'guest' ? c.as : undefined };
  },
  saveChat(c: SavedChat): boolean {
    return write(K.chat, c);
  },
  local(): MatchState | null {
    return read<MatchState>(K.local);
  },
  saveLocal(v: MatchState | null): boolean {
    return write(K.local, v);
  },
};
