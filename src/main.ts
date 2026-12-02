import './style.css';
import { Board, pieceImg } from './board';
import { describeOutcome, material, pgnOf, replay, sanList, type PieceSymbol, type Side } from './game';
import {
  CHAT_KEEP, EMOTES, colorOf, isRoomCode, newMatch, newRoomCode, normalizeCode, otherRole, outcomeOf, roleOf, takebackPlies, swapRoles, taunts,
  type Action, type ChatLine, type MatchState, type OfferKind, type Persona, type Role,
} from './protocol';
import { GuestSession, HostSession, LocalSession, type Session, type SessionEvents } from './session';
import { PeerTransport, RelayTransport, type NetLink, type NetStatus, type Transport } from './transport';
import { playCelebration } from './celebrate';
import { store, type Settings, type ThemeId } from './storage';
import { buzz, play, setHaptics, setSound, unlockAudio, type Sfx } from './sound';
import { qrSvg } from './qr';
import { codeFromText, startScan, type ScanHandle } from './scanner';
import { clearPendingJoin, pendingJoin, registerServiceWorker, stashPendingJoin } from './pwa';
import { $, closeAllSheets, confirmSheet, esc, sheet, toast, type SheetHandle } from './ui';
import { APP_NAME, APP_SHORT_NAME, CODES_VISIBLE_BY_DEFAULT } from './brand';
import { PEOPLE, isPersonId, pairRoom, personFromHash, personOf, playLink, type PersonId } from './family';

// ------------------------------------------------------------------ state
type Mode = 'host' | 'guest' | 'local';
let settings: Settings = store.settings();
let mode: Mode | null = null;
let session: Session | null = null;
let transport: Transport | null = null;
let link: NetLink | null = null;
let net: NetStatus = 'starting';
let netDetail = '';
let lastState: MatchState | null = null;
let lastNoteRev = -1;
let resultShownFor = '';
let manualFlip = false;
let installEvt: any = null;
let wakeLock: any = null;
let everConnected = false;
let flipTimer: ReturnType<typeof setTimeout> | undefined;
let areaObserver: ResizeObserver | null = null;
// family play (no room codes): who this phone is, and who the current game is against
let profile = store.family();
let fam: { me: PersonId; other: PersonId; room: string } | null = null;
let pendingPlay: PersonId | null = null;
let codesOpen = CODES_VISIBLE_BY_DEFAULT;
const labelOf = (id: PersonId): string => profile.names[id] || personOf(id).label;
// chat (online games only). The transcript is saved per room beside the saved game.
let chatLines: ChatLine[] = [];
let chatUnread = 0;
let chatSheet: SheetHandle | null = null;
let chatAppend: ((l: ChatLine) => void) | null = null;

const app = $('#app');
const board = new Board({
  onMove: (uci) => {
    const st = session?.state;
    if (!st || !session) return;
    session.act({ a: 'move', gameId: st.gameId, ply: st.moves.length, uci });
  },
  onIllegal: () => {
    play('illegal');
    buzz('illegal');
  },
  onPick: () => buzz('tap'),
});

const THEMES: { id: ThemeId; name: string; light: string; dark: string }[] = [
  { id: 'emerald', name: 'Emerald', light: '#ecefd6', dark: '#6f9a5a' },
  { id: 'walnut', name: 'Walnut', light: '#f0d9b5', dark: '#b07f57' },
  { id: 'midnight', name: 'Midnight', light: '#c7d0e8', dark: '#56609a' },
  { id: 'candy', name: 'Candy', light: '#fde2f3', dark: '#c26ad6' },
];

function applySettings() {
  document.documentElement.dataset.theme = settings.theme;
  setSound(settings.sound);
  setHaptics(settings.haptics);
  board.setCoords(settings.coords);
}

const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;

// ------------------------------------------------------------------ helpers
function myRole(st: MatchState): Role {
  if (mode === 'local') {
    const c = replay(st.moves);
    return c ? roleOf(st, c.turn()) : 'host';
  }
  return mode === 'guest' ? 'guest' : 'host';
}
function nameOf(st: MatchState, r: Role): string {
  if (mode === 'local') return colorOf(st, r) === 'w' ? 'White' : 'Black';
  if (fam) return labelOf(r === myRole(st) ? fam.me : fam.other); // family phones use their own labels
  const n = st.names[r];
  if (n) return n;
  return r === myRole(st) ? 'You' : 'Opponent';
}
const OFFER_TEXT: Record<OfferKind, string> = { draw: 'a draw', takeback: 'a takeback', rematch: 'a rematch' };
const OFFER_NOUN: Record<OfferKind, string> = { draw: 'draw offer', takeback: 'takeback request', rematch: 'rematch' };

function shareUrl(room: string) {
  return `${location.origin}${location.pathname}#join=${room}`;
}

/** Install CTA that also works on the lobby (guests arriving from a share link never see the home screen). */
function installHint(): string {
  if (isStandalone()) return '';
  if (installEvt) return `<button class="btn ghost small install" data-act="install">⬇ Install app</button>`;
  if (isIOS) return `<p class="tip">📲 Install on iPhone: tap <b>Share</b> then <b>Add to Home Screen</b>.</p>`;
  return '';
}

function personaSeg(id: string, value: Persona): string {
  const btn = (v: Persona, label: string) =>
    `<button type="button" data-persona="${v}" class="${value === v ? 'on' : ''}">${label}</button>`;
  return `<div class="field"><span>I am</span><div class="seg" id="${id}">${btn('dad', 'Dad')}${btn('', 'Skip')}${btn('kid', 'Kid')}</div></div>`;
}

function bindPersona(root: HTMLElement, id: string) {
  root.querySelectorAll<HTMLButtonElement>(`#${id} button`).forEach((b) =>
    b.addEventListener('click', () => {
      settings.persona = (b.dataset.persona ?? '') as Persona;
      store.saveSettings(settings);
      root.querySelectorAll(`#${id} button`).forEach((x) => x.classList.toggle('on', x === b));
    }),
  );
}

function publishDebug() {
  const t = transport instanceof PeerTransport ? transport.debug() : null;
  (window as any).__chessDuoDebug = {
    usedFallback: t?.usedFallback ?? false,
    iceMode: t?.iceMode ?? 'direct',
    status: t?.status ?? net,
    detail: t?.detail ?? netDetail,
    route: t?.route ?? link?.route,
    view: currentView,
    connected: !!session?.peerConnected,
  };
}

function transportFor(): Transport {
  if (settings.relayUrl.trim()) return new RelayTransport(settings.relayUrl.trim());
  return new PeerTransport({ turnUrl: settings.turnUrl.trim(), turnUser: settings.turnUser, turnPass: settings.turnPass });
}

let saveWarned = false;
function persist(st: MatchState) {
  let ok = true;
  if (mode === 'local') ok = store.saveLocal(st);
  else if (mode) ok = store.saveOnline({ role: mode, room: st.room, state: st, savedAt: Date.now(), ...(fam ? { peer: fam.other } : {}) });
  if (!ok && !saveWarned) {
    saveWarned = true; // say it once, and keep it on screen long enough to read
    toast("⚠️ This phone can't save the game (private browsing or storage full). Keep the app open until the game ends.", { ms: 9000 });
  } else if (ok) saveWarned = false;
}

function teardown() {
  fam = null;
  chatSheet?.close();
  chatLines = [];
  chatUnread = 0;
  transport?.destroy();
  transport = null;
  session = null;
  link = null;
  mode = null;
  lastState = null;
  everConnected = false;
  manualFlip = false;
  releaseWake();
}

// ------------------------------------------------------------------ session wiring
function events(): SessionEvents {
  return {
    onState: (st, local) => onState(st, local),
    onEmote: (e) => showEmote('opp', e),
    onChat: (t) => onChatIn(t),
    onPeer: (up) => {
      if (up && mode === 'guest') clearPendingJoin(); // the share-link join is done
      if (up && !everConnected) {
        everConnected = true;
        play('start');
        buzz('notify');
        if (mode === 'host') toast(`${esc(nameOf(session!.state!, 'guest'))} joined!`);
      } else if (up) toast('Reconnected', { ms: 1400 });
      if (up && currentView === 'lobby' && session?.state) showGame();
      renderGame();
    },
    onReject: (r) => {
      board.refresh();
      if (r === 'not-your-turn') toast('Not your turn yet');
      else if (r === 'offer-pending') toast('There is already an open offer');
      play('illegal');
    },
    onError: (code, message) => {
      if (code === 'busy' || code === 'room') {
        teardown();
        store.saveOnline(null);
        showHome();
      }
      toast(esc(message), { ms: 5000 });
    },
  };
}

