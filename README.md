# Daddy's Amazing Chess App ♞♞

Special edition of the two-player chess PWA (the repo and site path remain `chess-duo`).

A two-player chess app for a family's phones. Pick who you are once, tap who you want to play, and the phones find each other with no code (room codes, links and QR still work under "Other ways to join"),
and moves go straight between the phones over WebRTC. It's an installable PWA (Android Chrome and
iPhone Safari 16.4+), with no accounts, no ads and no tracking. It also has offline **pass & play** on one phone.

## How to play

**Online, family play (two phones, no codes)**
1. First launch: pick **Who are you?** (Dad, Mom, Kid 1, Kid 2). Once per phone; **Edit names** renames them on that phone only.
2. Home shows **Play <person>**. Tap the person you want to play. The first phone to open waits ("Waiting for Mom…"); the other phone taps **Play <you>** and joins on its own. **Share link** texts a `#play=` link that opens straight into that game.
3. Play. Tap a piece then a dot, or drag it. Below the board: **Takeback** (the other player must approve),
   **Draw**, **Resign**, **React** (emoji), **Chat**, **Flip**. After the game: **Rematch** (colors swap, score is kept).
4. **Chat** opens a small sheet with the conversation, six ready-made taunts and a text box. New messages show a toast, a sound, a vibration on Android and a badge on the button. Chat is saved with the game.
5. If a phone drops (tunnel, app switch, screen lock), just reopen the app: it reconnects and resyncs on its own.
   Unfinished games resume automatically when you open the app, even if the two phones end up in the opposite host/guest seats.

**Online with a room code** (under **Other ways to join**): **Create online game** shows a 5-letter code, QR and **Share link**; the other phone uses **Join with code**, the QR, or the link.

**Pass & play**: **Pass & play** on the home screen. Works offline. The board turns to whoever moves (switch this off in Settings).

**Install**
- Android (Chrome): menu ⋮ → **Install app** (or the *Install app* button on the home screen).
- iPhone (Safari): Share ⎋ → **Add to Home Screen**. Tip: on iPhone, install first and join from *inside*
  the installed app (by code or in-app QR scan). iOS opens shared links in Safari, which has separate storage.

## Run locally

```bash
npm install
npm run dev        # http://localhost:5173 (also on your LAN IP thanks to --host)
npm test           # vitest: rules, protocol, two-peer simulation, DOM smoke test
npm run build      # type-check + production build into dist/
npm run preview    # serve dist/
```

Phones need **HTTPS** for the service worker, camera and clipboard, so test on a deployed URL
(any static host) rather than `http://192.168.x.x`. The build uses a relative base (`./`), so the same
`dist/` works at a domain root or under a sub-path like `/chess-duo/`.

## Deploy (free, static)

**GitHub Pages (recommended).** You need a free GitHub account and `gh auth login` once on this machine. Then run:

```bash
./scripts/deploy-github-pages.sh
```

It creates a **public** repo `chess-duo` under your account, pushes, and turns on Pages with the included
workflow (`.github/workflows/pages.yml`: `npm ci → npm test → npm run build → deploy dist/`). It then checks
that the site, manifest and service worker return HTTP 200. The URL is `https://<user>.github.io/chess-duo/`.

**Alternatives.** Netlify Drop or Cloudflare Pages: upload the `dist/` folder.

## How it connects (and the honest limits)

| Piece | What it does |
|---|---|
| **PeerJS public broker** (`0.peerjs.com`, free, no account) | Only *introduces* the phones (signaling). The host registers as `chessduo-v1-<code>`. If the broker is down, new connections can't start (games already connected keep going). |
| **WebRTC data channel** | Carries the moves. On the same Wi-Fi it uses the local route ("Same Wi-Fi" in the header). |
| **STUN** (Google, Cloudflare) | Lets most home and cellular networks connect directly. |
| **TURN relay** | Needed when direct links are blocked (most cellular networks use carrier-grade NAT; also school or corporate Wi-Fi, or two Android Chrome phones on the same Wi-Fi whose LAN addresses are hidden as mDNS names). Both phones carry STUN plus TURN from the first attempt (UDP, TCP and TLS on 443; `src/turn-config.ts`, currently the no-signup **turn.evan-brass.net**). A direct path is still preferred. If the first 15 s don't connect, the joining phone retries with `iceTransportPolicy: 'relay'` and shows "Connecting via relay…". The default relay is a public, best-effort server with no uptime promise; for a sturdier one, set `REMOTE_ICE_URL` in `src/turn-config.ts` (e.g. a free Metered credential) or enter your own TURN in **Settings › Advanced connection**. Open the app with `?relay=1` to force relay-only. |
| **WebSocket relay** (optional) | A second transport behind the same interface for networks where WebRTC can't work. It's off unless a relay URL is set on **both** phones. The relay is very simple: `wss://host/?room=CODE&role=host|guest`. It forwards text frames between the two roles in a room and sends `{"t":"__peer","present":true|false}` when the other side joins or leaves. Any small WebSocket server or Cloudflare Durable Object can do it; none is hosted yet. |

**State and sync.** The host phone is authoritative. Each guest action (move, offer, answer, resign) is checked with
the same pure reducer (`src/protocol.ts`), and the host replies with the full state and a revision number. Guest moves are shown
right away and snap back if the host rejects them. Both phones save the game in `localStorage`. On reconnect, the
guest sends its copy. The host adopts a longer, fully legal extension of its own history (for example, a move sent just before a
drop). A host that lost its storage recovers the game from the guest.

**Platform notes**
- **iPhone:** no vibration API, so haptics silently do nothing. Sounds start after your first tap, and the ring/silent switch can mute them.
  iOS pauses WebRTC when the app is in the background. The game reconnects when you come back, usually within a few seconds.
  Safari and the Home Screen app keep **separate** storage.
- **Screen wake lock** keeps the screen on during online games where supported. Older iOS versions ignore it in Home Screen mode.
- **Bluetooth:** not supported. Browsers can't pair two phones over Bluetooth, and iOS Safari has no Web Bluetooth.
- Takebacks after the game ends, clocks and engine analysis are not in v1.

## Project layout

```
src/family.ts      who-are-you profile, deterministic pair ids, #play links
src/game.ts        chess helpers on chess.js (outcome, material, SAN, PGN)
src/protocol.ts    match state, actions, authoritative reducer, reconnect merge, room codes, chat helpers, swapRoles
src/session.ts     HostSession / GuestSession / LocalSession over an abstract Link
src/transport.ts   PeerJS WebRTC transport (+heartbeat, redial), optional WebSocket relay, ICE config
src/board.ts       DOM board: pointer drag/tap, dots, highlights, animation, promotion picker
src/main.ts        screens, sheets, sounds/haptics hooks, PWA glue
sw-template.js     service worker (precache list injected by vite.config.ts)
test/              vitest: rules + perft, reducer, two-peer simulation (fake transport), UI smoke (happy-dom)
scripts/           icon generator (Pillow), GitHub Pages deploy script
```

## Credits and licenses

Code: MIT (see `LICENSE`).
- **Pieces:** "cburnett" set by Colin M.L. Burnett, BSD (triple-licensed GFDL/BSD/GPL). See `src/pieces/LICENSE.md`.
- **Libraries:** chess.js (BSD-2-Clause), PeerJS (MIT), qrcode-generator (MIT), jsQR (Apache-2.0).
- **App icon:** drawn with the DejaVu Sans knight glyph (free font license).
