/**
 * sleeve.js
 * Canvas-based sleeve art renderer.
 *
 * Priority:
 *   1. Real artwork via album.artwork_url (Cover Art Archive CDN)
 *   2. Generative canvas art (deterministic from album.id + genre)
 *
 * All rendering is async; both paths write to the same <canvas> element.
 * Callers don't need to await — the canvas updates in place when ready.
 */

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Draw sleeve art onto a canvas element.
 * Tries real artwork first; falls back to generative.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {Object} album  — { id, artist, album, genre, artwork_url? }
 */
export function drawSleeve(canvas, album) {
  if (album.artwork_url) {
    _loadImage(album.artwork_url)
      .then(img => _drawRealArt(canvas, img))
      .catch(() => _drawGenerative(canvas, album));
  } else {
    _drawGenerative(canvas, album);
  }
}

// ─── Real artwork ─────────────────────────────────────────────────────────────

function _loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // Do NOT set crossOrigin = 'anonymous'.
    // The Cover Art Archive CDN uses multi-hop redirects to archive.org subdomains
    // that don't reliably serve Access-Control-Allow-Origin headers. Setting
    // crossOrigin forces a CORS-mode request which the browser blocks at the
    // network level, firing onerror before the image ever loads.
    // We only display images (ctx.drawImage), never read pixel data from real
    // artwork, so CORS mode is not needed.
    const timeout = setTimeout(() => reject(new Error('timeout')), 6000);
    img.onload  = () => { clearTimeout(timeout); resolve(img); };
    img.onerror = () => { clearTimeout(timeout); reject(new Error('load error')); };
    img.src = url;
  });
}

function _drawRealArt(canvas, img) {
  const ctx  = canvas.getContext('2d');
  const size = canvas.width;

  // Cover-fit: fill the square, centre-crop if needed
  const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
  const w = img.naturalWidth  * scale;
  const h = img.naturalHeight * scale;
  const x = (size - w) / 2;
  const y = (size - h) / 2;

  ctx.drawImage(img, x, y, w, h);

  // Grain: drawing a cross-origin image without CORS mode taints the canvas,
  // making getImageData() throw a SecurityError. Catch and skip silently —
  // grain at 0.04 intensity on a photo is imperceptible anyway.
  try {
    _addGrain(ctx, size, _makeRng(_hash(canvas.dataset.id || 'x')), 0.04);
  } catch (_) { /* tainted canvas — no grain on real artwork */ }
}

// ─── Generative art ───────────────────────────────────────────────────────────

/** Fast integer hash from a string (djb2 variant) */
function _hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) + h) ^ str.charCodeAt(i);
    h = h >>> 0;
  }
  return h;
}

/** Seeded pseudo-random number generator (LCG) */
function _makeRng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0xFFFFFFFF;
  };
}

/** Convert HSL components to hex string */
function _hsl(h, s, l) {
  h = h % 360;
  s = Math.max(0, Math.min(100, s));
  l = Math.max(0, Math.min(100, l));
  const a = s * Math.min(l, 100 - l) / 100;
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color / 100).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const ROOM_HUE = {
  'Rock':         0,
  'Alternative':  210,
  'Metal':        0,
  'Punk':         48,
  'Electronic':   195,
  'Indie':        0,
  'Post-Rock':    175,
  'Hip-Hop':      20,
  'Classical':    45,
  'Soundtrack':   280,
  'Emo':          270,
  'Pop':          330,
  'Progressive':  135,
  'Folk':         35,
  'Jazz':         43,
  'Soul':         345,
  'World':        38,
  'Other':        43,
};

const DESIGNS = ['radial', 'concentric', 'stripe', 'grid', 'diagonal', 'ink'];

function _drawGenerative(canvas, album) {
  const size = canvas.width;
  const ctx  = canvas.getContext('2d');
  const rng  = _makeRng(_hash(album.id));
  const h0   = ROOM_HUE[album.genre] ?? 43;

  const hBase = h0 + (rng() - 0.5) * 60;
  const colours = [
    _hsl(hBase,              15 + rng() * 20, 8  + rng() * 8),
    _hsl(hBase + 15,         20 + rng() * 30, 15 + rng() * 12),
    _hsl(hBase + 30,         30 + rng() * 40, 25 + rng() * 20),
    _hsl(hBase + rng() * 60, 50 + rng() * 40, 55 + rng() * 30),
  ];

  ctx.fillStyle = colours[0];
  ctx.fillRect(0, 0, size, size);

  const design = DESIGNS[Math.floor(rng() * DESIGNS.length)];
  switch (design) {
    case 'radial':      _drawRadial(ctx, size, colours, rng);      break;
    case 'concentric':  _drawConcentric(ctx, size, colours, rng);  break;
    case 'stripe':      _drawStripe(ctx, size, colours, rng);      break;
    case 'grid':        _drawGrid(ctx, size, colours, rng);        break;
    case 'diagonal':    _drawDiagonal(ctx, size, colours, rng);    break;
    case 'ink':         _drawInk(ctx, size, colours, rng);         break;
  }

  _addGrain(ctx, size, rng, 0.12 + rng() * 0.12);

  // Vignette
  const vig = ctx.createRadialGradient(size/2, size/2, size*0.2, size/2, size/2, size*0.72);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, size, size);
}