function wireTransport(room: string, as: 'host' | 'join' | 'auto') {
  transport = as === 'auto' ? new PeerTransport({ turnUrl: settings.turnUrl.trim(), turnUser: settings.turnUser, turnPass: settings.turnPass }) : transportFor();
  const handlers = {
    onLink: (l: NetLink) => {
      link = l;
      const s = session as HostSession | GuestSession;
      l.onMessage = (m) => s.receive(l, m);
      l.onClose = () => {
        s.detach(l);
        if (link === l) {
          link = null;
          if (mode === 'host') net = 'waiting'; // host stays reachable; the guest redials
        }
        renderGame();
      };
      s.attach(l);
      setTimeout(renderGame, 2500); // route type becomes known
    },
    onStatus: (s: NetStatus, d?: string) => {
      net = s;
      netDetail = d ?? '';
      renderGame();
      renderLobbyStatus();
    },
  };
  if (as === 'host') transport.host(room, handlers);
  else if (as === 'auto') transport.auto!(room, { ...handlers, onRole: famAdopt });
  else transport.join(room, handlers);
}

// ------------------------------------------------------------------ family play
function flipRole(r: Role): Role {
  return r === 'host' ? 'guest' : 'host';
}

/** Open the game against `other`: no code, the phones meet at a fixed id and sort out host/guest themselves. */
function startFamily(other: PersonId) {
  const me = profile.me;
  if (!me || me === other) return showHome();
  teardown();
  fam = { me, other, room: pairRoom(me, other) };
  resultShownFor = '';
  wireTransport(fam.room, 'auto');
  showLobby();
}

/** The transport decided our seat (and may change its mind if the other phone vanishes for good). */
function famAdopt(role: Role) {
  if (!fam || mode === role) return;
  const first = mode === null;
  const prev = session?.state ?? null;
  // Keep the game across a seat change: same moves, same people, just viewed from the other seat.
  let base: MatchState | null = prev && !first ? swapRoles(prev) : null;
  if (first) {
    const saved = store.online();
    if (saved?.state && saved.room === fam.room && !outcomeOf(saved.state).over) base = saved.role === role ? saved.state : swapRoles(saved.state);
    loadChat(fam.room, role);
  } else {
    chatLines = chatLines.map((l) => ({ ...l, from: flipRole(l.from) }));
  }
  mode = role;
  const me = fam.me;
  if (role === 'host') {
    const st =
      base ??
      newMatch({ room: fam.room, hostColor: Math.random() < 0.5 ? 'w' : 'b', hostName: labelOf(me), hostPersona: personOf(me).persona });
    session = new HostSession(st, events());
  } else {
    session = new GuestSession(fam.room, base, store.clientId(), labelOf(me), events(), personOf(me).persona);
  }
  lastState = session.state;
  if (session.state) persist(session.state);
  persistChat();
  const st = session.state;
  if (currentView === 'game' || (st && (st.moves.length || st.names.guest || st.gameNo > 1))) showGame();
  else showLobby();
}

function showPicker() {
  currentView = 'home';
  releaseWake();
  app.innerHTML = `
  <main class="home picker">
    <div class="hero">
      <h1 class="who-title">Who are you?</h1>
      <p class="tag">Pick once. This phone remembers.</p>
    </div>
    <div class="stack">
      ${PEOPLE.map((p) => `<button class="btn primary big" data-act="iam" data-who="${p.id}">${esc(labelOf(p.id))}</button>`).join('')}
    </div>
    <p class="home-links"><button class="linkbtn" data-act="rename">Edit names</button></p>
  </main>`;
}

function openRename() {
  const s = sheet(`
    <h2>Names on this phone</h2>
    <p class="muted small">Only changes what this phone shows. Everyone keeps their own seat.</p>
    ${PEOPLE.map((p) => `<label class="field"><span>${esc(p.label)} (default)</span><input data-who="${p.id}" maxlength="20" value="${esc(labelOf(p.id))}"></label>`).join('')}
    <button class="btn primary big" id="go">Save</button>`);
  s.el.querySelector<HTMLButtonElement>('#go')!.onclick = () => {
    const names = { ...profile.names };
    s.el.querySelectorAll<HTMLInputElement>('input[data-who]').forEach((i) => {
      const id = i.dataset.who as PersonId;
      names[id] = i.value.trim() || personOf(id).label;
    });
    profile = { ...profile, names };
    store.saveFamily(profile);
    s.close();
    if (!profile.me) showPicker();
    else showHome();
  };
}

function resumeSaved(saved: NonNullable<ReturnType<typeof store.online>>) {
  if (saved.peer) {
    if (profile.me && saved.room === pairRoom(profile.me, saved.peer)) return startFamily(saved.peer);
    return showHome();
  }
  if (saved.role === 'host' && saved.state) startHost(saved.state);
  else startGuest(saved.room, saved.state);
}

function startHost(st: MatchState) {
  teardown();
  loadChat(st.room, 'host');
  mode = 'host';
  session = new HostSession(st, events());
  lastState = st;
  persist(st);
  wireTransport(st.room, 'host');
  if (st.moves.length || st.names.guest || st.gameNo > 1) showGame();
  else showLobby();
}

function startGuest(room: string, saved: MatchState | null) {
  teardown();
  loadChat(room, 'guest');
  mode = 'guest';
  const g = new GuestSession(room, saved, store.clientId(), settings.name || 'Player', events(), settings.persona);
  session = g;
  lastState = saved;
  store.saveOnline({ role: 'guest', room, state: saved, savedAt: Date.now() });
  wireTransport(room, 'join');
  if (saved) showGame();
  else showLobby();
}

function startLocal(saved: MatchState | null) {
  teardown();
  mode = 'local';
  const st = saved ?? newMatch({ room: '', hostColor: 'w', hostName: 'White', guestName: 'Black' });
  session = new LocalSession(st, events());
  lastState = st;
  persist(st);
  showGame();
  play('start');
}

function onState(st: MatchState, local: boolean) {
  const prev = lastState;
  lastState = st;
  persist(st);
  if (currentView === 'lobby' && session?.peerConnected) showGame();
  const me = myRole(st);

  // Move feedback
  const sameGame = prev && prev.gameId === st.gameId;
  const grew = sameGame && st.moves.length === prev!.moves.length + 1 && st.moves.slice(0, -1).every((m, i) => m === prev!.moves[i]);
  let animate = false;
  if (grew) {
    animate = true;
    const san = sanList(st.moves).at(-1) ?? '';
    const sfx: Sfx = san.includes('#') || san.includes('+') ? 'check' : san.startsWith('O-O') ? 'castle' : san.includes('=') ? 'promote' : san.includes('x') ? 'capture' : 'move';
    play(sfx);
    buzz(sfx === 'check' ? 'check' : sfx === 'capture' ? 'capture' : 'move');
  } else if (sameGame && st.moves.length < prev!.moves.length) {
    play('move');
  }

  // Notes from the other side
  const n = st.note;
  if (n && n.rev === st.rev && n.rev !== lastNoteRev) {
    lastNoteRev = n.rev;
    const fromOther = mode === 'local' ? true : n.by !== me;
    const who = esc(nameOf(st, n.by));
    if (fromOther && !local) {
      if (n.kind === 'offer' && n.offer) {
        play('notify');
        buzz('notify');
      } else if (n.kind === 'declined' && n.offer) toast(`${who} declined your ${OFFER_NOUN[n.offer]}`);
      else if (n.kind === 'cancelled') toast(`${who} withdrew the offer`);
      else if (n.kind === 'accepted' && n.offer === 'takeback') toast('Takeback accepted');
    }
    if (n.kind === 'rematch') {
      closeAllSheets();
      manualFlip = false;
      const myColor = colorOf(st, me) === 'w' ? 'White' : 'Black';
      if (mode !== 'local') toast(`Game ${st.gameNo} — you're ${myColor} now`);
      play('start');
    }
  }

  renderGame(animate);

  // Game over
  const out = outcomeOf(st);
  const key = st.gameId + ':' + st.rev;
  if (out.over && resultShownFor.split(':')[0] !== st.gameId) {
    resultShownFor = key;
    const mine = mode === 'local' ? null : colorOf(st, me);
    play(out.winner === null ? 'draw' : mine === null || out.winner === mine ? 'win' : 'lose');
    buzz('end');
    setTimeout(() => showResult(st), grew ? 650 : 50);
  }
}

