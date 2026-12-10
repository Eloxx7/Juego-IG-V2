import * as THREE from 'three';
import { makeTextSprite, addRim } from './fx.js';

// Cada criatura solo cae con un hechizo concreto ("weakness").
export const CREATURE_TYPES = {
  llama: { name: 'Llama', weakness: 'hielo', hint: 'Llama · débil a 🌀 hielo', color: 0xff7a1a },
  orbe: { name: 'Orbe', weakness: 'rayo', hint: 'Orbe · débil a ⚡ rayo', color: 0x7f9cff },
  cristal: { name: 'Cristal', weakness: 'fuego', hint: 'Cristal · débil a △ fuego', color: 0x9fe8ff },
  sombra: { name: 'Sombra', weakness: 'escudo', hint: 'Sombra · bloquéala con ◯ escudo', color: 0x9b4dff },
  // Ronda 2: solo caen con hechizos combinados (dos runas seguidas)
  golem: { name: 'Gólem', weakness: 'plasma', hint: 'Gólem · ⚡+△ plasma', color: 0xff8a3a },
  medusa: { name: 'Medusa', weakness: 'tormenta', hint: 'Medusa · ⚡+🌀 tormenta helada', color: 0x7fe8ff },
  espectro: { name: 'Espectro', weakness: 'vapor', hint: 'Espectro · △+🌀 vapor', color: 0xf2f2f2 },
};

const SPAWN_TIME = 0.7;

export class Creature {
  constructor(type, home, fx) {
    this.type = type;
    this.def = CREATURE_TYPES[type];
    this.fx = fx;
    this.home = home.clone();
    this.group = new THREE.Group();
    this.group.position.copy(home);
    this.radius = 0.22;
    this.alive = true;
    this.dying = 0;
    this.spawn = 0;
    this.flash = 0;
    this.emitT = 0;
    this.phase = Math.random() * 10;
    this.body = new THREE.Group();
    this.group.add(this.body);
    this.materials = [];

    // Halo de color detrás de la criatura: "bloom" barato
    this.halo = fx.glowSprite(this.def.color, 1.1, 0.8);
    this.group.add(this.halo);

    BUILDERS[type](this);

    this.label = makeTextSprite(this.def.hint, { size: 48, width: 0.55, bg: 'rgba(10,14,30,.6)' });
    this.label.position.y = 0.42;
    this.group.add(this.label);

    // Estado de la Sombra (embestida)
    this.state = 'idle';
    this.stateT = 3 + Math.random() * 3;
    this.group.scale.setScalar(0.001);
  }

  mat(params, rim = null, rimIntensity = 1.2) {
    const m = new THREE.MeshStandardMaterial(params);
    m.userData.baseEmissive = m.emissive.clone();
    if (rim !== null) addRim(m, rim, rimIntensity);
    this.materials.push(m);
    return m;
  }

  /** Devuelve 'kill' o 'immune'. */
  hit(spell) {
    if (!this.alive) return null;
    if (spell === this.def.weakness) {
      this.alive = false;
      this.dying = 0.001;
      return 'kill';
    }
    this.flash = 0.3;
    return 'immune';
  }

  /** Emite partículas a cierto ritmo (por segundo) desde la criatura. */
  every(dt, rate, fn) {
    this.emitT += dt * rate;
    while (this.emitT >= 1) { this.emitT -= 1; fn(this.group.position); }
  }

  update(dt, t, ctx) {
    if (this.dying > 0) {
      this.dying += dt;
      const k = Math.min(this.dying / 0.45, 1);
      this.group.scale.setScalar(Math.max(0.001, (1 + k * 0.4) * (1 - k * k)));
      this.body.rotation.y += dt * 18;
      this.halo.material.opacity = 0.8 + k;
      return k >= 1; // true = eliminar
    }

    // Aparición con rebote
    if (this.spawn < SPAWN_TIME) {
      this.spawn = Math.min(this.spawn + dt, SPAWN_TIME);
      const k = this.spawn / SPAWN_TIME;
      const c1 = 1.70158, c3 = c1 + 1;
      this.group.scale.setScalar(Math.max(0.001, 1 + c3 * (k - 1) ** 3 + c1 * (k - 1) ** 2));
    }

    // Parpadeo blanco al recibir un hechizo inútil
    if (this.flash > 0) this.flash -= dt;
    const f = Math.max(this.flash, 0) / 0.3;
    for (const m of this.materials) m.emissive.copy(m.userData.baseEmissive).lerp(WHITE, f);

    this.halo.scale.setScalar(1.1 + Math.sin((t + this.phase) * 2) * 0.08);
    ANIMATORS[this.type]?.(this, dt, t + this.phase, ctx);
    if (this.type !== 'sombra' || this.state === 'idle') {
      this.group.position.y = this.home.y + Math.sin((t + this.phase) * 1.3) * 0.06;
    }
    this.label.visible = this.state === 'idle';
    return false;
  }
}

