// Network transports. Each produces `Link`s (ordered JSON message pipes) for the sessions.
// - PeerTransport: WebRTC data channels, introduced by PeerJS's free public broker.
// - RelayTransport: plain WebSocket relay (optional; for networks where WebRTC can't connect).
import Peer, { type DataConnection } from 'peerjs';
import type { Msg } from './protocol';
import type { Link } from './session';
import { peerIdFor } from './family';
import { REMOTE_ICE_URL, STATIC_TURN, STUN_SERVERS } from './turn-config';

export type NetStatus =
  | 'starting' // talking to the broker / relay
  | 'waiting' // host is online, waiting for the other phone
  | 'connecting' // guest is dialing the host
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'error';

export interface TransportHandlers {
  onLink(link: NetLink): void;
  onStatus(s: NetStatus, detail?: string): void;
  /** Family play only: which seat this phone ended up in. May fire again if the other phone vanishes. */
  onRole?(r: 'host' | 'guest'): void;
}

export interface Transport {
  host(room: string, h: TransportHandlers): void;
  /** Family play: try to host; if someone already holds the id, join them instead. */
  auto?(room: string, h: TransportHandlers): void;
  join(room: string, h: TransportHandlers): void;
  /** Nudge: the app came back to the foreground or the network changed. */
  wake(): void;
  destroy(): void;
}

export interface NetLink extends Link {
  onMessage: (m: unknown) => void;
  onClose: () => void;
  /** Kind of route WebRTC picked, when known: 'host' (LAN), 'srflx' (direct), 'relay' (TURN). */
  route?: string;
}

export interface IceSettings {
  turnUrl?: string;
  turnUser?: string;
  turnPass?: string;
}

const PREFIX = 'chessduo-v1-';
const HEARTBEAT_MS = 4000;
const DEAD_AFTER_MS = 13000;

/** First attempt: every kind of path (direct preferred, relay when needed). Then relay-only on retry. */
export const DIRECT_DIAL_MS = 15000;
export const RELAY_DIAL_MS = 30000;
export type IceMode = 'direct' | 'relay';

/** Extra servers fetched at runtime from REMOTE_ICE_URL (if configured); filled in by loadRemoteIce(). */
let remoteIce: RTCIceServer[] = [];
let remoteIceLoad: Promise<void> | null = null;
let remoteIceAt = 0;
let remoteIceTried = false;
const REMOTE_ICE_MAX_AGE_MS = 30 * 60 * 1000;

/** Fetch managed-relay credentials once (3 s limit). Never rejects. Instant no-op when no URL is configured. */
export function loadRemoteIce(url: string = REMOTE_ICE_URL, fetchFn: typeof fetch | undefined = globalThis.fetch): Promise<void> {
  if (!url || !fetchFn) return Promise.resolve();
  if (remoteIceLoad && Date.now() - remoteIceAt < REMOTE_ICE_MAX_AGE_MS) return remoteIceLoad;
  remoteIceAt = Date.now();
  remoteIceLoad = (async () => {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctl?.abort(), 3000);
    try {
      const r = await fetchFn(url, { signal: ctl?.signal, cache: 'no-store' });
      const j = await r.json();
      if (r.ok && Array.isArray(j) && j.length) remoteIce = j.filter((x: any) => x && x.urls);
      else remoteIceAt = 0;
    } catch {
      remoteIceAt = 0; // try again next time; the static relays still apply
    } finally {
      clearTimeout(timer);
      remoteIceTried = true;
    }
  })();
  return remoteIceLoad;
}

/** True when a Peer can be created now: no managed relay configured, or we already tried to fetch it once. */
export function remoteIceReady(url: string = REMOTE_ICE_URL): boolean {
  return !url || remoteIceTried;
}

export function iceServers(s: IceSettings = {}): RTCIceServer[] {
  const list: RTCIceServer[] = [...STUN_SERVERS];
  if (s.turnUrl) list.push({ urls: s.turnUrl.split(/[\s,]+/).filter(Boolean), username: s.turnUser, credential: s.turnPass });
  list.push(...remoteIce, ...STATIC_TURN);
  return list;
}