// ------------------------------------------------------------------ views
let currentView: 'home' | 'lobby' | 'game' = 'home';
let scanHandle: ScanHandle | null = null;

function showHome() {
  if (!profile.me) return showPicker();
  currentView = 'home';
  releaseWake();
  const me = profile.me;
  const saved = store.online();
  const local = store.local();
  const savedOut = saved?.state ? outcomeOf(saved.state) : null;
  const iosTip = isIOS && !isStandalone();
  app.innerHTML = `
  <main class="home">
    <div class="hero">
      <h1 class="wordmark" aria-label="${esc(APP_NAME)}">
        <img class="rook" src="${pieceImg('w', 'r')}" alt="" aria-hidden="true">
        <span class="wordmark-text">Daddy's&nbsp;Amazing <span class="nl">Chess App</span></span>
        <img class="rook" src="${pieceImg('b', 'r')}" alt="" aria-hidden="true">
      </h1>
      <p class="tag">Phone to phone. No codes. Just chess.</p>
    </div>
    ${
      saved
        ? `<button class="card resume" data-act="resume-online">
            <span class="dot ${savedOut?.over ? '' : 'live'}"></span>
            <span><b>Resume online game</b><small>${saved.peer ? `With ${esc(labelOf(saved.peer))}` : `Room ${esc(saved.room)}`} · ${saved.state ? `${Math.ceil(saved.state.moves.length / 2)} moves` : 'joining'}${savedOut?.over ? ' · finished' : ''}</small></span>
            <span class="chev">›</span></button>`
        : ''
    }
    <div class="stack">
      ${PEOPLE.filter((p) => p.id !== me)
        .map((p) => `<button class="btn primary big" data-act="play" data-who="${p.id}"><span class="ico">♟</span> Play ${esc(labelOf(p.id))}</button>`)
        .join('')}
      <button class="btn ghost big" data-act="local"><span class="ico">🤝</span> Pass &amp; play ${local && !outcomeOf(local).over && local.moves.length ? '<small>(resume)</small>' : ''}</button>
    </div>
    ${
      codesOpen
        ? `<div class="stack codes">
            <button class="btn secondary" data-act="create"><span class="ico">⚡</span> Create online game (room code)</button>
            <button class="btn secondary" data-act="join"><span class="ico">🔗</span> Join with code</button>
          </div>`
        : ''
    }
    <p class="home-links">
      <span class="muted small">You are <b>${esc(labelOf(me))}</b></span> · <button class="linkbtn" data-act="who">Not you?</button>
      ${codesOpen ? '' : ` · <button class="linkbtn" data-act="more-ways">Other ways to join</button>`}
    </p>
    ${installEvt ? `<button class="btn ghost small install" data-act="install">⬇ Install app</button>` : ''}
    ${iosTip ? `<p class="tip">📲 Install on iPhone: tap <b>Share</b> <span class="share-ico">⎋</span> then <b>Add to Home Screen</b>.</p>` : ''}
    <footer class="home-foot">
      <button class="icon-btn" data-act="settings" aria-label="Settings">⚙️</button>
      <button class="icon-btn" data-act="about" aria-label="About">ℹ️</button>
    </footer>
  </main>`;
}

function showLobby() {
  currentView = 'lobby';
  const st = session?.state;
  const room = st?.room ?? (session as GuestSession | null)?.room ?? '';
  if (fam) {
    app.innerHTML = `
    <main class="lobby">
      <button class="icon-btn back" data-act="leave" aria-label="Cancel">✕</button>
      <div class="spinner" aria-hidden="true"></div>
      <h2 id="fam-title">Connecting…</h2>
      <p class="lobby-status" id="lobby-status"></p>
      <div class="row gap"><button class="btn primary" data-act="share">Share link</button><button class="btn secondary" data-act="copy">Copy</button></div>
      <p class="muted center small">Text ${esc(labelOf(fam.other))} the link, or just have them open the app and tap <b>Play ${esc(labelOf(fam.me))}</b>. Whoever opens first waits; the other joins on their own.</p>
      ${installHint()}
    </main>`;
  } else if (mode === 'host' && st) {
    const url = shareUrl(room);
    const mine = st.hostColor === 'w' ? 'White' : 'Black';
    app.innerHTML = `
    <main class="lobby">
      <button class="icon-btn back" data-act="leave" aria-label="Cancel">✕</button>
      <p class="eyebrow">Your room code</p>
      <div class="code" aria-label="Room code ${room.split('').join(' ')}">${room.split('').map((c) => `<span>${c}</span>`).join('')}</div>
      <div class="qr">${qrSvg(url)}</div>
      <p class="muted center">Have the other phone scan this, open the link, or type the code.<br>You play <b>${mine}</b>.</p>
      <div class="row gap">
        <button class="btn primary" data-act="share">Share link</button>
        <button class="btn secondary" data-act="copy">Copy</button>
      </div>
      <p class="lobby-status" id="lobby-status"></p>
      ${installHint()}
    </main>`;
  } else {
    app.innerHTML = `
    <main class="lobby">
      <button class="icon-btn back" data-act="leave" aria-label="Cancel">✕</button>
      <div class="spinner" aria-hidden="true"></div>
      <h2>Joining room ${esc(room)}…</h2>
      <p class="lobby-status" id="lobby-status"></p>
      <p class="muted center small">Both phones need to be online. Same Wi-Fi is fastest.</p>
      ${installHint()}
    </main>`;
  }
  renderLobbyStatus();
}

function renderLobbyStatus() {
  publishDebug();
  const el = document.getElementById('lobby-status');
  if (!el) return;
  const txt: Record<NetStatus, string> = {
    starting: 'Connecting to the matchmaker…',
    waiting: fam ? 'Ready. You\'ll connect the moment they open the app.' : 'Waiting for your opponent to join…',
    connecting: 'Finding the host phone…',
    connected: 'Connected! Setting up the board…',
    reconnecting: 'Retrying…',
    offline: 'You appear to be offline.',
    error: 'Connection problem.',
  };
  const title = document.getElementById('fam-title');
  if (title && fam) {
    const who = esc(labelOf(fam.other));
    title.innerHTML = mode === 'host' ? `Waiting for ${who}…` : mode === 'guest' ? `Joining ${who}…` : 'Connecting…';
  }
  const stuck = net === 'reconnecting' || net === 'error' || net === 'offline';
  const retry = stuck ? ` <button class="btn small ghost" data-act="retry-net">Retry</button>` : '';
  el.innerHTML = `<span class="pulse"></span> ${esc(netDetail || txt[net])}${retry}`;
}

function showGame() {
  currentView = 'game';
  closeScanner();
  app.innerHTML = `
  <main class="game">
    <header class="topbar">
      <button class="icon-btn" data-act="home" aria-label="Home">⌂</button>
      <div class="room-pill" id="room-pill"></div>
      <button class="icon-btn" data-act="more" aria-label="More">⋯</button>
    </header>
    <section class="player opp" id="p-opp"></section>
    <div class="board-area" id="board-area"><div class="board-box" id="board-box"></div></div>
    <section class="player me" id="p-me"></section>
    <div class="status-slot"><div class="status" id="status" aria-live="polite"></div><div class="offer" id="offer"></div></div>
    <div class="moves" id="moves"></div>
    <nav class="actions" id="actions"></nav>
  </main>`;
  $('#board-box').appendChild(board.el);
  areaObserver?.disconnect();
  areaObserver = new ResizeObserver(() => fitBoard());
  areaObserver.observe($('main.game'));
  fitBoard();
  renderGame(false);
  if (mode !== 'local') requestWake();
}

