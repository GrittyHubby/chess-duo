// Network transports. Each produces `Link`s (ordered JSON message pipes) for the sessions.
// - PeerTransport: WebRTC data channels, introduced by PeerJS's free public broker.
// - RelayTransport: plain WebSocket relay (optional; for networks where WebRTC can't connect).
import Peer, { type DataConnection } from 'peerjs';
import type { Msg } from './protocol';
import type { Link } from './session';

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
}

export interface Transport {
  host(room: string, h: TransportHandlers): void;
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

export function iceServers(s: IceSettings = {}): RTCIceServer[] {
  const list: RTCIceServer[] = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];
  if (s.turnUrl) {
    list.push({ urls: s.turnUrl.split(/[\s,]+/).filter(Boolean), username: s.turnUser, credential: s.turnPass });
  } else {
    // Free public TURN for dev/testing (no signup, best effort, ~2 Mbit/s per peer — plenty for chess).
    list.push({
      urls: ['turn:freeturn.net:3478', 'turns:freeturn.net:5349'],
      username: 'free',
      credential: 'free',
    });
  }
  return list;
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
  constructor(private ice: IceSettings = {}) {}

  host(room: string, h: TransportHandlers) {
    this.mode = 'host';
    this.room = room;
    this.h = h;
    this.startHost();
  }
  join(room: string, h: TransportHandlers) {
    this.mode = 'join';
    this.room = room;
    this.h = h;
    this.startGuest();
  }

  private makePeer(id?: string): Peer {
    const opts = { debug: 0, config: { iceServers: iceServers(this.ice) } };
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
    this.resetPeer();
    this.h!.onStatus('starting');
    const peer = this.makePeer(PREFIX + this.room.toLowerCase());
    this.peer = peer;
    peer.on('open', () => {
      this.attempt = 0;
      if (!this.link?.open) this.h!.onStatus('waiting');
    });
    peer.on('connection', (conn) => {
      conn.on('open', () => {
        const link = new PeerLink(conn);
        this.link = link;
        this.h!.onLink(link);
        this.h!.onStatus('connected');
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
      if (type === 'unavailable-id') {
        // Our previous session (e.g. before a reload) still holds the id for a few seconds.
        this.h!.onStatus('reconnecting', 'Reclaiming the room…');
        this.schedule(() => this.startHost(), 3000);
      } else if (type === 'peer-unavailable') {
        /* not relevant for host */
      } else if (type === 'browser-incompatible') {
        this.h!.onStatus('error', 'This browser does not support WebRTC.');
      } else {
        this.h!.onStatus(navigator.onLine ? 'reconnecting' : 'offline');
        this.schedule(() => this.startHost());
      }
    });
  }

  private startGuest() {
    if (this.dead) return;
    if (!this.peer || this.peer.destroyed) {
      this.resetPeer();
      this.h!.onStatus('starting');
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
          this.h!.onStatus('reconnecting', 'Waiting for the host phone to come online…');
          this.schedule(() => this.dial(), 3000);
        } else if (type === 'browser-incompatible') {
          this.h!.onStatus('error', 'This browser does not support WebRTC.');
        } else {
          this.h!.onStatus(navigator.onLine ? 'reconnecting' : 'offline');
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
    this.h!.onStatus(this.attempt ? 'reconnecting' : 'connecting');
    const conn = this.peer.connect(PREFIX + this.room.toLowerCase(), { reliable: true, serialization: 'json' });
    const timeout = setTimeout(() => {
      if (!conn.open) {
        conn.close();
        this.h!.onStatus('reconnecting', 'Still trying to reach the other phone…');
        this.schedule(() => this.dial());
      }
    }, 15000);
    conn.on('open', () => {
      clearTimeout(timeout);
      if (this.link?.open) {
        conn.close(); // a slower duplicate dial finished after we were already connected
        return;
      }
      this.attempt = 0;
      const link = new PeerLink(conn);
      this.link = link;
      this.h!.onLink(link);
      this.h!.onStatus('connected');
    });
    conn.on('close', () => {
      clearTimeout(timeout);
      if (this.link && !this.link.open && !this.dead) {
        this.h!.onStatus('reconnecting');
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
