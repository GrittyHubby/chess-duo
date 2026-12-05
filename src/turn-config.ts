// Relay (TURN) configuration. Edit this file to change relays; no other code needs to change.
//
// 1.2.1: the old default relay (freeturn.net) no longer exists (its DNS name is gone), which left phones on
// cellular with no working relay. These are the servers every phone now uses, in BOTH seats, from the very
// first attempt. ICE still prefers a direct path (same Wi-Fi etc.) and only uses a relay when it has to.

/**
 * Optional managed relay. When set, both phones fetch fresh ICE servers from it at start (3 s limit; on any
 * failure the static list below is used instead). Works with Metered's "Get credential" API, e.g.
 *   https://YOURAPP.metered.live/api/v1/turn/credentials?apiKey=CREDENTIAL_API_KEY
 * (that key is scoped to one TURN credential and is meant to sit in front-end code).
 */
export const REMOTE_ICE_URL: string = '';

/** Public, no-signup relay (turn.evan-brass.net): UDP 3478, TCP 3478 and TLS on 443 for strict carriers. */
export const STATIC_TURN: RTCIceServer[] = [
  {
    urls: [
      'turns:turn.evan-brass.net:443?transport=tcp',
      'turn:turn.evan-brass.net',
      'turn:turn.evan-brass.net?transport=tcp',
    ],
    username: 'user',
    credential: 'password',
  },
];

export const STUN_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
];