/**
 * Size the board to the space the rest of the layout leaves free. The player cards hug the
 * board; on tall phones the spare height collects above the action bar (thumb zone) instead
 * of as an empty band around a vertically-centered board.
 */
function fitBoard() {
  const game = document.querySelector<HTMLElement>('main.game');
  const area = document.getElementById('board-area');
  const box = document.getElementById('board-box');
  if (!game || !area || !box) return;
  const cs = getComputedStyle(game);
  const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const gap = parseFloat(cs.rowGap) || 0;
  const kids = Array.from(game.children) as HTMLElement[];
  let others = gap * Math.max(0, kids.length - 1);
  for (const k of kids) if (k !== area) others += k.getBoundingClientRect().height;
  const availH = game.clientHeight - padY - others;
  const availW = game.clientWidth - padX;
  const size = Math.max(160, Math.floor(Math.min(availW, availH) / 8) * 8);
  box.style.width = box.style.height = `${size}px`;
  area.style.height = `${size}px`;
}
addEventListener('resize', fitBoard);

function capturedHtml(pieces: PieceSymbol[], color: Side, adv: number) {
  const imgs = pieces.map((p) => `<img src="${pieceImg(color, p)}" alt="${p}">`).join('');
  return `<span class="caps">${imgs}</span>${adv > 0 ? `<span class="adv">+${adv}</span>` : ''}`;
}

function connLabel(): { cls: string; text: string } {
  if (mode === 'local') return { cls: 'local', text: 'Pass & play' };
  const up = session?.peerConnected;
  if (up) {
    const r = link?.route;
    return { cls: 'on', text: r === 'host' ? 'Same Wi-Fi' : r === 'relay' || r === 'ws-relay' ? 'Online · relay' : 'Online' };
  }
  if (net === 'offline') return { cls: 'off', text: 'You are offline' };
  if (net === 'waiting') return { cls: 'wait', text: everConnected || lastState?.moves.length ? 'Opponent away' : 'Waiting…' };
  if (net === 'error') return { cls: 'off', text: 'Connection error' };
  return { cls: 'wait', text: 'Reconnecting…' };
}

function renderGame(animate = false) {
  if (currentView !== 'game') return;
  const st = session?.state;
  if (!st) return;
  const chess = replay(st.moves);
  if (!chess) return;
  const me = myRole(st);
  const myColor = colorOf(st, me);
  const opp = otherRole(me);
  const out = outcomeOf(st, chess);
  const turnRole = roleOf(st, chess.turn());

  // orientation
  let bottom: Side;
  if (mode === 'local') bottom = settings.autoFlip ? chess.turn() : 'w';
  else bottom = myColor;
  if (manualFlip) bottom = bottom === 'w' ? 'b' : 'w';
  // Pass & play: let the move land, then turn the board to the next player.
  if (mode === 'local' && animate && settings.autoFlip && board.getOrientation() !== bottom) {
    clearTimeout(flipTimer);
    flipTimer = setTimeout(() => renderGame(false), 560);
  } else board.setOrientation(bottom);

  const hist = chess.history({ verbose: true });
  const last = hist.at(-1);
  board.set({
    fen: chess.fen(),
    lastMove: last ? { from: last.from, to: last.to } : null,
    movable: out.over ? null : mode === 'local' ? chess.turn() : myColor,
    animate,
  });

  // players: in local mode "bottom" is whoever sits at the bottom of the board
  const mat = material(chess);
  const bottomRole: Role = mode === 'local' ? roleOf(st, board.getOrientation()) : me;
  const topRole: Role = otherRole(bottomRole);
  const conn = connLabel();
  const playerHtml = (r: Role, isTop: boolean) => {
    const c = colorOf(st, r);
    const adv = c === 'w' ? mat.diff : -mat.diff;
    const active = !out.over && turnRole === r;
    const label = mode === 'local' ? nameOf(st, r) : nameOf(st, r) + (r === me ? ' (you)' : '');
    const score = mode === 'local' ? '' : `<span class="score">${fmtScore(st.score[r])}</span>`;
    return `
      <div class="avatar ${c === 'w' ? 'aw' : 'ab'} ${active ? 'turn' : ''}">${esc((nameOf(st, r)[0] || '?').toUpperCase())}</div>
      <div class="pinfo">
        <div class="pname">${esc(label)} ${score}
          ${isTop && mode !== 'local' ? `<span class="conn ${conn.cls}"><i></i>${esc(conn.text)}</span>` : ''}</div>
        <div class="pcap">${capturedHtml(mat.captured[c], c === 'w' ? 'b' : 'w', adv)}</div>
      </div>
      <div class="bubble" data-bubble="${isTop ? 'opp' : 'me'}"></div>`;
  };
  const pOpp = $('#p-opp');
  const pMe = $('#p-me');
  pOpp.innerHTML = playerHtml(topRole, true);
  pMe.innerHTML = playerHtml(bottomRole, false);
  pOpp.classList.toggle('active', !out.over && turnRole === topRole);
  pMe.classList.toggle('active', !out.over && turnRole === bottomRole);

  const pill = $('#room-pill');
  pill.innerHTML =
    mode === 'local'
      ? `<b>Pass &amp; play</b>`
      : `<span class="conn-dot ${conn.cls}"></span> ${fam ? `vs <b>${esc(labelOf(fam.other))}</b>` : `Room <b>${esc(st.room)}</b>`}${st.gameNo > 1 ? ` · Game ${st.gameNo}` : ''}`;

  // status
  let status: string;
  let cls = '';
  if (out.over) {
    status = describeOutcome(out);
    cls = 'over';
  } else if (mode === 'local') {
    status = `${chess.turn() === 'w' ? 'White' : 'Black'} to move${chess.inCheck() ? ' — check!' : ''}`;
    cls = chess.inCheck() ? 'check' : '';
  } else if (turnRole === me) {
    status = chess.inCheck() ? 'Check! Your move' : 'Your move';
    cls = chess.inCheck() ? 'check mine' : 'mine';
  } else {
    status = session?.peerConnected ? `${esc(nameOf(st, opp))} is thinking…` : `Waiting for ${esc(nameOf(st, opp))}…`;
  }
  if (mode !== 'local' && !session?.peerConnected && !out.over && net !== 'waiting')
    status += `<small>${esc(netDetail || 'Moves will sync when you reconnect')}</small>`;
  const stEl = $('#status');
  stEl.className = 'status ' + cls;
  stEl.innerHTML = status;

  // offer banner
  const offerEl = $('#offer');
  if (st.offer) {
    const o = st.offer;
    const byName = esc(nameOf(st, o.by));
    if (mode === 'local') {
      const answerer = esc(nameOf(st, otherRole(o.by)));
      offerEl.innerHTML = `<div class="banner"><span>${byName} asks for ${OFFER_TEXT[o.kind]}. ${answerer}, agree?</span>
        <button class="btn small primary" data-act="answer" data-accept="1">Yes</button>
        <button class="btn small ghost" data-act="answer" data-accept="0">No</button></div>`;
    } else if (o.by === me) {
      offerEl.innerHTML = `<div class="banner mine"><span>Your ${OFFER_NOUN[o.kind]} was sent…</span>
        <button class="btn small ghost" data-act="cancel-offer">Cancel</button></div>`;
    } else {
      offerEl.innerHTML = `<div class="banner incoming"><span><b>${byName}</b> ${o.kind === 'takeback' ? 'asks to take back a move' : o.kind === 'draw' ? 'offers a draw' : 'wants a rematch'}</span>
        <button class="btn small primary" data-act="answer" data-accept="1">Accept</button>
        <button class="btn small ghost" data-act="answer" data-accept="0">Decline</button></div>`;
    }
  } else offerEl.innerHTML = '';
  stEl.hidden = !!st.offer;

  // move list
  const sans = hist.map((m) => m.san);
  let mv = '';
  for (let i = 0; i < sans.length; i += 2) {
    mv += `<span class="mn">${i / 2 + 1}.</span><span class="mv ${i === sans.length - 1 ? 'cur' : ''}">${esc(sans[i])}</span>`;
    if (sans[i + 1]) mv += `<span class="mv ${i + 1 === sans.length - 1 ? 'cur' : ''}">${esc(sans[i + 1])}</span>`;
  }
  const movesEl = $('#moves');
  movesEl.innerHTML = mv || '<span class="muted small">Moves will appear here</span>';
  movesEl.scrollLeft = movesEl.scrollWidth;

  // actions
  const actEl = $('#actions');
  const pending = !!st.offer;
  if (out.over) {
    const rematchOffered = st.offer?.kind === 'rematch';
    const rematchLabel = mode === 'local' ? 'New game' : rematchOffered ? (st.offer!.by === me ? 'Rematch sent…' : 'Accept rematch') : 'Rematch';
    actEl.innerHTML = `
      <button class="act wide primary" data-act="rematch" ${rematchOffered && st.offer!.by === me ? 'disabled' : ''}>🔁<span>${rematchLabel}</span></button>
      <button class="act" data-act="result">🏁<span>Result</span></button>
      ${mode !== 'local' ? `<button class="act" data-act="emote">😀<span>React</span></button>${chatBtnHtml()}` : ''}
      <button class="act" data-act="flip">⇅<span>Flip</span></button>`;
  } else {
    const tbOk = takebackPlies(st, mode === 'local' ? roleOf(st, chess.turn() === 'w' ? 'b' : 'w') : me) > 0 && !pending;
    actEl.innerHTML = `
      <button class="act" data-act="takeback" ${tbOk ? '' : 'disabled'}>↶<span>Takeback</span></button>
      <button class="act" data-act="draw" ${pending || !st.moves.length ? 'disabled' : ''}>½<span>Draw</span></button>
      <button class="act" data-act="resign">⚑<span>Resign</span></button>
      ${mode !== 'local' ? `<button class="act" data-act="emote">😀<span>React</span></button>${chatBtnHtml()}` : ''}
      <button class="act" data-act="flip">⇅<span>Flip</span></button>`;
  }
}

