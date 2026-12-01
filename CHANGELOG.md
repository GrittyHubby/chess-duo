# Changelog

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