const WHITE = new THREE.Color(1, 1, 1);

function crackTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#fff';
  g.lineCap = 'round';
  for (let i = 0; i < 14; i++) {
    let x = Math.random() * 256, y = Math.random() * 256;
    g.lineWidth = 1 + Math.random() * 3;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += (Math.random() - 0.5) * 60; y += (Math.random() - 0.5) * 60; g.lineTo(x, y); }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const BUILDERS = {
  llama(c) {
    // El fuego son partículas; aquí solo el núcleo incandescente
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.075, 20, 14), c.mat({ color: 0xffe08a, emissive: 0xffa020, emissiveIntensity: 2 }, 0xff5a00, 2));
    c.core = core;
    c.body.add(core);
    for (const x of [-0.035, 0.035]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6), new THREE.MeshBasicMaterial({ color: 0x3a0a00 }));
      eye.position.set(x, 0.015, 0.072);
      c.body.add(eye);
    }
  },
  orbe(c) {
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.17, 40, 28), c.mat({ color: 0x9aa4b8, metalness: 1, roughness: 0.12, emissive: 0x0a1030 }, 0x6f8cff, 1.6));
    const ringMat = c.mat({ color: 0x9fb4ff, emissive: 0x4f6cff, emissiveIntensity: 2.2 });
    c.ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.012, 8, 64), ringMat);
    c.ring2 = c.ring1.clone();
    c.ring2.rotation.x = Math.PI / 2;
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), c.mat({ color: 0xffffff, emissive: 0x88aaff, emissiveIntensity: 2 }));
    eye.position.z = 0.15;
    c.body.add(core, c.ring1, c.ring2, eye);
  },
  cristal(c) {
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), c.mat({ color: 0xcff8ff, emissive: 0x1a5070, roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.8, flatShading: true }, 0xbff4ff, 1.8));
    crystal.scale.y = 1.5;
    const inner = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), new THREE.MeshBasicMaterial({ color: 0xe0ffff }));
    inner.scale.y = 1.5;
    c.inner = inner;
    c.body.add(crystal, inner);
    c.shards = [];
    for (let i = 0; i < 5; i++) {
      const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.04, 0), c.mat({ color: 0xcff8ff, emissive: 0x2a7090, flatShading: true }, 0xbff4ff));
      s.scale.y = 1.6;
      c.body.add(s);
      c.shards.push(s);
    }
  },
  sombra(c) {
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.18, 32, 20), c.mat({ color: 0x0c0414, emissive: 0x1a0630, roughness: 0.8 }, 0xa040ff, 2.2));
    const eyeMat = c.mat({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1.5 });
    const e1 = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 8), eyeMat);
    const e2 = e1.clone();
    e1.position.set(-0.06, 0.04, 0.165);
    e2.position.set(0.06, 0.04, 0.165);
    e1.scale.y = e2.scale.y = 0.6;
    c.eyeMat = eyeMat;
    c.body.add(body, e1, e2);
    c.halo.material.opacity = 0.35;
  },
  golem(c) {
    const cracks = crackTexture();
    c.lavaMat = c.mat({ color: 0x4a4550, roughness: 0.95, emissive: 0xff5a10, emissiveMap: cracks, emissiveIntensity: 2, flatShading: true }, 0xff6a20, 0.6);
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.21, 0), c.lavaMat);
    rock.scale.set(1, 1.15, 0.9);
    c.body.add(rock);
    c.rocks = [];
    for (let i = 0; i < 5; i++) {
      const r = new THREE.Mesh(new THREE.DodecahedronGeometry(0.04 + Math.random() * 0.03, 0), c.lavaMat);
      c.body.add(r);
      c.rocks.push(r);
    }
    c.radius = 0.25;
  },
  medusa(c) {
    const bell = new THREE.Mesh(new THREE.SphereGeometry(0.17, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), c.mat({ color: 0x7fe8ff, emissive: 0x1a6080, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }, 0xaaf8ff, 2.2));
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 12), new THREE.MeshBasicMaterial({ color: 0xc0ffff }));
    core.position.y = 0.05;
    c.body.add(bell, core);
    c.tentacles = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.002, 0.34, 4), c.mat({ color: 0xaaf0ff, emissive: 0x3ab0d0, emissiveIntensity: 1.5, transparent: true, opacity: 0.8 }));
      t.geometry.translate(0, -0.17, 0);
      t.position.set(Math.cos(a) * 0.12, 0, Math.sin(a) * 0.12);
      c.body.add(t);
      c.tentacles.push(t);
    }
  },
  espectro(c) {
    c.puffs = [];
    for (let i = 0; i < 9; i++) {
      const p = new THREE.Sprite(new THREE.SpriteMaterial({ map: c.fx.smokeTex, color: 0xeef4ff, transparent: true, opacity: 0.9, depthWrite: false }));
      p.userData.o = new THREE.Vector3().randomDirection().multiplyScalar(0.08);
      p.userData.s = 0.25 + Math.random() * 0.15;
      c.body.add(p);
      c.puffs.push(p);
    }
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x66e0ff });
    for (const x of [-0.05, 0.05]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), eyeMat);
      e.position.set(x, 0.03, 0.15);
      c.body.add(e);
      const g = c.fx.glowSprite(0x66e0ff, 0.12);
      g.position.copy(e.position);
      c.body.add(g);
    }
  },
};

