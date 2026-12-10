import * as THREE from 'three';

// ---------- texto en sprite (para etiquetas y textos flotantes) ----------
export function makeTextSprite(text, { color = '#ffffff', size = 64, width = 0.5, bg = null } = {}) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = `bold ${size}px system-ui, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + size;
  canvas.width = w;
  canvas.height = Math.ceil(size * 1.5);
  ctx.font = `bold ${size}px system-ui, sans-serif`;
  if (bg) {
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(0, 0, canvas.width, canvas.height, size * 0.4);
    ctx.fill();
  }
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,.8)';
  ctx.shadowBlur = 8;
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(width, (width * canvas.height) / canvas.width, 1);
  return sprite;
}

// ---------- sistema de partículas ----------
// Un único buffer preasignado y una sola llamada de dibujo por sistema: nada de
// crear geometrías por explosión (en el Quest eso provoca tirones del recolector).
const PARTICLE_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  uniform float uScale;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale / max(-mv.z, 0.05);
    gl_Position = projectionMatrix * mv;
  }`;
const PARTICLE_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    if (t.a * vAlpha < 0.01) discard;
    gl_FragColor = vec4(vColor * t.rgb, t.a * vAlpha);
  }`;

export class ParticleSystem {
  constructor(scene, { max = 2500, additive = true, map } = {}) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.p = Array.from({ length: max }, () => ({
      life: 0, age: 0, vx: 0, vy: 0, vz: 0, s0: 0, s1: 0, c0: new THREE.Color(), c1: new THREE.Color(), gravity: 0, drag: 1, a0: 1, fi: true,
    }));
    this.cursor = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.uniforms = { uMap: { value: map }, uScale: { value: 500 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: PARTICLE_VERT, fragmentShader: PARTICLE_FRAG,
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
    scene.add(this.points);
    this.geo = geo;
    ParticleSystem.all.push(this);
  }

  /** Emite una partícula. Colores y tamaños se interpolan de inicio a fin de vida. */
  emit(x, y, z, { vx = 0, vy = 0, vz = 0, color = 0xffffff, color2 = null, size = 0.05, size2 = null, life = 0.8, gravity = 0, drag = 1, alpha = 1, fadeIn = true } = {}) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const p = this.p[i];
    p.life = life; p.age = 0;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.s0 = size; p.s1 = size2 ?? size * 0.2;
    p.c0.set(color); p.c1.set(color2 ?? color);
    p.gravity = gravity; p.drag = drag; p.a0 = alpha; p.fi = fadeIn;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
  }

  /** Apaga todas las partículas vivas en `duration` s, opcionalmente cambiando su color. */
  fadeAll(duration, color = null) {
    for (const p of this.p) {
      if (p.age >= p.life) continue;
      p.life = duration; p.age = 0; p.fi = false;
      if (color !== null) { p.c0.set(0xffffff); p.c1.set(color); }
      p.s1 = p.s0 * 1.6;
    }
  }

  /** Recorre las partículas vivas: fn(x, y, z). */
  forEachAlive(fn) {
    for (let i = 0; i < this.max; i++) if (this.p[i].age < this.p[i].life) fn(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
  }

  clear() { for (const p of this.p) p.age = p.life = 0; this.cursor = 0; }

  update(dt) {
    const tmp = TMP_COLOR;
    for (let i = 0; i < this.max; i++) {
      const p = this.p[i];
      if (p.age >= p.life) { this.alpha[i] = 0; continue; }
      p.age += dt;
      const k = Math.min(p.age / p.life, 1);
      const d = Math.pow(p.drag, dt * 60);
      p.vx *= d; p.vy = p.vy * d - p.gravity * dt; p.vz *= d;
      this.pos[i * 3] += p.vx * dt; this.pos[i * 3 + 1] += p.vy * dt; this.pos[i * 3 + 2] += p.vz * dt;
      tmp.copy(p.c0).lerp(p.c1, k);
      this.col[i * 3] = tmp.r; this.col[i * 3 + 1] = tmp.g; this.col[i * 3 + 2] = tmp.b;
      this.size[i] = p.s0 + (p.s1 - p.s0) * k;
      // Entrada rápida y salida suave
      this.alpha[i] = p.a0 * (p.fi ? Math.min(1, k * 8) : 1) * (1 - k * k);
    }
    for (const a of ['position', 'aColor', 'aSize', 'aAlpha']) this.geo.attributes[a].needsUpdate = true;
  }
}
ParticleSystem.all = [];
const TMP_COLOR = new THREE.Color();

// ---------- efectos ----------
export class FX {
  constructor(scene) {
    this.scene = scene;
    this.items = [];
    this.dotTex = makeDotTexture();
    this.glowTex = makeGlowTexture();
    this.smokeTex = makeSmokeTexture();
    this.glow = new ParticleSystem(scene, { max: 3000, additive: true, map: this.dotTex });
    this.smoke = new ParticleSystem(scene, { max: 600, additive: false, map: this.smokeTex });
  }

  setScale(viewportHeight, projectionYY) {
    const s = (viewportHeight / 2) * projectionYY;
    for (const ps of ParticleSystem.all) ps.uniforms.uScale.value = s;
  }

  // Explosión de partículas
  burst(position, color, { count = 40, speed = 1.5, life = 0.8, size = 0.06, color2 = null, gravity = 0, drag = 0.95 } = {}) {
    const v = TMP_V;
    for (let i = 0; i < count; i++) {
      v.randomDirection().multiplyScalar(speed * (0.3 + Math.random() * 0.7));
      this.glow.emit(position.x, position.y, position.z, {
        vx: v.x, vy: v.y, vz: v.z, color, color2, size: size * (0.6 + Math.random() * 0.8), life: life * (0.6 + Math.random() * 0.6), gravity, drag,
      });
    }
  }

  // Anillo expansivo (al vencer criaturas, al aparecer, etc.)
  shockwave(position, color, { radius = 0.8, life = 0.5, facing = null } = {}) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.85, 1, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    ring.position.copy(position);
    if (facing) ring.lookAt(facing); else ring.rotation.x = -Math.PI / 2;
    this.scene.add(ring);
    this.items.push({
      obj: ring, t: 0, life,
      update: (dt, k) => { ring.scale.setScalar(0.05 + radius * (1 - (1 - k) ** 3)); ring.material.opacity = 1 - k; },
    });
  }

  // Halo brillante temporal (destello)
  flash(position, color, size = 0.8, life = 0.25) {
    const s = this.glowSprite(color, size);
    s.position.copy(position);
    this.scene.add(s);
    this.items.push({ obj: s, t: 0, life, update: (dt, k) => { s.material.opacity = 1 - k; s.scale.setScalar(size * (1 + k)); } });
  }

  glowSprite(color, size = 0.5, opacity = 1) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
    s.scale.setScalar(size);
    return s;
  }

  // Texto que sube y se desvanece
  floatText(text, position, color = '#ffffff') {
    const s = makeTextSprite(text, { color, width: 0.45 });
    s.position.copy(position);
    this.scene.add(s);
    this.items.push({
      obj: s, t: 0, life: 1.4,
      update: (dt, k) => { s.position.y += dt * 0.25; s.material.opacity = 1 - k * k; },
    });
  }

  // Rayo quebrado entre dos puntos: cinta gruesa + ramas + chispas
  bolt(from, to, color = 0xfff066, { width = 0.025, branches = 2 } = {}) {
    const group = new THREE.Group();
    const main = jaggedPath(from, to, 14, 0.09);
    group.add(this.ribbon(main, width, 0xffffff), this.ribbon(main, width * 3.5, color, 0.5));
    for (let b = 0; b < branches; b++) {
      const start = main[2 + Math.floor(Math.random() * (main.length - 4))];
      const end = start.clone().add(new THREE.Vector3().randomDirection().multiplyScalar(0.25 + Math.random() * 0.3));
      group.add(this.ribbon(jaggedPath(start, end, 5, 0.05), width * 1.5, color, 0.7));
    }
    this.scene.add(group);
    for (let i = 0; i < 12; i++) {
      const p = main[Math.floor(Math.random() * main.length)];
      this.glow.emit(p.x, p.y, p.z, { color, size: 0.05, life: 0.3 + Math.random() * 0.3, vx: (Math.random() - 0.5), vy: Math.random() * 0.5, vz: (Math.random() - 0.5) });
    }
    if (width > 0.01) this.flash(to, color, 0.6, 0.3);
    this.items.push({
      obj: group, t: 0, life: 0.3,
      update: (dt, k) => {
        group.visible = Math.random() > 0.15;
        group.children.forEach((c) => (c.material.opacity = c.userData.op * (1 - k)));
      },
    });
  }

  // Cinta que mira a la cámara de forma aproximada (dos planos cruzados)
  ribbon(points, width, color, opacity = 1) {
    const pos = [];
    const idx = [];
    const up = new THREE.Vector3();
    for (let pass = 0; pass < 2; pass++) {
      const base = pos.length / 3;
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const dir = points[Math.min(i + 1, points.length - 1)].clone().sub(points[Math.max(i - 1, 0)]).normalize();
        up.set(pass ? 1 : 0, pass ? 0 : 1, 0).cross(dir).normalize().multiplyScalar(width / 2);
        pos.push(p.x + up.x, p.y + up.y, p.z + up.z, p.x - up.x, p.y - up.y, p.z - up.z);
        if (i > 0) { const a = base + (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    m.userData.op = opacity;
    return m;
  }

  update(dt) {
    this.glow.update(dt);
    this.smoke.update(dt);
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.t += dt;
      const k = Math.min(it.t / it.life, 1);
      it.update(dt, k);
      if (k >= 1) {
        this.scene.remove(it.obj);
        it.obj.traverse((o) => {
          o.geometry?.dispose();
          if (o.material?.map && o.material.map !== this.glowTex) o.material.map.dispose();
          o.material?.dispose?.();
        });
        this.items.splice(i, 1);
      }
    }
  }
}
const TMP_V = new THREE.Vector3();

function jaggedPath(from, to, segs, amp) {
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const p = from.clone().lerp(to, i / segs);
    if (i > 0 && i < segs) p.add(new THREE.Vector3().randomDirection().multiplyScalar(amp * Math.sin((i / segs) * Math.PI)));
    pts.push(p);
  }
  return pts;
}

function radialTexture(stops, size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  return t;
}
function makeDotTexture() {
  return radialTexture([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,.8)'], [0.5, 'rgba(255,255,255,.25)'], [1, 'rgba(255,255,255,0)']]);
}
function makeGlowTexture() {
  return radialTexture([[0, 'rgba(255,255,255,.9)'], [0.15, 'rgba(255,255,255,.5)'], [0.45, 'rgba(255,255,255,.12)'], [1, 'rgba(255,255,255,0)']], 128);
}
function makeSmokeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  for (let i = 0; i < 6; i++) {
    const x = 20 + Math.random() * 24, y = 20 + Math.random() * 24, r = 12 + Math.random() * 10;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(c);
}

/** Añade brillo de contorno (fresnel) a un MeshStandardMaterial. */
export function addRim(material, color, intensity = 1.2, power = 2.5) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: new THREE.Color(color) };
    shader.uniforms.uRimIntensity = { value: intensity };
    material.userData.rimUniforms = shader.uniforms;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 uRimColor;\nuniform float uRimIntensity;\nvoid main() {')
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        float rimF = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));
        gl_FragColor.rgb += uRimColor * pow(rimF, ${power.toFixed(2)}) * uRimIntensity;`);
  };
  material.customProgramCacheKey = () => `rim${power}`;
  return material;
}