// ─── Design primitives ────────────────────────────────────────────────────────

function _drawRadial(ctx, s, c, rng) {
  const cx = s * (0.3 + rng() * 0.4);
  const cy = s * (0.3 + rng() * 0.4);
  const n  = 3 + Math.floor(rng() * 4);
  for (let i = n; i >= 0; i--) {
    const r   = s * (0.15 + 0.75 * (i / n));
    const grd = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    grd.addColorStop(0, c[i % c.length] + 'cc');
    grd.addColorStop(1, c[i % c.length] + '00');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function _drawConcentric(ctx, s, c, rng) {
  const cx = s / 2 + (rng() - 0.5) * s * 0.2;
  const cy = s / 2 + (rng() - 0.5) * s * 0.2;
  const n  = 8 + Math.floor(rng() * 8);
  for (let i = n; i >= 0; i--) {
    ctx.beginPath();
    ctx.arc(cx, cy, (s * 0.55) * (i / n), 0, Math.PI * 2);
    ctx.strokeStyle = c[(i % (c.length - 1)) + 1];
    ctx.lineWidth   = 1.5 + rng() * 3;
    ctx.globalAlpha = 0.4 + 0.6 * (i / n);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function _drawStripe(ctx, s, c, rng) {
  const angle = rng() * Math.PI;
  const n     = 6 + Math.floor(rng() * 10);
  ctx.save();
  ctx.translate(s / 2, s / 2);
  ctx.rotate(angle);
  for (let i = 0; i < n; i++) {
    const x = -s + (i / n) * s * 2;
    const w = (s * 2) / n * (0.3 + rng() * 0.7);
    ctx.fillStyle   = c[1 + Math.floor(rng() * (c.length - 1))];
    ctx.globalAlpha = 0.25 + rng() * 0.5;
    ctx.fillRect(x, -s, w, s * 2);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function _drawGrid(ctx, s, c, rng) {
  const n    = 4 + Math.floor(rng() * 5);
  const cell = s / n;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (rng() > 0.45) {
        ctx.fillStyle   = c[1 + Math.floor(rng() * (c.length - 1))];
        ctx.globalAlpha = 0.15 + rng() * 0.55;
        ctx.fillRect(x * cell, y * cell, cell - 1, cell - 1);
      }
    }
  }
  ctx.globalAlpha = 1;
}

function _drawDiagonal(ctx, s, c, rng) {
  const n = 3 + Math.floor(rng() * 4);
  for (let i = 0; i < n; i++) {
    const x = (rng() * 2 - 0.5) * s;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + s * (0.5 + rng()), s);
    ctx.strokeStyle = c[1 + Math.floor(rng() * (c.length - 1))];
    ctx.lineWidth   = 4 + rng() * s * 0.08;
    ctx.globalAlpha = 0.2 + rng() * 0.5;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function _drawInk(ctx, s, c, rng) {
  const n = 5 + Math.floor(rng() * 8);
  for (let i = 0; i < n; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const r = s * (0.05 + rng() * 0.25);
    const grd = ctx.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, c[1 + Math.floor(rng() * (c.length - 1))] + 'cc');
    grd.addColorStop(1, c[0] + '00');
    ctx.globalAlpha = 0.3 + rng() * 0.5;
    ctx.fillStyle   = grd;
    ctx.beginPath();
    ctx.ellipse(x, y, r * (0.6 + rng() * 0.8), r * (0.6 + rng() * 0.8), rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function _addGrain(ctx, s, rng, intensity) {
  const imageData = ctx.getImageData(0, 0, s, s);
  const d = imageData.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * intensity * 255;
    d[i]   = Math.min(255, Math.max(0, d[i]   + n));
    d[i+1] = Math.min(255, Math.max(0, d[i+1] + n));
    d[i+2] = Math.min(255, Math.max(0, d[i+2] + n));
  }
  ctx.putImageData(imageData, 0, 0);
}
