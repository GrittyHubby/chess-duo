# Changelog

## 1.2.1 — 2026-12-05 (phones on cellular can connect)

**Fixed: two phones connected on Wi-Fi but not over cellular**
- Cause: the app's default relay, `freeturn.net`, no longer exists (its DNS name is gone), so the first connection attempt had no working relay at all. On cellular (carrier-grade NAT) a direct link usually can't form, so the connection failed. The retry relay only ran on the joining phone and used a single public server.
- Both phones now carry STUN **and** a TURN relay from the very first attempt. The relay is `turn.evan-brass.net` (no sign-up) over UDP 3478, TCP 3478 and **TLS on 443**, which strict mobile carriers allow. A direct path (same Wi-Fi etc.) is still preferred; the relay is only used when needed.
- If the first 15 seconds don't connect, the joining phone retries relay-only (`iceTransportPolicy: 'relay'`), says **"Connecting via relay…"**, and keeps retrying with a fresh connection every few seconds instead of waiting on a stale one. Coming back to the app or regaining the network (`wake`) still restarts the attempt, and a dropped game re-dials on its own.
- Relays live in one file, `src/turn-config.ts`. It can also fetch fresh credentials from a managed relay (`REMOTE_ICE_URL`, 3 s limit, static relays used if that fails); that is off for now.
- `?relay=1` on the app address forces both phones to relay-only (for testing a stubborn network).
- Tests: updated ICE tests; new `e2e/relay-only.spec.ts` connects two browsers using **only** the relay and sends a chat message and a move. With the old dead relay configured, that same test fails.

## 1.2.0 — 2026-12-02 (family play + chat)

