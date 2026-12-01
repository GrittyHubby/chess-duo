import type { MatchState, Persona, Role } from './protocol';
import { newId, sanitizePersona } from './protocol';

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
}

const K = {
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
    return write(K.online, v);
  },
  local(): MatchState | null {
    return read<MatchState>(K.local);
  },
  saveLocal(v: MatchState | null): boolean {
    return write(K.local, v);
  },
};
