# Changelog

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