function fmtScore(n: number) {
  const whole = Math.floor(n);
  return n - whole ? (whole ? `${whole}½` : '½') : String(n);
}

function showResult(st: MatchState) {
  if (currentView !== 'game') return;
  const out = outcomeOf(st);
  if (!out.over) return;
  const reveal = () => showResultSheet(st, out);
  if (out.reason === 'checkmate' && out.winner) playCelebration(st, out.winner, reveal);
  else reveal();
}

function showResultSheet(st: MatchState, out: ReturnType<typeof outcomeOf>) {
  if (currentView !== 'game' || !out.over) return;
  const me = myRole(st);
  let headline = 'Draw';
  let emoji = '🤝';
  if (out.winner) {
    if (mode === 'local') {
      headline = `${out.winner === 'w' ? 'White' : 'Black'} wins!`;
      emoji = '🏆';
    } else if (out.winner === colorOf(st, me)) {
      headline = 'You win!';
      emoji = '🏆';
    } else {
      headline = `${esc(nameOf(st, otherRole(me)))} wins`;
      emoji = '🤝';
    }
  }
  const score = mode === 'local' ? '' : `<div class="scoreline"><span>${esc(nameOf(st, 'host'))}</span><b>${fmtScore(st.score.host)} – ${fmtScore(st.score.guest)}</b><span>${esc(nameOf(st, 'guest'))}</span></div>`;
  const s = sheet(
    `<div class="result"><div class="big-emoji">${emoji}</div><h2>${headline}</h2><p class="muted">${esc(describeOutcome(out))}</p>${score}
      <div class="row gap">
        <button class="btn ghost" data-close>View board</button>
        <button class="btn primary" data-r="rematch">${mode === 'local' ? 'New game' : 'Rematch'}</button>
      </div>
      <button class="btn link" data-r="pgn">Share game (PGN)</button></div>`,
    { cls: 'result-sheet' },
  );
  if (out.winner && (mode === 'local' || out.winner === colorOf(st, me))) confetti();
  s.el.querySelector<HTMLButtonElement>('[data-r="rematch"]')!.onclick = () => {
    s.close();
    doAction('rematch');
  };
  s.el.querySelector<HTMLButtonElement>('[data-r="pgn"]')!.onclick = () => sharePgn(st);
}

async function sharePgn(st: MatchState) {
  const out = outcomeOf(st);
  const w = roleOf(st, 'w');
  const pgn = pgnOf(st.moves, {
    Event: APP_NAME,
    Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
    White: nameOf(st, w),
    Black: nameOf(st, otherRole(w)),
    Result: out.over ? (out.winner === 'w' ? '1-0' : out.winner === 'b' ? '0-1' : '1/2-1/2') : '*',
  });
  try {
    if (navigator.share) await navigator.share({ title: APP_NAME, text: pgn });
    else {
      await navigator.clipboard.writeText(pgn);
      toast('PGN copied');
    }
  } catch {
    /* cancelled */
  }
}

function confetti() {
  const host = document.createElement('div');
  host.className = 'confetti';
  const colors = ['#8b5cf6', '#22d3ee', '#f472b6', '#facc15', '#34d399'];
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('i');
    p.style.left = Math.random() * 100 + '%';
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = Math.random() * 0.5 + 's';
    p.style.setProperty('--dx', (Math.random() * 2 - 1) * 120 + 'px');
    p.style.setProperty('--rot', Math.random() * 720 + 'deg');
    host.appendChild(p);
  }
  document.body.appendChild(host);
  setTimeout(() => host.remove(), 3200);
}

function showEmote(who: 'opp' | 'me', e: string) {
  const b = document.querySelector<HTMLElement>(`[data-bubble="${who}"]`);
  if (who === 'opp') {
    play('emote');
    buzz('tap');
  }
  if (!b) {
    toast(esc(e));
    return;
  }
  b.textContent = e;
  b.classList.remove('show');
  void b.offsetWidth;
  b.classList.add('show');
}

