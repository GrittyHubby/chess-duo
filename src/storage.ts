import type { MatchState, Role } from './protocol';
import { newId } from './protocol';

export type ThemeId = 'emerald' | 'walnut' | 'midnight' | 'candy';
export interface Settings {
  name: string;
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
function write(key: string, v: unknown) {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* private mode / quota: play on without persistence */
  }
}

export const store = {
  settings(): Settings {
    return { ...DEFAULTS, ...(read<Partial<Settings>>(K.settings) ?? {}) };
  },
  saveSettings(s: Settings) {
    write(K.settings, s);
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
  saveOnline(v: SavedOnline | null) {
    write(K.online, v);
  },
  local(): MatchState | null {
    return read<MatchState>(K.local);
  },
  saveLocal(v: MatchState | null) {
    write(K.local, v);
  },
};