const tmp = new THREE.Vector3();
const rnd = (a) => (Math.random() - 0.5) * a;

const ANIMATORS = {
  llama(c, dt, t) {
    c.core.scale.setScalar(1 + Math.sin(t * 13) * 0.08);
    c.every(dt, 110, (p) => {
      const a = Math.random() * Math.PI * 2, rr = 0.06 + Math.random() * 0.05;
      c.fx.glow.emit(p.x + Math.cos(a) * rr, p.y - 0.04 + rnd(0.06), p.z + Math.sin(a) * rr, {
        vx: -Math.cos(a) * 0.12, vy: 0.45 + Math.random() * 0.4, vz: -Math.sin(a) * 0.12, drag: 0.97,
        color: 0xffd060, color2: 0xff2000, size: 0.16 + Math.random() * 0.08, size2: 0.03, life: 0.6 + Math.random() * 0.3,
      });
      if (Math.random() < 0.1) c.fx.glow.emit(p.x, p.y + 0.1, p.z, { vx: rnd(0.4), vy: 0.8, vz: rnd(0.4), color: 0xffaa40, size: 0.015, life: 1.2 });
    });
  },
  orbe(c, dt, t) {
    c.ring1.rotation.x += dt * 1.5;
    c.ring1.rotation.y += dt * 0.7;
    c.ring2.rotation.y += dt * 1.1;
    c.body.lookAt(tmp.copy(c.group.position).add(new THREE.Vector3(Math.sin(t * 0.5) * 0.5, 0, 1)));
    c.arcT = (c.arcT ?? 0) - dt;
    if (c.arcT <= 0) {
      c.arcT = 0.4 + Math.random() * 0.8;
      const p = c.group.position;
      const a = tmp.copy(p).add(new THREE.Vector3().randomDirection().multiplyScalar(0.17));
      const b = p.clone().add(new THREE.Vector3().randomDirection().multiplyScalar(0.27));
      c.fx.bolt(a.clone(), b, 0x8fa8ff, { width: 0.006, branches: 0 });
    }
  },
  cristal(c, dt, t) {
    c.body.rotation.y += dt * 0.6;
    c.inner.scale.setScalar(1 + Math.sin(t * 4) * 0.15);
    c.shards.forEach((s, i) => {
      const a = t * 1.2 + (i * Math.PI * 2) / c.shards.length;
      s.position.set(Math.cos(a) * 0.34, Math.sin(t * 2 + i) * 0.12, Math.sin(a) * 0.34);
      s.rotation.y += dt * 3;
    });
    c.every(dt, 12, (p) => {
      c.fx.glow.emit(p.x + rnd(0.6), p.y + rnd(0.6), p.z + rnd(0.6), { color: 0xffffff, color2: 0x9fe8ff, size: 0.03, size2: 0, life: 0.7, vy: -0.05 });
    });
  },
  // La Sombra flota, avisa poniéndose roja y se lanza contra la cabeza del jugador.
  // Si choca con un escudo activo, muere; si no, te golpea y vuelve a su sitio.
  sombra(c, dt, t, ctx) {
    c.group.lookAt(ctx.headPos);
    c.stateT -= dt;
    const charging = c.state === 'charge';
    c.every(dt, charging ? 60 : 25, (p) => {
      c.fx.smoke.emit(p.x + rnd(0.2), p.y + rnd(0.2), p.z + rnd(0.2), {
        vx: rnd(0.1), vy: 0.08, vz: rnd(0.1), color: 0x2a0a40, color2: 0x05000a, size: 0.22, size2: 0.4, life: charging ? 0.6 : 1.2, alpha: 0.7,
      });
    });
    if (c.state === 'idle' && c.stateT <= 0) { c.state = 'warn'; c.stateT = 1.2; }
    else if (c.state === 'warn') {
      c.eyeMat.emissive.setRGB(1, Math.abs(Math.sin(t * 12)) * 0.3, 0);
      c.eyeMat.userData.baseEmissive.copy(c.eyeMat.emissive);
      c.halo.material.color.setHex(0xff2020);
      c.halo.material.opacity = 0.4 + Math.abs(Math.sin(t * 12)) * 0.4;
      if (c.stateT <= 0) { c.state = 'charge'; }
    } else if (c.state === 'charge') {
      tmp.copy(ctx.headPos).sub(c.group.position);
      const d = tmp.length();
      c.group.position.addScaledVector(tmp.normalize(), Math.min(d, dt * 2.2));
      const shield = ctx.activeShield();
      if (shield && c.group.position.distanceTo(shield.position) < 0.45) {
        ctx.onShieldBlock(c);
      } else if (d < 0.35) {
        ctx.onPlayerHit(c);
        c.state = 'return';
      }
    } else if (c.state === 'return') {
      tmp.copy(c.home).sub(c.group.position);
      const d = tmp.length();
      c.group.position.addScaledVector(tmp.normalize(), Math.min(d, dt * 1.5));
      if (d < 0.02) { c.state = 'idle'; c.stateT = 4 + Math.random() * 3; }
    }
    if (c.state !== 'warn') {
      c.eyeMat.userData.baseEmissive.setRGB(1, 1, 1);
      c.halo.material.color.setHex(c.def.color);
      c.halo.material.opacity = 0.35;
    }
  },
  golem(c, dt, t) {
    c.body.rotation.y += dt * 0.3;
    c.lavaMat.emissiveIntensity = 1.6 + Math.sin(t * 2.5) * 0.8;
    c.rocks.forEach((r, i) => {
      const a = t * 0.8 + (i * Math.PI * 2) / c.rocks.length;
      r.position.set(Math.cos(a) * 0.36, Math.sin(t * 1.5 + i) * 0.12, Math.sin(a) * 0.36);
      r.rotation.x += dt * 2;
    });
    c.every(dt, 8, (p) => {
      c.fx.glow.emit(p.x + rnd(0.3), p.y - 0.1, p.z + rnd(0.3), { vy: 0.4, vx: rnd(0.2), vz: rnd(0.2), color: 0xffb040, color2: 0xff3000, size: 0.025, life: 1.4 });
    });
  },
  medusa(c, dt, t) {
    const pulse = 1 + Math.sin(t * 3) * 0.08;
    c.body.scale.set(pulse, 2 - pulse, pulse);
    c.tentacles.forEach((tt, i) => { tt.rotation.x = Math.sin(t * 2.5 + i) * 0.35; tt.rotation.z = Math.cos(t * 2 + i) * 0.35; });
    c.every(dt, 10, (p) => {
      c.fx.glow.emit(p.x + rnd(0.2), p.y - 0.2, p.z + rnd(0.2), { vy: -0.15, color: 0xaaffff, color2: 0x3070ff, size: 0.03, size2: 0, life: 1.2 });
    });
  },
  espectro(c, dt, t) {
    c.puffs.forEach((p, i) => {
      p.position.copy(p.userData.o).multiplyScalar(1 + Math.sin(t * 1.7 + i) * 0.6);
      p.scale.setScalar(p.userData.s * (1 + Math.sin(t * 2.3 + i * 2) * 0.15));
      p.material.rotation += dt * (i % 2 ? 0.3 : -0.3);
    });
    c.every(dt, 15, (p) => {
      c.fx.smoke.emit(p.x + rnd(0.2), p.y + rnd(0.2), p.z + rnd(0.2), { vy: 0.1, vx: rnd(0.1), vz: rnd(0.1), color: 0xdde6ff, size: 0.15, size2: 0.35, life: 1.4, alpha: 0.5 });
    });
  },
};