**No more room codes (family play)**
- First launch asks **Who are you?** once (Dad, Mom, Kid 1, Kid 2) and remembers it on that phone. Names are editable locally (**Edit names**); no real names are built in.
- Home now shows **Play <person>** buttons. Two people always meet at the same PeerJS id, `chessduo-fam-v1-<hash of the sorted pair + a fixed app salt>`, so whichever phone opens first hosts and waits ("Waiting for Mom…"); the other phone finds the id taken and joins as guest automatically. If both open at the same instant, the broker gives the id to one of them and the other joins it.
- While waiting there is a **Share link** button. The link is `…/#play=<sender>` and opens straight into a game with the sender (on a phone that hasn't picked who it is yet, it asks first, then goes straight in).
- If the host leaves for good (about 10 s of failed redials), the guest takes the host seat itself, so the next phone to open joins it. The game carries on from the same position, score and offers: a phone that comes back in the other seat re-reads its saved game from that seat (`swapRoles`). Colors, moves and whose turn it is never change.
- The old room code / QR / **Join with code** flow is unchanged and still works, tucked under a small **Other ways to join** link. `CODES_VISIBLE_BY_DEFAULT` in `src/brand.ts` brings the buttons back up front.
- Not hidden-secret security: the pair id is derived from public information, so anyone who knows the scheme could dial a waiting phone and play chess or chat with it. A family-only passphrase mixed into the hash would close that (not included).

**In-game chat (online games only)**
- **Chat** button with an unread badge next to React. It opens a compact bottom sheet: transcript ("You" / the other person), a one-line input with Send, and a scrolling row of six ready-made taunts (the "Nice try" one follows who you are playing: "kid", "old man", or neutral). Emoji reactions are unchanged.
- A message that arrives while the sheet is closed shows a toast preview with an Open button, plays the notify sound, buzzes on Android and bumps the badge. Nothing is sent to a server: it rides the existing peer-to-peer link as `{ t: 'chat', text }`.
- Text is trimmed, control and bidi characters stripped, 140-character cap, shown as plain text. Light rate limit (8 per 10 s and a short gap) on send and again on receive. Not available in pass & play.
- The transcript and unread count are saved per room with the saved game, survive reloads and reconnects, and are dropped with it (new room, leaving the game). A rematch in the same room keeps the chat.
- The sheet follows the on-screen keyboard (`visualViewport`) so the input stays visible, and stays under 40% of the screen height so the board stays visible above it.
- Both phones need 1.2.0: an older phone silently ignores chat messages (the protocol version is unchanged, so games still play).

## 1.1.1 — 2026-12-01

- Home wordmark: the middle grid column is now `max-content` instead of `1fr`, and the second title line is a block so that width is the two-line title rather than a single long line. The bookend rooks stay tight against the title on a wide desktop instead of drifting to the edges of the 520px home column. The two-line phone wrap at 320–412px is unchanged. Connection / ICE code was not changed.

## 1.1.0 — 2026-12-01 (special edition)

- Retitled **Daddy's Amazing Chess App** everywhere people see the name (page title, home screen, in-app About and share text, PGN event, README). The home-screen label is **Daddy's Chess** (`short_name` in the manifest, and `apple-mobile-web-app-title`, so it fits under the icon).
- Home wordmark: a large white rook and a large black rook (the app's own cburnett pieces) bookend the title, about 2× the title's font size. On a narrow phone the title may wrap to two lines between the rooks; the rooks do not shrink below the text size.
- Connection / ICE code was not changed.
- An already-installed home-screen icon may keep the old name until it is removed and added again (especially on iOS).


## 1.0.3 — 2026-12-01 (Android-to-Android joins, texture, checkmate party)

**Android-to-Android joins stuck on "not connecting to the other phone"**
- Best evidence: two Chrome browsers hide LAN addresses as mDNS `.local` names that Android often cannot resolve. iPhone Safari typically still advertises real LAN IPs, which is why Android↔iPhone on the same Wi-Fi worked and two Androids did not. STUN hairpinning on a home router is unreliable, so they needed a TURN relay. The 1.0.2 default TURN (freeturn.net) often does not complete a TLS allocation, and the first dial gave up after 15 seconds with only "Still trying to reach the other phone…".
- **The working Android↔iPhone path is unchanged.** The first connection attempt still uses the exact 1.0.2 ICE list, PeerJS handshake (`reliable` + `json`) and 15-second timer. A relay is tried only after that attempt fails, and only on the guest phone (the host keeps listening with the same Peer). Fallback ICE adds evan-brass TURNS on 443/TCP (no signup) and an explicit TCP try of freeturn, with `iceTransportPolicy: 'relay'` and a 30-second timer.
- Clearer later-attempt messages: "Direct connection didn't work. Trying a relay…", then "Couldn't reach the other phone through a relay. Retry, or try turning Wi-Fi off and using cellular." A Retry button appears when the lobby is stuck. Broker failures say the matchmaker could not be reached.
- Tests: `test/connect.test.ts` freezes the 1.0.2 ICE list and the fallback policy. Playwright `e2e/chrome-webkit-path.spec.ts` launches Chromium (local IPs visible, like Safari on a LAN) as host and WebKit as guest, asserts they connect on the **direct** path (`usedFallback === false`) and that e2e4 appears on both boards.

**Board texture**
- Subtle wood-grain / varnish shading on light and dark squares (CSS only). Pieces get a soft highlight and shadow. The 64-square color test still passes (a1/h8 dark, h1/a8 light in both orientations).

**Checkmate celebration**
- After checkmate, a short original CSS/SVG "Dad wins" or "Kid wins" overlay (the winner dominating). Each player picks Dad / Kid / Skip on create, join, settings, or pass-and-play; it's saved in localStorage and sent in the hello handshake (`persona`). If roles are missing or both the same, a generic checkmate trophy plays. Both phones show the winner's animation. Tap to skip; `prefers-reduced-motion` jumps to the result sheet.

**Install from an invite link**
- The `#join=` hash is still stripped (and stashed) before install, so iOS Add to Home Screen and the Android install prompt get the clean app URL (`start_url` / SW scope `./`). The lobby now also shows the install / Add to Home Screen hint, since guests arriving from a link never see the home screen.


## 1.0.2 — 2026-12-01 (outside review claims checked)

An outside review (written against a different, earlier build) raised four claims. Each was checked against this code:

- **Board colors reversed: not reproduced.** a1 and h8 are dark and h1 and a8 light in both orientations. Added `test/board.test.ts` to check all 64 squares and each side's bottom-left corner, so it stays that way.
- **One installation deleting another's offline cache: real (latent).** The service worker deleted every `chess-duo-*` cache except its own, so two builds under different sub-paths of the same origin (e.g. two projects on `<user>.github.io`) would wipe each other.
  - Cache names now include the exact registration scope (`chess-duo|<scope>|<version>`). Cleanup only touches this scope's old versions, and lookups read only this scope's cache.
  - The unscoped 1.0.0/1.0.1 cache names are removed once, as a migration.
  - New `test/sw.test.ts` runs the worker in a vm with an origin-wide fake CacheStorage across two sub-paths. It fails on 1.0.1.
- **Drag handling: partly real.** Pointer capture, `pointercancel`/`lostpointercapture` cleanup and the 6 px tap-vs-drag threshold were already in place, and nothing is redrawn mid-gesture. The gap was multi-touch: a second finger during a drag could select or even move a piece, and its `pointercancel` ended the first finger's drag.
  - Now only one gesture is handled at a time, and cancel/lost-capture events must match the dragging pointer.
  - Tests cover a second finger during a drag (fails on 1.0.1), and jitter-as-tap plus cancel snapping the piece back.
- **Misleading "game saved" message: partly real.** No such notice existed, but the Leave dialog always said the game "stays saved", even though save failures (private browsing, full storage) were silently swallowed.
  - Saves now report success, and the first failure shows a warning that the game can't be saved.
  - The Leave dialog only promises a resume when the latest save actually worked, and mentions that starting or joining another online game replaces the saved one.
  - New `test/save-status.test.ts` fails on 1.0.1.


## 1.0.1 — 2026-12-01 (QA fixes for 78b83d2)

**P1: share links keep their join on a first visit**
- The page now reloads on `controllerchange` only if it was already controlled before registering (an accepted update). Previously the first service-worker install's `clients.claim()` reloaded the page and dropped the join. Registration moved to `src/pwa.ts`.
- The `#join=CODE` from a link is saved in `sessionStorage` (10-minute TTL) before the hash is stripped, and picked up again on load. It's cleared once the guest syncs, or when the user leaves, goes home, or closes the join sheet.
- Tests: `test/pwa.test.ts` covers no reload on first install, one reload after an update, and the stash/TTL. `test/sharelink.test.ts` boots the real app from `#join=`, reloads, and checks the join is still there, both with and without a saved name.

**P2: host validates guest input**
- New `isAction()` guard (whitelisted `a`, offer kinds limited to draw/takeback/rematch, typed `gameId`/`ply`/`uci`/`accept`/`name`). `reduce()` returns `bad-action` for anything else, including unknown types, and never throws. `HostSession` sends back the authoritative state for junk.
- `sanitizeName()` turns anything that isn't a string into '', removes control characters and keeps at most 20 characters. It's used for `name` actions and hello names.
- `isMatchState()` now also checks names, score, offer and result before a guest accepts a state.
- When the host's state is fresh (rev 0, e.g. a new room or lost storage), it takes only the game id and the re-validated moves from the guest. The host keeps its own colors, names and score, and never adopts a result from the guest.
- Added QA's `test/qa/abuse.test.ts` (all 7 pass), plus 5 more hardening tests.

**P3: polish**
- The loser's result sheet shows 🤝 instead of 😤.
- Tall portrait screens: the board is sized to the space the other rows leave free, with the player cards right against it. Spare height now goes above the action bar instead of an empty band above the board.


## 1.0.0 — 2026-12-01 (first playable drop)

**Rules**
- Full chess rules via chess.js: castling (incl. through/out of check), en passant, promotion with an on-board picker (Q/N/R/B), check, checkmate, stalemate, threefold repetition, 50-move rule, insufficient material. Illegal moves are impossible to make (and are re-validated by the host).

**Two-phone play**
- Create a game → 5-character room code (no 0/O/1/I/L), a share link (`#join=CODE`, Web Share API with copy fallback) and a QR code generated on the phone.
- Join by typing the code, opening the link, scanning the QR with the phone camera, or the in-app scanner (BarcodeDetector on Android, jsQR fallback on iPhone).
- Moves travel over a WebRTC data channel; PeerJS's free public broker only introduces the phones. Same Wi-Fi uses the direct LAN route automatically (the header shows "Same Wi-Fi").
- Fallbacks: Google + Cloudflare STUN, a free no-signup public TURN (freeturn.net, best effort), user-supplied TURN in Settings › Advanced, and an optional WebSocket-relay transport behind the same interface (off unless a relay URL is set).
- Host-authoritative state with revision numbers; every guest action is re-validated by the host, which answers with the full state (rejected optimistic moves snap back).
- Reconnect & resume: heartbeat detects silent drops (~13 s), automatic redial with backoff, wake-up on app foreground/online events, state saved to localStorage on both phones and auto-resumed on reload. On reconnect the move lists are reconciled (guest's legal extension of the host's history is adopted; a host that lost its storage recovers the game from the guest).
- A third device can't hijack a running game; version mismatch is reported.

**Board & controls**
- Tap-to-move and drag (pointer events, iOS-safe: no page scroll while dragging, piece lifted above the finger), legal-move dots and capture rings, last-move and check highlights, animated moves (incl. castling rook), auto-orientation to your color, manual flip.
- SAN move list, captured pieces with material difference, running match score.
- Resign, offer draw, request takeback (opponent approves; undoes 1 or 2 plies as appropriate), rematch with colors swapped. Offers can be cancelled and are implicitly declined by moving.
- Reactions (👍 😮 😂 😬 🔥 🤝 GG), PGN share/copy, confetti for the winner.
- Pass & play on one phone, fully offline, with optional auto-flip.

**Polish / PWA**
- Installable PWA: manifest, standalone display, 192/512/maskable icons, apple-touch-icon, offline service worker with precache and a "new version ready" prompt (never reloads mid-game on its own).
- Synthesized WebAudio sounds (move, capture, castle, check, promote, win/lose/draw, notify) unlocked on first tap for iOS; Android haptics via `navigator.vibrate` (silently skipped on iPhone); screen wake lock during online games.
- 4 board themes (Emerald, Walnut, Midnight, Candy), coordinates toggle, portrait-first layout with safe-area insets and big touch targets, reduced-motion support.

**Quality**
- 43 vitest tests: perft (start position to depth 4 = 197,281; Kiwipete; position 3), rule edge cases, the reducer/protocol, a two-peer simulation over a fake transport (sync, takeback, draw, resign, rematch, drop/reconnect, host storage loss, races, intruder, garbage input) and a happy-dom smoke test of the real UI.
