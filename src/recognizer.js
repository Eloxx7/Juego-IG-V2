// Reconocedor de runas basado en el "$1 Unistroke Recognizer"
// (Wobbrock, Wilson y Li, 2007). Trabaja con trazos 2D: el trazo 3D del mando
// se proyecta antes sobre el plano de la cámara (ver main.js).
//
// Como $1 depende del sentido y del punto de inicio del trazo, generamos varias
// plantillas por runa (sentido horario/antihorario, distintos puntos de inicio).

const NUM_POINTS = 64;
const SQUARE_SIZE = 250;
const ANGLE_RANGE = deg(45);
const ANGLE_PRECISION = deg(2);
const PHI = 0.5 * (-1 + Math.sqrt(5));
const HALF_DIAGONAL = 0.5 * Math.sqrt(2 * SQUARE_SIZE * SQUARE_SIZE);

function deg(d) { return (d * Math.PI) / 180; }

// ---------- utilidades $1 ----------
function pathLength(pts) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += dist(pts[i - 1], pts[i]);
  return d;
}
function dist(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }

function resample(points, n) {
  const pts = points.map((p) => ({ x: p.x, y: p.y }));
  const I = pathLength(pts) / (n - 1);
  let D = 0;
  const out = [{ ...pts[0] }];
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[i - 1], pts[i]);
    if (D + d >= I && d > 0) {
      const t = (I - D) / d;
      const q = { x: pts[i - 1].x + t * (pts[i].x - pts[i - 1].x), y: pts[i - 1].y + t * (pts[i].y - pts[i - 1].y) };
      out.push(q);
      pts.splice(i, 0, q);
      D = 0;
    } else {
      D += d;
    }
  }
  while (out.length < n) out.push({ ...pts[pts.length - 1] });
  return out.slice(0, n);
}

function centroid(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p.x; y += p.y; }
  return { x: x / pts.length, y: y / pts.length };
}

function rotateBy(pts, radians) {
  const c = centroid(pts);
  const cos = Math.cos(radians), sin = Math.sin(radians);
  return pts.map((p) => ({
    x: (p.x - c.x) * cos - (p.y - c.y) * sin + c.x,
    y: (p.x - c.x) * sin + (p.y - c.y) * cos + c.y,
  }));
}

function indicativeAngle(pts) {
  const c = centroid(pts);
  return Math.atan2(c.y - pts[0].y, c.x - pts[0].x);
}

function boundingBox(pts) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

// Escalado uniforme (no el no-uniforme del $1 original) para no deformar
// el zigzag, que suele ser más alto que ancho.
function scaleTo(pts, size) {
  const b = boundingBox(pts);
  const s = size / Math.max(b.w, b.h, 1e-6);
  return pts.map((p) => ({ x: p.x * s, y: p.y * s }));
}

function translateToOrigin(pts) {
  const c = centroid(pts);
  return pts.map((p) => ({ x: p.x - c.x, y: p.y - c.y }));
}

function pathDistance(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += dist(a[i], b[i]);
  return d / a.length;
}

function distanceAtAngle(pts, tpl, radians) {
  return pathDistance(rotateBy(pts, radians), tpl);
}

function distanceAtBestAngle(pts, tpl, a, b, threshold) {
  let x1 = PHI * a + (1 - PHI) * b;
  let f1 = distanceAtAngle(pts, tpl, x1);
  let x2 = (1 - PHI) * a + PHI * b;
  let f2 = distanceAtAngle(pts, tpl, x2);
  while (Math.abs(b - a) > threshold) {
    if (f1 < f2) {
      b = x2; x2 = x1; f2 = f1;
      x1 = PHI * a + (1 - PHI) * b;
      f1 = distanceAtAngle(pts, tpl, x1);
    } else {
      a = x1; x1 = x2; f1 = f2;
      x2 = (1 - PHI) * a + PHI * b;
      f2 = distanceAtAngle(pts, tpl, x2);
    }
  }
  return Math.min(f1, f2);
}

export function normalize(points) {
  let pts = resample(points, NUM_POINTS);
  pts = rotateBy(pts, -indicativeAngle(pts));
  pts = scaleTo(pts, SQUARE_SIZE);
  return translateToOrigin(pts);
}

// ---------- plantillas de las 4 runas ----------
function polyline(vertices, perSegment = 12) {
  const out = [];
  for (let i = 0; i < vertices.length - 1; i++) {
    const [a, b] = [vertices[i], vertices[i + 1]];
    for (let k = 0; k < perSegment; k++) {
      const t = k / perSegment;
      out.push({ x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t });
    }
  }
  const last = vertices[vertices.length - 1];
  out.push({ x: last[0], y: last[1] });
  return out;
}