// ------------------------------------------------------------------ actions
async function doAction(act: string, el?: HTMLElement) {
  const st = session?.state;
  const me = st ? myRole(st) : 'host';
  const gid = st?.gameId ?? '';
  const send = (a: Action, by?: Role) => session?.act(a, by);
  switch (act) {
    case 'play': {
      const who = el?.dataset.who;
      if (isPersonId(who)) startFamily(who);
      return;
    }
    case 'iam': {
      const who = el?.dataset.who;
      if (!isPersonId(who)) return;
      profile = { ...profile, me: who };
      store.saveFamily(profile);
      const next = pendingPlay;
      pendingPlay = null;
      if (next && next !== who) return startFamily(next);
      return showHome();
    }
    case 'who':
      return showPicker();
    case 'rename':
      return openRename();
    case 'more-ways':
      codesOpen = true;
      return showHome();
    case 'create':
      return openCreate();
    case 'join':
      return openJoin();
    case 'local': {
      const saved = store.local();
      if (saved && !outcomeOf(saved).over) return startLocal(saved);
      return openLocal();
    }
    case 'resume-online': {
      const s = store.online();
      if (!s) return;
      return resumeSaved(s);
    }
    case 'settings':
      return openSettings();
    case 'about':
      return openAbout();
    case 'install':
      installEvt?.prompt();
      installEvt = null;
      return;
    case 'retry-net':
      transport?.wake();
      return;
    case 'home':
      clearPendingJoin();
      teardown();
      return showHome();
    case 'leave': {
      if (mode !== 'local' && st && st.moves.length && !outcomeOf(st).over) {
        // Only promise a resume if the latest save actually landed.
        const body = store.savesWorking()
          ? 'The game stays saved on this phone. You can resume it from the home screen (starting or joining another online game replaces it).'
          : "This phone couldn't save the game, so leaving will lose it.";
        const ok = await confirmSheet('Leave this game?', body, 'Leave', { danger: !store.savesWorking() });
        if (!ok) return;
      } else if (mode !== 'local') store.saveOnline(null);
      clearPendingJoin();
      teardown();
      return showHome();
    }
    case 'share':
    case 'copy': {
      const room = st?.room ?? '';
      const url = fam ? playLink(`${location.origin}${location.pathname}`, fam.me) : shareUrl(room);
      const text = fam ? `${labelOf(fam.me)} is waiting to play chess! Tap to join:` : `Play chess with me on ${APP_NAME}! Room code ${room}`;
      if (act === 'share' && navigator.share) {
        try {
          await navigator.share({ title: APP_NAME, text, url });
        } catch {
          /* cancelled */
        }
        return;
      }
      try {
        await navigator.clipboard.writeText(url);
        toast('Link copied');
      } catch {
        prompt('Copy this link', url);
      }
      return;
    }
    case 'flip':
      manualFlip = !manualFlip;
      return renderGame();
    case 'more':
      return openMore();
    case 'result':
      if (st) showResult(st);
      return;
    case 'emote':
      return openEmotes();
    case 'chat':
      return openChat();
    case 'takeback': {
      if (!st) return;
      if (mode === 'local') {
        const asker = otherRole(me); // the player who just moved
        if (send({ a: 'offer', gameId: gid, kind: 'takeback' }, asker)) send({ a: 'answer', gameId: gid, kind: 'takeback', accept: true }, me);
        return;
      }
      if (send({ a: 'offer', gameId: gid, kind: 'takeback' })) toast('Takeback request sent');
      return;
    }
    case 'draw': {
      if (!st) return;
      if (mode === 'local') {
        const ok = await confirmSheet('Agree to a draw?', 'Both players agree to end the game as a draw.', 'Draw');
        if (ok && send({ a: 'offer', gameId: gid, kind: 'draw' }, 'host')) send({ a: 'answer', gameId: gid, kind: 'draw', accept: true }, 'guest');
        return;
      }
      const ok = await confirmSheet('Offer a draw?', `${esc(nameOf(st, otherRole(me)))} can accept or decline.`, 'Offer draw');
      if (ok && send({ a: 'offer', gameId: gid, kind: 'draw' })) toast('Draw offer sent');
      return;
    }
    case 'resign': {
      if (!st) return;
      const who = mode === 'local' ? `${colorOf(st, me) === 'w' ? 'White' : 'Black'} resigns?` : 'Resign this game?';
      const ok = await confirmSheet(who, 'This ends the game as a loss.', 'Resign', { danger: true });
      if (ok) send({ a: 'resign', gameId: gid }, me);
      return;
    }
    case 'answer': {
      if (!st?.offer) return;
      const accept = el?.dataset.accept === '1';
      send({ a: 'answer', gameId: gid, kind: st.offer.kind, accept }, mode === 'local' ? otherRole(st.offer.by) : me);
      return;
    }
    case 'cancel-offer':
      if (st?.offer) send({ a: 'cancel', gameId: gid, kind: st.offer.kind });
      return;
    case 'rematch': {
      if (!st) return;
      if (mode === 'local') {
        closeAllSheets();
        store.saveLocal(null);
        return startLocal(null);
      }
      if (st.offer?.kind === 'rematch' && st.offer.by !== me) send({ a: 'answer', gameId: gid, kind: 'rematch', accept: true });
      else if (!st.offer && send({ a: 'offer', gameId: gid, kind: 'rematch' })) toast('Rematch offer sent');
      return;
    }
  }
}

app.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!el || (el as HTMLButtonElement).disabled) return;
  buzz('tap');
  void doAction(el.dataset.act!, el);
});

// ------------------------------------------------------------------ sheets
function nameField() {
  return `<label class="field"><span>Your name</span><input id="f-name" maxlength="20" autocomplete="nickname" placeholder="e.g. Dad, Sam" value="${esc(settings.name)}"></label>`;
}
function saveName(root: HTMLElement) {
  const v = root.querySelector<HTMLInputElement>('#f-name')?.value.trim() ?? '';
  if (v !== settings.name) {
    settings.name = v;
    store.saveSettings(settings);
  }
}

function openLocal() {
  let white: Persona = settings.persona || '';
  let black: Persona = white === 'dad' ? 'kid' : white === 'kid' ? 'dad' : '';
  const row = (side: 'w' | 'b', val: Persona) =>
    `<div class="field"><span>${side === 'w' ? 'White is' : 'Black is'}</span><div class="seg" data-side="${side}">
      <button data-p="dad" class="${val === 'dad' ? 'on' : ''}">Dad</button>
      <button data-p="" class="${val === '' ? 'on' : ''}">Skip</button>
      <button data-p="kid" class="${val === 'kid' ? 'on' : ''}">Kid</button>
    </div></div>`;
  const s = sheet(`<h2>Pass &amp; play</h2>${row('w', white)}${row('b', black)}
    <button class="btn primary big" id="go">Start</button>`);
  s.el.querySelectorAll<HTMLButtonElement>('.seg button').forEach((b) =>
    b.addEventListener('click', () => {
      const side = (b.parentElement as HTMLElement).dataset.side;
      const v = (b.dataset.p ?? '') as Persona;
      if (side === 'w') white = v; else black = v;
      b.parentElement!.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    }),
  );
  s.el.querySelector<HTMLButtonElement>('#go')!.onclick = () => {
    s.close();
    resultShownFor = '';
    startLocal(newMatch({ room: '', hostColor: 'w', hostName: 'White', guestName: 'Black', hostPersona: white, guestPersona: black }));
  };
}

function openCreate() {
  let color: 'w' | 'b' | 'r' = 'w';
  const s = sheet(`
    <h2>New online game</h2>
    ${nameField()}
    ${personaSeg('p-seg', settings.persona)}
    <div class="field"><span>You play</span>
      <div class="seg" id="seg">
        <button data-c="w" class="on"><img src="${pieceImg('w', 'k')}" alt="">White</button>
        <button data-c="r">🎲 Random</button>
        <button data-c="b"><img src="${pieceImg('b', 'k')}" alt="">Black</button>
      </div></div>
    <button class="btn primary big" id="go">Create room</button>`);
  bindPersona(s.el, 'p-seg');
  s.el.querySelectorAll<HTMLButtonElement>('#seg button').forEach((b) =>
    b.addEventListener('click', () => {
      color = b.dataset.c as typeof color;
      s.el.querySelectorAll('#seg button').forEach((x) => x.classList.toggle('on', x === b));
    }),
  );
  s.el.querySelector<HTMLButtonElement>('#go')!.onclick = () => {
    saveName(s.el);
    const hostColor: Side = color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : color;
    s.close();
    resultShownFor = '';
    startHost(newMatch({ room: newRoomCode(), hostColor, hostName: settings.name || 'Host', hostPersona: settings.persona }));
  };
}

