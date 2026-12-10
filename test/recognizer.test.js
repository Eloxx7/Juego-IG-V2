// Prueba el reconocedor con trazos sintéticos "a mano": ruido, giro, escala,
// estiramiento, punto de inicio y sentido aleatorios.
import { recognize } from '../src/recognizer.js';

let seed = 42;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const jitter = (pts, amt) => pts.map((p) => ({ x: p.x + (rnd() - 0.5) * amt, y: p.y + (rnd() - 0.5) * amt }));
function transform(pts) {
  const a = (rnd() - 0.5) * (Math.PI / 4); // ±22,5°
  const sx = 0.8 + rnd() * 0.4, sy = 0.8 + rnd() * 0.4;
  const s = 50 + rnd() * 200;
  return pts.map((p) => ({ x: s * sx * (p.x * Math.cos(a) - p.y * Math.sin(a)), y: s * sy * (p.x * Math.sin(a) + p.y * Math.cos(a)) }));
}
function seg(vs, n = 10) { const o = []; for (let i = 0; i < vs.length - 1; i++) for (let k = 0; k < n; k++) { const t = k / n; o.push({ x: vs[i][0] + (vs[i+1][0]-vs[i][0])*t, y: vs[i][1] + (vs[i+1][1]-vs[i][1])*t }); } o.push({ x: vs.at(-1)[0], y: vs.at(-1)[1] }); return o; }
const gens = {
  circulo: () => { const s = rnd() * 6.28, d = rnd() < 0.5 ? 1 : -1, ext = 1.9 + rnd() * 0.2; return Array.from({ length: 50 }, (_, i) => { const a = s + d * (i / 49) * Math.PI * ext; return { x: Math.cos(a), y: Math.sin(a) }; }); },
  triangulo: () => { const v = [[0, -1], [0.87 + (rnd()-0.5)*0.3, 0.5], [-0.87 + (rnd()-0.5)*0.3, 0.5 + (rnd()-0.5)*0.2]]; const s = Math.floor(rnd() * 3); let p = seg([v[s], v[(s+1)%3], v[(s+2)%3], v[s]]); return rnd() < 0.5 ? p.reverse() : p; },
  zigzag: () => { const k = rnd(); let p = k < 0.5 ? seg([[0.3, -1], [-0.3, 0], [0.3, 0.05], [-0.3, 1]]) : seg([[-1, -0.4], [-0.33, 0.4], [0.33, -0.4], [1, 0.4]]); if (rnd() < 0.5) p = p.map((q) => ({ x: -q.x, y: q.y })); return rnd() < 0.5 ? p.reverse() : p; },
  espiral: () => { const t = 1.8 + rnd() * 0.9, d = rnd() < 0.5 ? 1 : -1; let p = Array.from({ length: 90 }, (_, i) => { const u = i / 89, a = d * u * t * 6.28, r = 0.1 + 0.9 * u; return { x: r * Math.cos(a), y: r * Math.sin(a) }; }); return rnd() < 0.5 ? p.reverse() : p; },
};
let ok = 0, total = 0; const conf = {};
for (const [name, g] of Object.entries(gens)) {
  for (let i = 0; i < 100; i++) {
    const r = recognize(jitter(transform(g()), 8));
    total++; if (r.name === name) ok++;
    const k = `${name}->${r.name}`; conf[k] = (conf[k] || 0) + 1;
  }
}
// Garabatos aleatorios: deberían rechazarse en su mayoría
let rejected = 0;
for (let i = 0; i < 100; i++) { const p = [{ x: 0, y: 0 }]; for (let k = 0; k < 40; k++) p.push({ x: p.at(-1).x + (rnd()-0.5)*60, y: p.at(-1).y + (rnd()-0.5)*60 }); if (!recognize(p).name) rejected++; }
console.log(conf);
console.log(`Acierto: ${ok}/${total} (${(100*ok/total).toFixed(1)}%) · garabatos rechazados: ${rejected}/100`);
if (ok / total < 0.9) { console.error('FALLO: acierto < 90%'); process.exit(1); }

// Combinaciones
import { combine } from '../src/spells.js';
const expect = [['fuego', 'rayo', 'plasma'], ['rayo', 'fuego', 'plasma'], ['rayo', 'hielo', 'tormenta'], ['hielo', 'fuego', 'vapor'],
  ['escudo', 'fuego', 'escudoIgneo'], ['rayo', 'escudo', 'escudoElectrico'], ['hielo', 'escudo', 'muroHielo'], ['fuego', 'fuego', 'fuego']];
for (const [a, b, r] of expect) if (combine(a, b) !== r) { console.error(`FALLO combine(${a},${b}) = ${combine(a, b)}, esperaba ${r}`); process.exit(1); }
console.log(`Combinaciones: ${expect.length}/${expect.length} correctas`);