const reverse = (pts) => [...pts].reverse();
const mirror = (pts) => pts.map((p) => ({ x: -p.x, y: p.y }));

function circleTemplate(startAngle, dir) {
  const pts = [];
  for (let i = 0; i <= 64; i++) {
    const a = startAngle + dir * (i / 64) * Math.PI * 2;
    pts.push({ x: Math.cos(a), y: Math.sin(a) });
  }
  return pts;
}

function spiralTemplate(turns, dir) {
  const pts = [];
  const n = 120;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = dir * t * turns * Math.PI * 2;
    const r = 0.1 + 0.9 * t;
    pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
  }
  return pts;
}

function buildTemplates() {
  const raw = [];
  const add = (name, pts) => raw.push({ name, pts });

  // Círculo → escudo: 4 puntos de inicio × 2 sentidos
  for (const start of [0, 90, 180, 270]) {
    for (const dir of [1, -1]) add('circulo', circleTemplate(deg(start), dir));
  }

  // Triángulo → fuego: empezar en cada vértice, en ambos sentidos
  const tri = [[0, -1], [0.87, 0.5], [-0.87, 0.5]];
  for (let s = 0; s < 3; s++) {
    const v = [tri[s], tri[(s + 1) % 3], tri[(s + 2) % 3], tri[s]];
    add('triangulo', polyline(v));
    add('triangulo', reverse(polyline(v)));
  }

  // Zigzag → rayo: rayo vertical clásico y zigzag horizontal, con espejos y al revés
  const bolt = polyline([[0.3, -1], [-0.3, 0], [0.3, 0], [-0.3, 1]]);
  const zig3 = polyline([[-1, -0.4], [-0.33, 0.4], [0.33, -0.4], [1, 0.4]]);
  const zig4 = polyline([[-1, 0.4], [-0.5, -0.4], [0, 0.4], [0.5, -0.4], [1, 0.4]]);
  for (const z of [bolt, zig3, zig4]) {
    add('zigzag', z);
    add('zigzag', reverse(z));
    add('zigzag', mirror(z));
    add('zigzag', reverse(mirror(z)));
  }

  // Espiral → hielo/viento: 2 y 2,5 vueltas, de dentro a fuera y de fuera a dentro
  for (const turns of [2, 2.5]) {
    for (const dir of [1, -1]) {
      const sp = spiralTemplate(turns, dir);
      add('espiral', sp);
      add('espiral', reverse(sp));
    }
  }

  return raw.map((t) => ({ name: t.name, pts: normalize(t.pts) }));
}

const TEMPLATES = buildTemplates();

export const RUNES = {
  circulo: { spell: 'escudo', label: 'Círculo', color: 0x66e0ff },
  triangulo: { spell: 'fuego', label: 'Triángulo', color: 0xff7a1a },
  zigzag: { spell: 'rayo', label: 'Zigzag', color: 0xfff066 },
  espiral: { spell: 'hielo', label: 'Espiral', color: 0xaaddff },
};

// Umbral mínimo de puntuación (0..1) para aceptar una runa.
export const MIN_SCORE = 0.78;

/**
 * Reconoce un trazo 2D. Devuelve { name, score, spell } o { name: null } si no
 * se parece lo bastante a ninguna runa.
 */
export function recognize(points) {
  if (!points || points.length < 8) return { name: null, score: 0, reason: 'trazo demasiado corto' };
  const b = boundingBox(points);
  if (Math.max(b.w, b.h) < 1e-6) return { name: null, score: 0, reason: 'trazo vacío' };

  const candidate = normalize(points);
  const best = {};
  for (const t of TEMPLATES) {
    const d = distanceAtBestAngle(candidate, t.pts, -ANGLE_RANGE, ANGLE_RANGE, ANGLE_PRECISION);
    if (best[t.name] === undefined || d < best[t.name]) best[t.name] = d;
  }
  const ranking = Object.entries(best)
    .map(([name, d]) => ({ name, score: 1 - d / HALF_DIAGONAL }))
    .sort((a, b2) => b2.score - a.score);

  const top = ranking[0];
  if (top.score < MIN_SCORE) return { name: null, score: top.score, ranking, reason: 'no se parece a ninguna runa' };
  return { name: top.name, score: top.score, spell: RUNES[top.name].spell, ranking };
}