// ---------- sonido sintetizado (sin archivos) ----------
export class Sfx {
  constructor() { this.ctx = null; }
  unlock() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }
  tone(freq, dur = 0.2, type = 'sine', vol = 0.2, slideTo = null) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.ctx.destination);
    o.start(t);
    o.stop(t + dur);
  }
  cast(spell) {
    if (spell === 'fuego') this.tone(220, 0.35, 'sawtooth', 0.12, 90);
    if (spell === 'rayo') { this.tone(1200, 0.15, 'square', 0.1, 200); this.tone(80, 0.3, 'sawtooth', 0.15); }
    if (spell === 'hielo') this.tone(1500, 0.4, 'triangle', 0.12, 2400);
    if (spell === 'escudo') this.tone(330, 0.5, 'sine', 0.2, 660);
  }
  fail() { this.tone(150, 0.25, 'square', 0.08, 100); }
  kill() { this.tone(523, 0.12, 'triangle', 0.2); setTimeout(() => this.tone(784, 0.25, 'triangle', 0.2), 110); }
  immune() { this.tone(200, 0.2, 'sine', 0.15, 180); }
  hurt() { this.tone(110, 0.4, 'sawtooth', 0.2, 55); }
  win() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.3, 'triangle', 0.2), i * 150)); }
}