/** Same servers; the retry differs only in `iceTransportPolicy: 'relay'` (see makePeer). */
export function fallbackIceServers(s: IceSettings = {}): RTCIceServer[] {
  return iceServers(s);
}

export const MSG_DIRECT_FAIL = 'Connecting via relay…';
export const MSG_RELAY_FAIL = 'Still connecting via relay… trying again.';
export const MSG_STILL_TRYING = 'Still trying to reach the other phone…';
export const MSG_BROKER = "Can't reach the matchmaker. Check your internet and try again.";

/** Pure policy for what happens when a dial times out. First attempt 15s with every path allowed; then relay-only attempts. */
export function afterDialTimeout(kind: { role: 'host' | 'join'; iceMode: IceMode }): {
  nextMode: IceMode;
  usedFallback: boolean;
  recutPeer: boolean;
  waitMs: number;
  message: string;
} {
  if (kind.role === 'join' && kind.iceMode === 'direct') {
    return { nextMode: 'relay', usedFallback: true, recutPeer: true, waitMs: 400, message: MSG_DIRECT_FAIL };
  }
  if (kind.iceMode === 'relay') {
    return { nextMode: 'relay', usedFallback: true, recutPeer: true, waitMs: 3000, message: MSG_RELAY_FAIL };
  }
  return { nextMode: 'direct', usedFallback: false, recutPeer: false, waitMs: 0, message: MSG_STILL_TRYING };
}

export interface TransportDebug {
  usedFallback: boolean;
  iceMode: IceMode;
  status: NetStatus;
  detail: string;
  route?: string;
}

/** Wraps any message pipe with a heartbeat so silent drops (iOS background, Wi-Fi switch) are noticed. */
abstract class BaseLink implements NetLink {
  onMessage: (m: unknown) => void = () => {};
  onClose: () => void = () => {};
  route?: string;
  private lastSeen = Date.now();
  private timer: ReturnType<typeof setInterval> | undefined;
  private closed = false;
  abstract get open(): boolean;
  protected abstract rawSend(m: Msg): void;
  protected abstract rawClose(): void;