function openJoin(prefill = '') {
  let joining = false;
  const s = sheet(
    `
    <h2>Join a game</h2>
    ${nameField()}
    ${personaSeg('p-seg', settings.persona)}
    <label class="field"><span>Room code</span>
      <input id="f-code" class="code-input" maxlength="8" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" inputmode="text" placeholder="ABCDE" value="${esc(prefill)}"></label>
    <div class="row gap">
      <button class="btn secondary" id="scan">📷 Scan QR</button>
      <button class="btn primary" id="go">Join</button>
    </div>
    <div class="scanner" id="scanner" hidden><video playsinline muted></video><div class="scan-frame"></div><p class="muted small" id="scan-msg">Point at the QR code on the other phone</p></div>`,
    {
      onClose: () => {
        closeScanner();
        if (!joining) clearPendingJoin(); // dismissed: forget the share-link join
      },
    },
  );
  bindPersona(s.el, 'p-seg');
  const input = s.el.querySelector<HTMLInputElement>('#f-code')!;
  input.addEventListener('input', () => {
    const p = input.selectionStart;
    input.value = normalizeCode(input.value);
    input.setSelectionRange(p, p);
  });
  const go = () => {
    const code = normalizeCode(input.value);
    if (!isRoomCode(code)) {
      toast('Codes are 5 letters/numbers, like K7QXM');
      input.focus();
      play('illegal');
      return;
    }
    saveName(s.el);
    joining = true;
    if (code !== prefill) clearPendingJoin();
    s.close();
    const saved = store.online();
    resultShownFor = '';
    startGuest(code, saved && saved.room === code && saved.role === 'guest' ? saved.state : null);
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  s.el.querySelector<HTMLButtonElement>('#go')!.onclick = go;
  s.el.querySelector<HTMLButtonElement>('#scan')!.onclick = async () => {
    const box = s.el.querySelector<HTMLDivElement>('#scanner')!;
    box.hidden = false;
    closeScanner();
    scanHandle = await startScan(
      box.querySelector('video')!,
      (text) => {
        const code = codeFromText(text);
        if (code) {
          input.value = code;
          buzz('notify');
          box.hidden = true;
          go();
        } else toast(`That QR is not a ${APP_SHORT_NAME} room`);
      },
      (msg) => {
        s.el.querySelector('#scan-msg')!.textContent = msg;
      },
    );
  };
  if (!prefill) setTimeout(() => input.focus(), 300);
}
function closeScanner() {
  scanHandle?.stop();
  scanHandle = null;
}

// ------------------------------------------------------------------ chat
function chatRoom(): string {
  return session?.state?.room ?? (session as GuestSession | null)?.room ?? '';
}
function loadChat(room: string, role: Role) {
  const c = store.chat(room);
  // Lines are stored as host/guest; if this phone has the other seat now, "mine" and "theirs" swap.
  chatLines = c.as && c.as !== role ? c.lines.map((l) => ({ ...l, from: flipRole(l.from) })) : c.lines;
  chatUnread = c.unread;
}
function persistChat() {
  const room = chatRoom();
  if (room) store.saveChat({ room, lines: chatLines, unread: chatUnread, as: mode === 'host' || mode === 'guest' ? mode : undefined });
}
function pushChat(from: Role, text: string): ChatLine {
  const line: ChatLine = { from, text, at: Date.now() };
  chatLines.push(line);
  if (chatLines.length > CHAT_KEEP) chatLines = chatLines.slice(-CHAT_KEEP);
  return line;
}
function chatBtnHtml(): string {
  const n = chatUnread;
  const badge = n ? `<i class="badge">${n > 9 ? '9+' : n}</i>` : '';
  return `<button class="act chat" data-act="chat" aria-label="Chat${n ? `, ${n} unread` : ''}">💬<span>Chat</span>${badge}</button>`;
}
function updateChatBadge() {
  const b = document.querySelector<HTMLElement>('.act.chat');
  if (!b) return;
  b.querySelector('.badge')?.remove();
  b.setAttribute('aria-label', `Chat${chatUnread ? `, ${chatUnread} unread` : ''}`);
  if (chatUnread) b.insertAdjacentHTML('beforeend', `<i class="badge">${chatUnread > 9 ? '9+' : chatUnread}</i>`);
}

function onChatIn(text: string) {
  const st = session?.state;
  if (!st || mode === 'local' || mode === null) return;
  const from = otherRole(myRole(st));
  const line = pushChat(from, text);
  if (chatSheet && chatAppend) {
    chatAppend(line); // being read right now
    play('emote');
  } else {
    chatUnread++;
    play('notify');
    buzz('notify');
    const preview = text.length > 60 ? text.slice(0, 57) + '…' : text;
    document.querySelectorAll('.toast.chat-toast').forEach((t) => t.remove()); // one preview at a time, so the board's top edge stays clear
    toast(`💬 <b>${esc(nameOf(st, from))}</b>: ${esc(preview)}`, { ms: 4200, cls: 'chat-toast', action: { label: 'Open', run: () => openChat() } });
  }
  persistChat();
  updateChatBadge();
}

function openChat() {
  const st = session?.state;
  if (!st || mode === 'local' || mode === null || chatSheet) return;
  const me = myRole(st);
  const them = otherRole(me);
  const oppPersona = st.personas?.[them] || '';
  const s = sheet(
    `<div class="chat-head"><h2>Chat</h2><small class="muted">with ${esc(nameOf(st, them))}</small></div>
     <div class="chat-log" id="chat-log" role="log" aria-live="polite"></div>
     <div class="taunts">${taunts(oppPersona).map((t) => `<button type="button" class="chip" data-taunt="${esc(t)}">${esc(t)}</button>`).join('')}</div>
     <form class="chat-form" id="chat-form" autocomplete="off">
       <input id="chat-in" maxlength="140" enterkeyhint="send" autocomplete="off" autocapitalize="sentences" placeholder="Say something…" aria-label="Message">
       <button class="btn primary" type="submit" id="chat-send">Send</button>
     </form>`,
    {
      cls: 'chat',
      onClose: () => {
        chatSheet = null;
        chatAppend = null;
        vv?.removeEventListener('resize', fit);
        vv?.removeEventListener('scroll', fit);
      },
    },
  );
  chatSheet = s;
  document.querySelectorAll('.toast.chat-toast').forEach((t) => t.remove());
  const back = s.el.parentElement as HTMLElement;
  back.classList.add('chat-back');
  const log = s.el.querySelector<HTMLElement>('#chat-log')!;
  const input = s.el.querySelector<HTMLInputElement>('#chat-in')!;
  const stick = () => {
    log.scrollTop = log.scrollHeight;
  };
  const add = (l: ChatLine) => {
    log.querySelector('.chat-empty')?.remove();
    const mine = l.from === me;
    const row = document.createElement('div');
    row.className = 'msg ' + (mine ? 'me' : 'opp');
    const who = document.createElement('small');
    who.textContent = mine ? 'You' : nameOf(st, l.from);
    const body = document.createElement('span');
    body.textContent = l.text;
    row.append(who, body);
    log.appendChild(row);
    stick();
  };
  chatAppend = add;
  if (!chatLines.length) log.innerHTML = '<p class="muted small chat-empty">No messages yet. Trash talk responsibly. 😏</p>';
  else chatLines.forEach(add);

  // Keep the sheet above the on-screen keyboard (iOS Safari does not resize fixed layouts).
  const vv = window.visualViewport;
  function fit() {
    if (!vv) return;
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    back.style.setProperty('--kb', kb + 'px');
    back.style.setProperty('--vvh', Math.round(vv.height) + 'px');
    back.classList.toggle('kb', kb > 80);
    stick();
  }
  vv?.addEventListener('resize', fit);
  vv?.addEventListener('scroll', fit);
  fit();

  const send = (raw: string) => {
    const r = session?.chat(raw);
    if (!r) return false;
    if (!r.ok) {
      if (r.reason === 'offline') toast("Can't reach your opponent right now, so that wasn't sent", { ms: 3000 });
      else if (r.reason === 'limited') toast('Easy there, one message at a time 😅', { ms: 1800 });
      return false;
    }
    const line = pushChat(me, r.text);
    chatAppend?.(line);
    persistChat();
    return true;
  };
  s.el.querySelector<HTMLFormElement>('#chat-form')!.addEventListener('submit', (e) => {
    e.preventDefault();
    if (send(input.value)) input.value = '';
    input.focus({ preventScroll: true }); // keep the keyboard up
  });
  // Tapping Send or a taunt must not blur the input (that would drop the iOS keyboard).
  s.el.querySelectorAll<HTMLElement>('#chat-send, [data-taunt]').forEach((b) => b.addEventListener('pointerdown', (e) => e.preventDefault()));
  s.el.querySelectorAll<HTMLButtonElement>('[data-taunt]').forEach((b) => b.addEventListener('click', () => void send(b.dataset.taunt!)));

  chatUnread = 0;
  persistChat();
  updateChatBadge();
  requestAnimationFrame(stick);
}

function openEmotes() {
  const s = sheet(`<h2>Send a reaction</h2><div class="emotes">${EMOTES.map((e) => `<button data-e="${e}">${e}</button>`).join('')}</div>`, { cls: 'compact' });
  s.el.querySelectorAll<HTMLButtonElement>('[data-e]').forEach((b) =>
    b.addEventListener('click', () => {
      session?.emote(b.dataset.e!);
      showEmote('me', b.dataset.e!);
      s.close();
    }),
  );
}

function openMore() {
  const st = session?.state;
  const s = sheet(`
    <h2>Game menu</h2>
    <div class="menu">
      ${mode !== 'local' && st ? `<button data-m="share">📤 Share ${fam ? 'my link' : 'room link'} ${fam ? '' : `<small>${esc(st.room)}</small>`}</button>` : ''}
      ${st?.moves.length ? `<button data-m="pgn">📋 Share game (PGN)</button>` : ''}
      <button data-m="sound">${settings.sound ? '🔊 Sound on' : '🔇 Sound off'}</button>
      <button data-m="settings">⚙️ Settings &amp; themes</button>
      ${mode === 'local' ? `<button data-m="newlocal">♻️ Start over</button>` : ''}
      <button data-m="leave" class="danger-text">🚪 ${mode === 'local' ? 'Back to home' : 'Leave game'}</button>
    </div>`, { cls: 'compact' });
  s.el.querySelectorAll<HTMLButtonElement>('[data-m]').forEach((b) =>
    b.addEventListener('click', async () => {
      const m = b.dataset.m;
      s.close();
      if (m === 'share') void doAction('share');
      if (m === 'pgn' && st) void sharePgn(st);
      if (m === 'sound') {
        settings.sound = !settings.sound;
        store.saveSettings(settings);
        applySettings();
        toast(settings.sound ? 'Sound on' : 'Sound off', { ms: 1200 });
      }
      if (m === 'settings') openSettings();
      if (m === 'newlocal' && (await confirmSheet('Start over?', 'This clears the current pass-and-play game.', 'Start over', { danger: true }))) {
        store.saveLocal(null);
        startLocal(null);
      }
      if (m === 'leave') {
        if (mode === 'local') {
          teardown();
          showHome();
        } else void doAction('leave');
      }
    }),
  );
}

function openSettings() {
  const toggle = (id: keyof Settings, label: string, hint = '') =>
    `<label class="toggle"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" data-k="${id}" ${settings[id] ? 'checked' : ''}><i></i></label>`;
  const s = sheet(
    `
    <h2>Settings</h2>
    ${nameField()}
    ${personaSeg('p-seg', settings.persona)}
    <div class="field"><span>Board theme</span>
      <div class="themes">${THEMES.map(
        (t) => `<button data-theme="${t.id}" class="${settings.theme === t.id ? 'on' : ''}" aria-label="${t.name}">
          <span class="sw" style="--l:${t.light};--d:${t.dark}"></span>${t.name}</button>`,
      ).join('')}</div></div>
    ${toggle('sound', 'Sounds')}
    ${toggle('haptics', 'Vibration', isIOS ? 'Not available on iPhone' : '')}
    ${toggle('coords', 'Board coordinates')}
    ${toggle('autoFlip', 'Auto-flip in pass & play')}
    <details class="adv"><summary>Advanced connection</summary>
      <p class="muted small">Only needed if the two phones can't connect (some cellular or school networks block direct links). Changes apply to the next game you start or resume.</p>
      <label class="field"><span>TURN server URL(s)</span><input data-t="turnUrl" placeholder="turn:example.com:3478" value="${esc(settings.turnUrl)}"></label>
      <div class="row gap"><label class="field"><span>Username</span><input data-t="turnUser" value="${esc(settings.turnUser)}"></label>
      <label class="field"><span>Password</span><input data-t="turnPass" type="password" value="${esc(settings.turnPass)}"></label></div>
      <label class="field"><span>WebSocket relay URL (both phones)</span><input data-t="relayUrl" placeholder="wss://relay.example.workers.dev" value="${esc(settings.relayUrl)}"></label>
    </details>
    <button class="btn primary big" data-close>Done</button>`,
    {
      onClose: () => {
        saveName(s.el);
        s.el.querySelectorAll<HTMLInputElement>('[data-t]').forEach((i) => ((settings as any)[i.dataset.t!] = i.value.trim()));
        store.saveSettings(settings);
        const st = session?.state;
        if (st && mode && mode !== 'local')
          session?.act({ a: 'name', name: settings.name, persona: settings.persona });
        renderGame();
      },
    },
  );
  bindPersona(s.el, 'p-seg');
  s.el.querySelectorAll<HTMLButtonElement>('[data-theme]').forEach((b) =>
    b.addEventListener('click', () => {
      settings.theme = b.dataset.theme as ThemeId;
      s.el.querySelectorAll('[data-theme]').forEach((x) => x.classList.toggle('on', x === b));
      store.saveSettings(settings);
      applySettings();
    }),
  );
  s.el.querySelectorAll<HTMLInputElement>('[data-k]').forEach((i) =>
    i.addEventListener('change', () => {
      (settings as any)[i.dataset.k!] = i.checked;
      store.saveSettings(settings);
      applySettings();
      renderGame();
      if (i.dataset.k === 'haptics' && i.checked) buzz('notify');
    }),
  );
}

function openAbout() {
  sheet(
    `<h2>${esc(APP_NAME)} <small class="muted">v${__APP_VERSION__}</small></h2>
    <p>Two phones, one game. Moves travel directly between the phones over WebRTC; a free public matchmaker (PeerJS) just introduces them.</p>
    <p class="muted small"><b>Privacy:</b> no accounts, no ads, no analytics. Names and games are stored only on your phones.</p>
    <p class="muted small"><b>Credits:</b> chess pieces by Colin M.L. Burnett (“cburnett”), via Wikimedia Commons / lichess, used under the BSD license (triple-licensed GFDL/BSD/GPL). Rules by chess.js (BSD-2-Clause). Networking by PeerJS (MIT). QR by qrcode-generator (MIT) and jsQR (Apache-2.0).</p>
    <button class="btn primary big" data-close>Close</button>`,
  );
}

// ------------------------------------------------------------------ platform glue
async function requestWake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLock) {
      wakeLock = await (navigator as any).wakeLock.request('screen');
      wakeLock.addEventListener?.('release', () => (wakeLock = null));
    }
  } catch {
    wakeLock = null;
  }
}
function releaseWake() {
  try {
    wakeLock?.release();
  } catch {
    /* ignore */
  }
  wakeLock = null;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    transport?.wake();
    if (currentView === 'game' && mode !== 'local') void requestWake();
  }
});
addEventListener('online', () => transport?.wake());
addEventListener('pageshow', () => transport?.wake());
addEventListener('pointerdown', unlockAudio, { capture: true });
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvt = e;
  if (currentView === 'home') showHome();
});

