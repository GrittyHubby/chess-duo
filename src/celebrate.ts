// Checkmate celebration overlay. Original CSS/SVG animation — no third-party assets.
import type { Side } from './game';
import type { MatchState } from './protocol';
import { celebrationKind } from './protocol';

function reducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function dadWinsSvg() {
  return `<svg class="cele-art" viewBox="0 0 200 160" aria-hidden="true">
    <text class="cele-pop" x="100" y="28" text-anchor="middle" font-size="18" font-weight="800" fill="#facc15">DAD WINS</text>
    <!-- dad: tall king -->
    <g class="cele-dad">
      <circle cx="80" cy="58" r="14" fill="#f4f1ea" stroke="#1b1535" stroke-width="3"/>
      <rect x="68" y="72" width="24" height="50" rx="4" fill="#f4f1ea" stroke="#1b1535" stroke-width="3"/>
      <path d="M80 40 l0 -10 M72 46 l16 0 M80 30 l-6 8 M80 30 l6 8" stroke="#facc15" stroke-width="3" fill="none" stroke-linecap="round"/>
      <circle cx="80" cy="28" r="3.5" fill="#facc15"/>
    </g>
    <!-- kid: small pawn, kneels / looks up -->
    <g class="cele-kid cele-kid-lose">
      <circle cx="145" cy="100" r="9" fill="#2a2344" stroke="#f4f1ea" stroke-width="2.5"/>
      <path d="M145 109 c-10 0 -16 18 -16 26 h32 c0-8 -6-26 -16-26z" fill="#2a2344" stroke="#f4f1ea" stroke-width="2.5"/>
    </g>
  </svg>`;
}

function kidWinsSvg() {
  return `<svg class="cele-art" viewBox="0 0 200 160" aria-hidden="true">
    <text class="cele-pop" x="100" y="28" text-anchor="middle" font-size="18" font-weight="800" fill="#22d3ee">KID WINS</text>
    <!-- dad king, tipping -->
    <g class="cele-dad cele-dad-lose">
      <circle cx="70" cy="70" r="14" fill="#f4f1ea" stroke="#1b1535" stroke-width="3"/>
      <rect x="58" y="84" width="24" height="46" rx="4" fill="#f4f1ea" stroke="#1b1535" stroke-width="3"/>
      <path d="M70 52 l0 -8 M64 58 l12 0" stroke="#facc15" stroke-width="3" fill="none" stroke-linecap="round"/>
    </g>
    <!-- kid pawn leaping -->
    <g class="cele-kid cele-kid-win">
      <circle cx="120" cy="48" r="11" fill="#2a2344" stroke="#22d3ee" stroke-width="3"/>
      <path d="M120 59 c-12 0 -20 20 -20 30 h40 c0-10 -8-30 -20-30z" fill="#2a2344" stroke="#22d3ee" stroke-width="3"/>
      <text x="120" y="44" text-anchor="middle" font-size="10" fill="#22d3ee">★</text>
    </g>
  </svg>`;
}

function genericSvg() {
  return `<svg class="cele-art" viewBox="0 0 200 140" aria-hidden="true">
    <text class="cele-pop" x="100" y="36" text-anchor="middle" font-size="20" font-weight="800" fill="#facc15">CHECKMATE</text>
    <g class="cele-trophy">
      <path d="M70 50 h60 v8 c0 22-14 36-30 36 s-30-14-30-36z" fill="#facc15" stroke="#92400e" stroke-width="2"/>
      <rect x="92" y="94" width="16" height="14" fill="#92400e"/>
      <rect x="80" y="108" width="40" height="8" rx="2" fill="#facc15"/>
    </g>
  </svg>`;
}

export function playCelebration(st: MatchState, winner: Side | null, onDone: () => void): () => void {
  if (reducedMotion()) {
    onDone();
    return () => {};
  }
  const kind = celebrationKind(st, winner);
  const root = document.createElement('div');
  root.className = `cele cele-${kind}`;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', kind === 'dad' ? 'Dad wins' : kind === 'kid' ? 'Kid wins' : 'Checkmate');
  const art = kind === 'dad' ? dadWinsSvg() : kind === 'kid' ? kidWinsSvg() : genericSvg();
  const title = kind === 'dad' ? 'Dad wins!' : kind === 'kid' ? 'Kid wins!' : 'Checkmate!';
  root.innerHTML = `<div class="cele-card">${art}<p class="cele-title">${title}</p><p class="cele-skip">Tap to continue</p></div>
    <div class="cele-burst" aria-hidden="true"></div>`;
  const burst = root.querySelector('.cele-burst')!;
  const colors = kind === 'kid' ? ['#22d3ee', '#a78bfa', '#facc15', '#f472b6'] : ['#facc15', '#8b5cf6', '#fb7185', '#34d399'];
  for (let i = 0; i < 28; i++) {
    const s = document.createElement('i');
    s.style.setProperty('--i', String(i));
    s.style.setProperty('--dx', (Math.random() * 2 - 1) * 160 + 'px');
    s.style.setProperty('--c', colors[i % colors.length]);
    burst.appendChild(s);
  }
  document.body.appendChild(root);
  requestAnimationFrame(() => root.classList.add('in'));
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    root.classList.remove('in');
    setTimeout(() => root.remove(), 200);
    onDone();
  };
  root.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    finish();
  });
  const t = setTimeout(finish, 3200);
  return () => {
    clearTimeout(t);
    finish();
  };
}