  protected started() {
    this.lastSeen = Date.now();
    this.timer = setInterval(() => {
      if (Date.now() - this.lastSeen > DEAD_AFTER_MS) this.close();
      else this.send({ t: 'ping', ts: Date.now() });
    }, HEARTBEAT_MS);
  }
  protected received(m: unknown) {
    this.lastSeen = Date.now();
    this.onMessage(m);
  }
  /** Ask the link to check liveness soon (after a resume). */
  probe() {
    this.lastSeen = Math.min(this.lastSeen, Date.now() - DEAD_AFTER_MS + 3000);
    this.send({ t: 'ping', ts: Date.now() });
  }
  send(m: Msg) {
    if (!this.open) return;
    try {
      this.rawSend(m);
    } catch {
      this.close();
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    try {
      this.rawClose();
    } catch {
      /* ignore */
    }
    this.onClose();
  }
}

class PeerLink extends BaseLink {
  constructor(private conn: DataConnection) {
    super();
    conn.on('data', (d) => this.received(d));
    conn.on('close', () => this.close());
    conn.on('error', () => this.close());
    this.started();
    void this.detectRoute();
  }
  get open() {
    return this.conn.open;
  }
  protected rawSend(m: Msg) {
    void this.conn.send(m);
  }
  protected rawClose() {
    this.conn.close();
  }
  private async detectRoute() {
    try {
      await new Promise((r) => setTimeout(r, 1500));
      const pc = this.conn.peerConnection;
      if (!pc) return;
      const stats = await pc.getStats();
      let pairId: string | undefined;
      stats.forEach((s: any) => {
        if (s.type === 'transport' && s.selectedCandidatePairId) pairId = s.selectedCandidatePairId;
      });
      stats.forEach((s: any) => {
        if (!pairId && s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') pairId = s.id;
      });
      const pair: any = pairId && stats.get(pairId);
      const local: any = pair && stats.get(pair.localCandidateId);
      const remote: any = pair && stats.get(pair.remoteCandidateId);
      const types = [local?.candidateType, remote?.candidateType];
      this.route = types.includes('relay') ? 'relay' : types.every((t) => t === 'host') ? 'host' : types[0] ? 'srflx' : undefined;
    } catch {
      /* stats are best effort */
    }
  }
}

function backoff(attempt: number) {
  return Math.min(1000 * 2 ** attempt, 8000) + Math.random() * 400;
}

export class PeerTransport implements Transport {
  private peer: Peer | null = null;
  private h: TransportHandlers | null = null;
  private room = '';
  private mode: 'host' | 'join' | null = null;
  private link: PeerLink | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private attempt = 0;
  private dead = false;
  /** Family mode: no host/guest choice up front. Whoever registers the room id first hosts. */
  private autoMode = false;
  private hostedOnce = false;
  private unavail = 0;
  /** Guest-only: first attempt allows every path; switches to relay-only after that times out. */
  iceMode: IceMode = 'direct';
  usedFallback = false;
  lastStatus: NetStatus = 'starting';
  lastDetail = '';
  constructor(private ice: IceSettings = {}) {
    // `?relay=1` (testing / stubborn networks): both phones use the relay only, from the first attempt.
    if (typeof location !== 'undefined' && /[?&]relay=1(&|$|#)/.test(location.search + location.hash)) {
      this.iceMode = 'relay';
      this.usedFallback = true;
    }
  }

  debug(): TransportDebug {
    return {
      usedFallback: this.usedFallback,
      iceMode: this.iceMode,
      status: this.lastStatus,
      detail: this.lastDetail,
      route: this.link?.route,
    };
  }

  host(room: string, h: TransportHandlers) {
    this.mode = 'host';
    this.autoMode = false;
    this.room = room;
    this.h = h;
    this.startHost();
  }
  auto(room: string, h: TransportHandlers) {
    this.mode = 'host';
    this.autoMode = true;
    this.hostedOnce = false;
    this.unavail = 0;
    this.room = room;
    this.h = h;
    this.startHost();
  }
  join(room: string, h: TransportHandlers) {
    this.autoMode = false;
    this.mode = 'join';
    this.room = room;
    this.h = h;
    this.startGuest();
  }

  private status(s: NetStatus, detail?: string) {
    this.lastStatus = s;
    this.lastDetail = detail ?? '';
    this.h?.onStatus(s, detail);
  }

  private makePeer(id?: string): Peer {
    // Both seats always carry STUN + TURN. The guest's retry adds iceTransportPolicy 'relay' (TURN only).
    const iceServersList = this.iceMode === 'relay' ? fallbackIceServers(this.ice) : iceServers(this.ice);
    const config: RTCConfiguration = { iceServers: iceServersList };
    if (this.iceMode === 'relay') config.iceTransportPolicy = 'relay';
    const opts = { debug: 0, config };
    return id ? new Peer(id, opts) : new Peer(opts);
  }

  private schedule(fn: () => void, ms = backoff(this.attempt++)) {
    clearTimeout(this.retryTimer);
    if (!this.dead) this.retryTimer = setTimeout(fn, ms);
  }

  private resetPeer() {
    try {
      this.peer?.destroy();
    } catch {
      /* ignore */
    }
    this.peer = null;
  }

  private startHost() {
    if (this.dead) return;
    if (!remoteIceReady()) {
      this.status('starting');
      void loadRemoteIce().then(() => this.startHost());
      return;
    }
    this.resetPeer();
    this.status('starting');
    const peer = this.makePeer(peerIdFor(this.room, PREFIX));
    this.peer = peer;
    peer.on('open', () => {
      this.attempt = 0;
      if (this.autoMode && !this.hostedOnce) {
        this.hostedOnce = true;
        this.h?.onRole?.('host');
      }
      if (!this.link?.open) this.status('waiting');
    });
    peer.on('connection', (conn) => {
      conn.on('open', () => {
        const link = new PeerLink(conn);
        this.link = link;
        this.h!.onLink(link);
        this.status('connected');
      });
    });
    peer.on('disconnected', () => {
      // Lost the broker (not the game). Existing data channels keep working; re-register quietly.
      if (this.dead || peer !== this.peer) return;
      this.schedule(() => {
        if (peer === this.peer && !peer.destroyed) peer.reconnect();
      }, 1500);
    });
    peer.on('error', (err: any) => {
      if (peer !== this.peer) return;
      const type = err?.type as string | undefined;
      if (type === 'unavailable-id' && this.autoMode && !this.hostedOnce) {
        // Someone else already holds the family id: they are the host, so we join them.
        this.becomeGuest();
      } else if (type === 'unavailable-id') {
        // Our previous session (e.g. before a reload) still holds the id for a few seconds.
        this.status('reconnecting', 'Reclaiming the room…');
        this.schedule(() => this.startHost(), 3000);
      } else if (type === 'peer-unavailable') {
        /* not relevant for host */
      } else if (type === 'browser-incompatible') {
        this.status('error', 'This browser does not support WebRTC.');
      } else {
        this.status(navigator.onLine ? 'reconnecting' : 'offline', navigator.onLine ? MSG_BROKER : undefined);
        this.schedule(() => this.startHost());
      }
    });
  }

  private becomeGuest() {
    this.resetPeer();
    this.mode = 'join';
    this.unavail = 0;
    this.attempt = 0;
    this.h?.onRole?.('guest');
    this.startGuest();
  }

  /** Family mode: the host is gone for good, so take the id ourselves (the next phone to open joins us). */
  private becomeHost() {
    this.resetPeer();
    this.mode = 'host';
    this.hostedOnce = false;
    this.unavail = 0;
    this.attempt = 0;
    this.startHost();
  }

  private startGuest() {
    if (this.dead) return;
    if (!remoteIceReady()) {
      this.status('starting');
      void loadRemoteIce().then(() => this.startGuest());
      return;
    }
    if (!this.peer || this.peer.destroyed) {
      this.resetPeer();
      this.status(this.iceMode === 'relay' ? 'reconnecting' : 'starting', this.iceMode === 'relay' ? MSG_DIRECT_FAIL : undefined);
      const peer = this.makePeer();
      this.peer = peer;
      peer.on('open', () => this.dial());
      peer.on('disconnected', () => {
        if (peer === this.peer && !this.dead) this.schedule(() => !peer.destroyed && peer.reconnect(), 1500);
      });
      peer.on('error', (err: any) => {
        if (peer !== this.peer) return;
        const type = err?.type as string | undefined;
        if (type === 'peer-unavailable') {
          if (this.autoMode && ++this.unavail >= 3) {
            this.becomeHost();
            return;
          }
          this.status('reconnecting', 'Waiting for the host phone to come online…');
          this.schedule(() => this.dial(), 3000);
        } else if (type === 'browser-incompatible') {
          this.status('error', 'This browser does not support WebRTC.');
        } else {
          this.status(navigator.onLine ? 'reconnecting' : 'offline', navigator.onLine ? MSG_BROKER : undefined);
          this.schedule(() => {
            this.resetPeer();
            this.startGuest();
          });
        }
      });
    } else if (this.peer.open) this.dial();
    else if (this.peer.disconnected) this.peer.reconnect();
  }

  private dial() {
    if (this.dead || !this.peer || this.link?.open) return;
    if (this.peer.disconnected) {
      this.peer.reconnect();
      return;
    }
    this.status(this.attempt ? 'reconnecting' : 'connecting', this.iceMode === 'relay' ? MSG_DIRECT_FAIL : undefined);
    // Handshake options are unchanged; only the Peer ICE policy differs on a later attempt.
    const conn = this.peer.connect(peerIdFor(this.room, PREFIX), { reliable: true, serialization: 'json' });
    const timeoutMs = this.iceMode === 'relay' ? RELAY_DIAL_MS : DIRECT_DIAL_MS;
    const timeout = setTimeout(() => {
      if (!conn.open) {
        conn.close();
        const next = afterDialTimeout({ role: 'join', iceMode: this.iceMode });
        this.iceMode = next.nextMode;
        if (next.usedFallback) this.usedFallback = true;
        this.status('reconnecting', next.message);
        if (next.recutPeer) {
          this.resetPeer();
          this.attempt = 0;
          this.schedule(() => this.startGuest(), next.waitMs);
        } else {
          this.schedule(() => this.dial(), next.waitMs || backoff(this.attempt++));
        }
      }
    }, timeoutMs);
    conn.on('open', () => {
      clearTimeout(timeout);
      if (this.link?.open) {
        conn.close(); // a slower duplicate dial finished after we were already connected
        return;
      }
      this.attempt = 0;
      this.unavail = 0;
      const link = new PeerLink(conn);
      this.link = link;
      this.h!.onLink(link);
      this.status('connected');
    });
    conn.on('close', () => {
      clearTimeout(timeout);
      if (this.link && !this.link.open && !this.dead) {
        this.status('reconnecting');
        this.schedule(() => this.startGuest());
      }
    });
  }

  wake() {
    if (this.dead || !this.mode) return;
    if (this.link?.open) {
      this.link.probe();
      return;
    }
    clearTimeout(this.retryTimer);
    this.attempt = 0;
    if (this.mode === 'host') {
      if (!this.peer || this.peer.destroyed) this.startHost();
      else if (this.peer.disconnected) this.peer.reconnect();
    } else this.startGuest();
  }

  destroy() {
    this.dead = true;
    clearTimeout(this.retryTimer);
    this.link?.close();
    this.resetPeer();
  }
}

// ---------------------------------------------------------------------------
// Optional WebSocket relay. Protocol: connect to `${url}?room=CODE&role=host|guest`.
// The relay forwards every text frame from one role to the other in the same room.
// A ~30-line Cloudflare Worker / Durable Object or any WS server can do this
// (see README). Disabled unless a relay URL is configured in Settings.
class WsLink extends BaseLink {
  constructor(private ws: WebSocket) {
    super();
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(String(e.data));
        if (m && m.t === '__peer') {
          if (m.present === false) this.close();
          return;
        }
        this.received(m);
      } catch {
        /* ignore */
      }
    };
    ws.onclose = () => this.close();
    this.route = 'ws-relay';
    this.started();
  }
  get open() {
    return this.ws.readyState === WebSocket.OPEN;
  }
  protected rawSend(m: Msg) {
    this.ws.send(JSON.stringify(m));
  }
  protected rawClose() {
    this.ws.close();
  }
}

export class RelayTransport implements Transport {
  private h: TransportHandlers | null = null;
  private role: 'host' | 'guest' = 'host';
  private room = '';
  private ws: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private attempt = 0;
  private dead = false;
  constructor(private url: string) {}
  host(room: string, h: TransportHandlers) {
    this.role = 'host';
    this.start(room, h);
  }
  join(room: string, h: TransportHandlers) {
    this.role = 'guest';
    this.start(room, h);
  }
  private start(room: string, h: TransportHandlers) {
    this.room = room;
    this.h = h;
    this.connect();
  }
  private connect() {
    if (this.dead) return;
    this.h!.onStatus(this.attempt ? 'reconnecting' : 'starting');
    const u = new URL(this.url);
    u.searchParams.set('room', this.room);
    u.searchParams.set('role', this.role);
    const ws = new WebSocket(u.toString());
    this.ws = ws;
    let linked = false;
    ws.onmessage = (e) => {
      // The relay announces when the other side is present; only then do we expose a link.
      try {
        const m = JSON.parse(String(e.data));
        if (m?.t === '__peer' && m.present && !linked) {
          linked = true;
          this.attempt = 0;
          const link = new WsLink(ws);
          this.h!.onLink(link);
          this.h!.onStatus('connected');
        }
      } catch {
        /* ignore */
      }
    };
    ws.onopen = () => this.h!.onStatus(this.role === 'host' ? 'waiting' : 'connecting');
    ws.onclose = () => {
      if (this.dead) return;
      this.h!.onStatus(navigator.onLine ? 'reconnecting' : 'offline');
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.connect(), backoff(this.attempt++));
    };
  }
  wake() {
    if (!this.ws || this.ws.readyState > 1) {
      this.attempt = 0;
      this.connect();
    }
  }
  destroy() {
    this.dead = true;
    clearTimeout(this.timer);
    this.ws?.close();
  }
}