/** Join from a share link (#join=CODE) or from a join stashed before a reload. */
function handleHash(): boolean {
  const play = personFromHash(location.hash);
  if (play) {
    history.replaceState(null, '', location.pathname + location.search);
    if (!profile.me) {
      pendingPlay = play; // pick who you are first, then we go straight into the game
      showPicker();
    } else if (play === profile.me) {
      showHome();
      toast(`That link is for someone else. You're ${esc(labelOf(profile.me))}.`, { ms: 4000 });
    } else startFamily(play);
    return true;
  }
  const fromHash = codeFromText(location.hash);
  if (fromHash) {
    stashPendingJoin(fromHash); // survives any reload until the join completes or is abandoned
    history.replaceState(null, '', location.pathname + location.search);
  }
  const code = fromHash ?? pendingJoin();
  if (!code) return false;
  const saved = store.online();
  if (saved && saved.room === code) {
    if (saved.role === 'host' && saved.state) {
      clearPendingJoin();
      startHost(saved.state);
    } else startGuest(code, saved.state);
    return true;
  }
  if (!settings.name) {
    showHome();
    openJoin(code);
    return true;
  }
  startGuest(code, null);
  return true;
}
addEventListener('hashchange', () => {
  if (location.hash.includes('join=') || location.hash.includes('play=')) {
    closeAllSheets();
    handleHash();
  }
});

function registerSW() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  void registerServiceWorker(navigator.serviceWorker, () => location.reload(), (w) =>
    toast('A new version is ready', { ms: 15000, action: { label: 'Update', run: () => w.postMessage({ type: 'SKIP_WAITING' }) } }),
  );
}

// ------------------------------------------------------------------ boot
applySettings();
registerSW();
if (!handleHash()) {
  const saved = store.online();
  // Jump straight back into an unfinished online game (e.g. after iOS killed the tab).
  if (saved && saved.state && !outcomeOf(saved.state).over && Date.now() - saved.savedAt < 1000 * 60 * 60 * 24 * 3) {
    resumeSaved(saved);
  } else showHome();
}
