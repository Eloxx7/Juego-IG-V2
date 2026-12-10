import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { recognize, RUNES } from './recognizer.js';
import { SPELLS, combine } from './spells.js';
import { Creature } from './creatures.js';
import { FX, Sfx, makeTextSprite, ParticleSystem } from './fx.js';

// ======================================================================
// Escena básica
// ======================================================================
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.xr.setReferenceSpaceType('local-floor');
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const VR_BACKGROUND = new THREE.Color(0x0b0f1e);
scene.background = VR_BACKGROUND;
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 50);
camera.position.set(0, 1.6, 0.3);
scene.add(camera); // necesario para que el HUD (hijo de la cámara) se dibuje

scene.add(new THREE.HemisphereLight(0xbcd0ff, 0x302040, 1.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.2);
sun.position.set(1, 3, 2);
scene.add(sun);

const fx = new FX(scene);
const sfx = new Sfx();

// Sala para el modo VR (se oculta en AR para ver tu habitación)
const room = buildRoom();
scene.add(room);
const VR_FOG = new THREE.FogExp2(0x0b0f1e, 0.06);
scene.fog = VR_FOG;

// Círculo mágico en el suelo, bajo el jugador (visible en AR y VR)
const magicCircle = buildMagicCircle();
scene.add(magicCircle);

// Luces reutilizables para proyectiles e impactos. Añadir o quitar luces en
// tiempo de juego obliga a recompilar shaders (tirón visible en el Quest), así
// que hay un número fijo y se encienden y apagan.
const lightPool = Array.from({ length: 3 }, () => {
  const l = new THREE.PointLight(0xffffff, 0, 2.5, 2);
  l.userData = { ttl: 0, follow: null, base: 0 };
  scene.add(l);
  return l;
});
function borrowLight(color, intensity, { follow = null, ttl = 0.3, position = null } = {}) {
  const l = lightPool.find((x) => x.intensity === 0 && !x.userData.follow) ?? lightPool.reduce((a, b) => (a.userData.ttl < b.userData.ttl ? a : b));
  l.color.setHex(color);
  l.intensity = intensity;
  l.userData = { ttl, follow, base: intensity, total: ttl };
  if (position) l.position.copy(position);
  return l;
}
function updateLights(dt) {
  for (const l of lightPool) {
    const u = l.userData;
    if (u.follow) {
      if (!u.follow.parent) { u.follow = null; u.ttl = 0.15; u.total = 0.15; continue; }
      u.follow.getWorldPosition(l.position);
      l.intensity = u.base * (0.85 + Math.random() * 0.3);
    } else if (u.ttl > 0) {
      u.ttl -= dt;
      l.intensity = Math.max(0, u.base * (u.ttl / u.total));
    } else l.intensity = 0;
  }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  resizeDrawCanvas();
});

// ======================================================================
// HUD flotante delante de la cara (también visible en el visor)
// ======================================================================
const hud = createHud();
camera.add(hud.mesh);

// ======================================================================
// Juego
// ======================================================================
const game = {
  creatures: [],
  projectiles: [],
  shields: [],
  round: 1,
  defeated: 0,
  hits: 0,
  startTime: 0,
  over: false,
  lastRune: '—',
};

// Ronda 1: hechizos simples. Ronda 2: criaturas que solo caen con combinaciones.
const ROUNDS = {
  1: ['llama', 'orbe', 'cristal', 'sombra'],
  2: ['golem', 'medusa', 'espectro', 'sombra'],
};
let roundToken = 0;

function clearBoard() {
  for (const c of game.creatures) scene.remove(c.group);
  for (const p of game.projectiles) scene.remove(p.mesh);
  for (const s of game.shields) scene.remove(s.mesh);
  game.creatures = [];
  game.projectiles = [];
  game.shields = [];
  cancelPending();
}

function startRound(n) {
  clearBoard();
  game.round = n;
  game.defeated = 0;
  // 4 criaturas en arco delante del jugador, a 2–2,8 m y a la altura de los ojos
  const types = [...ROUNDS[n]].sort(() => Math.random() - 0.5);
  types.forEach((type, i) => {
    const angle = THREE.MathUtils.degToRad(-45 + i * 30);
    const r = 2 + Math.random() * 0.8;
    const pos = new THREE.Vector3(Math.sin(angle) * r, 1.25 + Math.random() * 0.5, -Math.cos(angle) * r);
    const c = new Creature(type, pos, fx);
    game.creatures.push(c);
    scene.add(c.group);
    setTimeout(() => {
      fx.burst(pos, c.def.color, { count: 40, speed: 1.2, life: 0.7 });
      fx.shockwave(pos, c.def.color, { radius: 0.6, facing: headPos });
    }, i * 150);
  });
  hud.message = n === 1 ? 'Dibuja una runa con el gatillo' : 'Ronda 2: dibuja dos runas seguidas para combinarlas';
}

function resetGame() {
  roundToken++;
  game.hits = 0;
  game.over = false;
  game.startTime = performance.now();
  game.lastRune = '—';
  startRound(1);
}

const headPos = new THREE.Vector3();
const creatureCtx = {
  headPos,
  activeShield: () => game.shields.find((s) => s.life > 0) ?? null,
  onShieldBlock: (c) => {
    if (c.hit('escudo') === 'kill') onKill(c);
  },
  onPlayerHit: (c) => {
    game.hits++;
    sfx.hurt();
    pulseAll(1.0, 250);
    hud.message = '¡La Sombra te ha golpeado! Usa el escudo ◯';
    fx.burst(headPos.clone().add(new THREE.Vector3(0, 0, -0.4)), 0x9b4dff, { count: 30, speed: 1 });
  },
};

function onKill(c) {
  game.defeated++;
  sfx.kill();
  const at = c.group.position.clone();
  fx.burst(at, c.def.color, { count: 90, speed: 2.4, life: 1.1, color2: 0x000000, gravity: 0.8 });
  fx.burst(at, 0xffffff, { count: 30, speed: 1.2, life: 0.5, size: 0.04 });
  fx.shockwave(at, c.def.color, { radius: 1.2, life: 0.6, facing: headPos });
  fx.flash(at, c.def.color, 1.4, 0.4);
  borrowLight(c.def.color, 4, { position: at, ttl: 0.5 });
  magicPulse(c.def.color);
  fx.floatText(`¡${c.def.name} vencida!`, c.group.position.clone().add(new THREE.Vector3(0, 0.3, 0)), '#aaffaa');
  if (!game.creatures.every((x) => !x.alive)) return;
  if (game.round < Object.keys(ROUNDS).length) {
    hud.message = `¡Ronda ${game.round} superada! Prepárate para combinar runas…`;
    toast(`¡Ronda ${game.round} superada!`);
    const token = roundToken;
    const next = game.round + 1;
    setTimeout(() => { if (token === roundToken) startRound(next); }, 3000);
    return;
  }
  game.over = true;
  const secs = ((performance.now() - game.startTime) / 1000).toFixed(1);
  hud.message = `¡Victoria en ${secs}s! Aprieta el botón lateral (grip) o R para repetir`;
  setTimeout(() => sfx.win(), 400);
}

function onImmune(c, spell) {
  sfx.immune();
  fx.floatText(`Inmune a ${SPELLS[spell].label}`, c.group.position.clone().add(new THREE.Vector3(0, 0.3, 0)), '#ff9999');
}

// ======================================================================
// Hechizos
// ======================================================================

/** Elige la criatura viva más cercana al rayo de apuntado (cono de 30°). */
function pickTarget(origin, dir) {
  let best = null;
  let bestAngle = THREE.MathUtils.degToRad(30);
  const v = new THREE.Vector3();
  for (const c of game.creatures) {
    if (!c.alive) continue;
    v.copy(c.group.position).sub(origin).normalize();
    const a = v.angleTo(dir);
    if (a < bestAngle) { bestAngle = a; best = c; }
  }
  return best;
}

const COMBO_PARTS = {
  plasma: ['fuego', 'rayo'], tormenta: ['rayo', 'hielo'], vapor: ['fuego', 'hielo'],
  escudoIgneo: ['escudo', 'fuego'], escudoElectrico: ['escudo', 'rayo'], muroHielo: ['escudo', 'hielo'],
};

function castSpell(spell, origin, dir) {
  const def = SPELLS[spell];
  magicPulse(def.color);
  (COMBO_PARTS[spell] ?? [spell]).forEach((s) => sfx.cast(s));

  if (def.kind === 'shield') {
    // Escudo: disco translúcido entre tú y lo que viene. Los combinados duran
    // más, y el muro de hielo es más grande.
    const radius = spell === 'muroHielo' ? 0.5 : 0.35;
    const forward = new THREE.Vector3();
    getHeadDirection(forward);
    const mesh = new THREE.Group();
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(radius, 48),
      new THREE.MeshBasicMaterial({ color: def.color, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(radius, 0.012, 8, 64),
      new THREE.MeshBasicMaterial({ color: def.color, transparent: true }),
    );
    mesh.add(disc, ring);
    mesh.position.copy(headPos).addScaledVector(forward, 0.6);
    mesh.lookAt(headPos);
    scene.add(mesh);
    mesh.updateMatrixWorld();
    fx.shockwave(mesh.position, def.color, { radius: radius * 1.6, life: 0.4, facing: headPos });
    fx.flash(mesh.position, def.color, radius * 3, 0.3);
    game.shields.push({ mesh, position: mesh.position, life: def.combo ? 6 : 4, spell, sparkT: 0 });
    return;
  }

  const target = pickTarget(origin, dir);

  if (def.kind === 'instant') {
    // Rayo y tormenta helada: instantáneos
    const end = target ? target.group.position.clone() : origin.clone().addScaledVector(dir, 6);
    fx.bolt(origin, end, def.color, { branches: 3 });
    fx.burst(end, def.color, { count: 30, speed: 1.6, life: 0.5, size: 0.05 });
    borrowLight(def.color, 5, { position: end, ttl: 0.25 });
    if (spell === 'tormenta') {
      fx.bolt(origin, end, 0xffffff, { width: 0.015, branches: 2 });
      fx.burst(end, 0xbff4ff, { count: 50, speed: 1.8, color2: 0x3070ff, gravity: 1.5 });
    }
    if (target) applyHit(target, spell);
    return;
  }

  // Proyectiles con algo de autoapuntado
  let mesh;
  let speed = 4;
  if (spell === 'fuego') {
    mesh = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12), new THREE.MeshBasicMaterial({ color: 0xfff0c0 }));
    mesh.add(fx.glowSprite(0xff7a1a, 0.45));
    borrowLight(0xff7a1a, 2.5, { follow: mesh });
  } else if (spell === 'hielo') {
    mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.06, 0), new THREE.MeshStandardMaterial({ color: 0xeefaff, emissive: 0x4fa8d8, emissiveIntensity: 1.5, metalness: 0.2, roughness: 0.1, flatShading: true }));
    mesh.add(fx.glowSprite(0x9fd8ff, 0.35));
  } else if (spell === 'plasma') {
    mesh = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), new THREE.MeshBasicMaterial({ color: 0xf0c8ff }));
    mesh.add(new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), new THREE.MeshBasicMaterial({ color: def.color, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false })));
    mesh.add(fx.glowSprite(def.color, 0.6));
    borrowLight(def.color, 3, { follow: mesh });
    speed = 5;
  } else {
    // vapor: nube que avanza más despacio
    mesh = new THREE.Group();
    for (let i = 0; i < 5; i++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false }));
      puff.position.randomDirection().multiplyScalar(0.05);
      mesh.add(puff);
    }
    speed = 3;
  }
  mesh.position.copy(origin);
  scene.add(mesh);
  game.projectiles.push({ spell, mesh, vel: dir.clone().multiplyScalar(speed), target, life: 3.5, trailT: 0 });
}

// Estela de cada proyectil, emitida a ritmo constante (independiente de los fps)
const TRAILS = {
  fuego: { rate: 120, fn: (q) => fx.glow.emit(q.x + r(0.04), q.y + r(0.04), q.z + r(0.04), { vy: 0.3, color: 0xffe080, color2: 0xff2000, size: 0.09, size2: 0.01, life: 0.45, drag: 0.94 }) },
  hielo: { rate: 70, fn: (q) => fx.glow.emit(q.x + r(0.05), q.y + r(0.05), q.z + r(0.05), { vy: -0.2, color: 0xffffff, color2: 0x4fa8ff, size: 0.035, size2: 0, life: 0.6 }) },
  plasma: { rate: 120, fn: (q) => fx.glow.emit(q.x + r(0.06), q.y + r(0.06), q.z + r(0.06), { vx: r(0.4), vy: r(0.4), vz: r(0.4), color: 0xffffff, color2: 0xa040ff, size: 0.08, size2: 0, life: 0.4 }) },
  vapor: { rate: 50, fn: (q) => fx.smoke.emit(q.x + r(0.08), q.y + r(0.08), q.z + r(0.08), { vy: 0.15, color: 0xffffff, color2: 0xc8d8ff, size: 0.2, size2: 0.45, life: 0.9, alpha: 0.6 }) },
};
function r(a) { return (Math.random() - 0.5) * a; }
function emitTrail(p, dt) {
  const tr = TRAILS[p.spell];
  p.trailT += dt * tr.rate;
  while (p.trailT >= 1) { p.trailT -= 1; tr.fn(p.mesh.position); }
  if (p.spell === 'plasma' && Math.random() < dt * 6) {
    fx.bolt(p.mesh.position.clone(), p.mesh.position.clone().add(new THREE.Vector3().randomDirection().multiplyScalar(0.2)), 0xfff066, { width: 0.006, branches: 0 });
  }
}

function applyHit(c, spell) {
  const r = c.hit(spell);
  if (r === 'kill') onKill(c);
  else if (r === 'immune') onImmune(c, spell);
}

function updateSpells(dt) {
  const toTarget = new THREE.Vector3();
  for (let i = game.projectiles.length - 1; i >= 0; i--) {
    const p = game.projectiles[i];
    const color = SPELLS[p.spell].color;
    p.life -= dt;
    if (p.target?.alive) {
      toTarget.copy(p.target.group.position).sub(p.mesh.position).normalize().multiplyScalar(p.vel.length());
      p.vel.lerp(toTarget, Math.min(1, dt * 4));
    }
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.rotation.x += dt * 8;
    p.mesh.rotation.y += dt * 6;
    emitTrail(p, dt);
    let done = p.life <= 0;
    for (const c of game.creatures) {
      if (c.alive && p.mesh.position.distanceTo(c.group.position) < c.radius + 0.07) {
        fx.burst(p.mesh.position, color, { count: 45, speed: 1.6, color2: 0x000000 });
        fx.flash(p.mesh.position, color, 0.8, 0.25);
        borrowLight(color, 3, { position: p.mesh.position, ttl: 0.3 });
        applyHit(c, p.spell);
        done = true;
        break;
      }
    }
    if (done) {
      scene.remove(p.mesh);
      game.projectiles.splice(i, 1);
    }
  }
  for (let i = game.shields.length - 1; i >= 0; i--) {
    const s = game.shields[i];
    s.life -= dt;
    const k = Math.max(s.life, 0);
    s.mesh.children[0].material.opacity = 0.25 * Math.min(1, k) + Math.sin(performance.now() / 80) * 0.03;
    s.mesh.children[1].material.opacity = Math.min(1, k);
    // Chispas del elemento en los escudos combinados
    if (SPELLS[s.spell].combo && (s.sparkT -= dt) <= 0) {
      s.sparkT = 0.03;
      const a = Math.random() * Math.PI * 2;
      const rad = s.spell === 'muroHielo' ? 0.5 : 0.35;
      const q = new THREE.Vector3(Math.cos(a) * rad, Math.sin(a) * rad, 0).applyMatrix4(s.mesh.matrixWorld);
      for (let k = 0; k < 4; k++) fx.glow.emit(q.x, q.y, q.z, { vx: r(0.3), vy: r(0.3) + (s.spell === 'escudoIgneo' ? 0.4 : 0), vz: r(0.3), color: 0xffffff, color2: SPELLS[s.spell].color, size: 0.05, life: 0.5 });
    }
    if (s.life <= 0) {
      scene.remove(s.mesh);
      game.shields.splice(i, 1);
    }
  }
}

// ======================================================================
// Combinaciones: una runa queda "cargada" COMBO_WINDOW segundos. Si en ese
// tiempo empiezas a dibujar otra, se esperan y se funden en un hechizo
// combinado. Si no, la cargada se lanza sola.
// ======================================================================
const COMBO_WINDOW = 0.8;
let pending = null;
const chargeOrb = new THREE.Mesh(
  new THREE.SphereGeometry(0.03, 16, 12),
  new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
);
chargeOrb.visible = false;
chargeOrb.add(fx.glowSprite(0xffffff, 0.18));
scene.add(chargeOrb);

function anyStrokeActive() {
  return !!mouseStroke || controllers.some((c) => c.userData.stroke);
}

function aimFrom(p) {
  // Con mando, se lanza desde donde apuntas AHORA (puedes apuntar tras dibujar)
  if (p.controller?.userData.inputSource) {
    const origin = new THREE.Vector3();
    p.controller.userData.tip.getWorldPosition(origin);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(p.controller.getWorldQuaternion(new THREE.Quaternion())).normalize();
    return { origin, dir };
  }
  return { origin: p.origin, dir: p.dir };
}

function firePending() {
  if (!pending) return;
  const p = pending;
  cancelPending();
  const { origin, dir } = aimFrom(p);
  castSpell(p.spell, origin, dir);
}

function cancelPending() {
  pending = null;
  chargeOrb.visible = false;
}

function updatePending(dt) {
  if (!pending) return;
  if (pending.controller?.userData.inputSource) pending.controller.userData.tip.getWorldPosition(chargeOrb.position);
  else chargeOrb.position.copy(pending.origin);
  chargeOrb.scale.setScalar(1 + Math.sin(performance.now() / 60) * 0.2);
  if (anyStrokeActive()) return; // esperando a la segunda runa
  pending.t -= dt;
  if (pending.t <= 0) firePending();
}

function handleRecognition(result, origin, dir, controller = null) {
  if (!result.name) {
    game.lastRune = `? (${Math.round(result.score * 100)}%)`;
    hud.message = 'Runa no reconocida: prueba más grande y más despacio';
    sfx.fail();
    toast('Runa no reconocida');
    firePending(); // la runa cargada no se pierde
    return;
  }
  const rune = RUNES[result.name];
  const pct = Math.round(result.score * 100);

  if (pending) {
    const spell = combine(pending.spell, rune.spell);
    const label = SPELLS[spell].label;
    game.lastRune = `${SPELLS[pending.spell].label} + ${SPELLS[rune.spell].label} → ${label}`;
    hud.message = '';
    toast(SPELLS[spell].combo ? `¡Combinación! ${label}` : label);
    cancelPending();
    castSpell(spell, origin, dir);
    return;
  }

  game.lastRune = `${rune.label} → ${SPELLS[rune.spell].label} (${pct}%)`;
  hud.message = 'Dibuja otra runa ya para combinar';
  toast(`${rune.label} → ${SPELLS[rune.spell].label}`);
  pending = { spell: rune.spell, origin, dir, controller, t: COMBO_WINDOW };
  chargeOrb.material.color.setHex(SPELLS[rune.spell].color);
  chargeOrb.children[0].material.color.setHex(SPELLS[rune.spell].color);
  chargeOrb.visible = true;
}

// ======================================================================
// Entrada en XR: dibujar con mando o mano (gatillo / pellizco)
// ======================================================================
const controllerFactory = new XRControllerModelFactory();
const handFactory = new XRHandModelFactory();
const controllers = [];

for (let i = 0; i < 2; i++) {
  const controller = renderer.xr.getController(i);
  controller.userData.index = i;
  controller.addEventListener('connected', (e) => { controller.userData.inputSource = e.data; });
  controller.addEventListener('disconnected', () => { controller.userData.inputSource = null; endStroke(controller, true); });
  controller.addEventListener('selectstart', () => beginStroke(controller));
  controller.addEventListener('selectend', () => endStroke(controller));
  controller.addEventListener('squeezestart', () => { if (game.over) resetGame(); });

  // Punta luminosa (de donde sale el trazo) y rayo de apuntado
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.008, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  tip.position.z = -0.03;
  controller.add(tip);
  controller.userData.tip = tip;
  const ray = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, -0.03), new THREE.Vector3(0, 0, -1.5)]),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25 }),
  );
  controller.add(ray);
  scene.add(controller);

  const grip = renderer.xr.getControllerGrip(i);
  grip.add(controllerFactory.createControllerModel(grip));
  scene.add(grip);

  const hand = renderer.xr.getHand(i);
  hand.add(handFactory.createHandModel(hand, 'mesh'));
  scene.add(hand);

  controllers.push(controller);
}

// ----- Trazo 3D -----
// Cada mano tiene su propio sistema de partículas para el trazo: un núcleo
// blanco y un halo violeta. Al soltar, el trazo toma el color de la runa y se
// deshace en chispas.
const MAX_STROKE = 1024;
const STROKE_COLOR = 0xb89cff;

function beginStroke(controller) {
  sfx.unlock();
  if (game.over) return;
  if (!controller.userData.trail) controller.userData.trail = new ParticleSystem(scene, { max: MAX_STROKE * 2, additive: true, map: fx.dotTex });
  controller.userData.trail.clear();
  controller.userData.stroke = { points: [] };
}

function strokeDot(trail, v) {
  trail.emit(v.x, v.y, v.z, { color: STROKE_COLOR, size: 0.05, size2: 0.05, life: 1e6, fadeIn: false, alpha: 0.5 });
  trail.emit(v.x, v.y, v.z, { color: 0xffffff, size: 0.014, size2: 0.014, life: 1e6, fadeIn: false });
}

function dissolveStroke(trail, color) {
  if (!trail) return;
  if (color !== null) {
    let n = 0;
    trail.forEachAlive((x, y, z) => {
      if (n++ % 6) return;
      fx.glow.emit(x, y, z, { vx: r(0.5), vy: Math.random() * 0.6, vz: r(0.5), color: 0xffffff, color2: color, size: 0.04, size2: 0, life: 0.7 });
    });
  }
  trail.fadeAll(color === null ? 0.35 : 0.55, color ?? 0xff3030);
}

const tmpV = new THREE.Vector3();

function sampleStroke(controller) {
  const stroke = controller.userData.stroke;
  if (!stroke) return;
  controller.userData.tip.getWorldPosition(tmpV);
  const last = stroke.points[stroke.points.length - 1];
  if (last && last.distanceTo(tmpV) < 0.004) return;
  if (stroke.points.length >= MAX_STROKE) return;
  stroke.points.push(tmpV.clone());
  strokeDot(controller.userData.trail, tmpV);
}

function endStroke(controller, cancel = false) {
  const stroke = controller.userData.stroke;
  if (!stroke) return;
  controller.userData.stroke = null;
  const trail = controller.userData.trail;
  if (cancel) { dissolveStroke(trail, null); return; }

  const pts2d = projectStroke(stroke.points);
  const result = recognize(pts2d);
  dissolveStroke(trail, result.name ? RUNES[result.name].color : null);

  const origin = new THREE.Vector3();
  controller.userData.tip.getWorldPosition(origin);
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(controller.getWorldQuaternion(new THREE.Quaternion())).normalize();
  if (result.name) pulse(controller, 0.7, 80);
  handleRecognition(result, origin, dir, controller);
}

/**
 * Proyecta el trazo 3D sobre un plano perpendicular a la línea cabeza→trazo,
 * así da igual si dibujas delante, a un lado o un poco inclinado.
 */
function projectStroke(points) {
  const c = new THREE.Vector3();
  points.forEach((p) => c.add(p));
  c.divideScalar(points.length);
  const forward = c.clone().sub(headPos).normalize();
  const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, forward).normalize();
  const d = new THREE.Vector3();
  // y hacia abajo como en pantalla; escala en mm para evitar números minúsculos
  return points.map((p) => {
    d.copy(p).sub(c);
    return { x: d.dot(right) * 1000, y: -d.dot(up) * 1000 };
  });
}

function pulse(controller, intensity, ms) {
  const gp = controller.userData.inputSource?.gamepad;
  gp?.hapticActuators?.[0]?.pulse?.(intensity, ms);
}
function pulseAll(i, ms) { controllers.forEach((c) => pulse(c, i, ms)); }

// ======================================================================
// Entrada de escritorio (ratón/táctil) para probar sin visor
// ======================================================================
const drawCanvas = document.getElementById('draw');
const dctx = drawCanvas.getContext('2d');
function resizeDrawCanvas() {
  drawCanvas.width = window.innerWidth;
  drawCanvas.height = window.innerHeight;
}
resizeDrawCanvas();

let mouseStroke = null;
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (renderer.xr.isPresenting) return;
  sfx.unlock();
  if (game.over) { resetGame(); return; }
  mouseStroke = [{ x: e.clientX, y: e.clientY }];
});
window.addEventListener('pointermove', (e) => {
  if (!mouseStroke) return;
  mouseStroke.push({ x: e.clientX, y: e.clientY });
  dctx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);
  dctx.strokeStyle = '#c9b6ff';
  dctx.lineWidth = 5;
  dctx.lineCap = dctx.lineJoin = 'round';
  dctx.shadowColor = '#8a6bff';
  dctx.shadowBlur = 12;
  dctx.beginPath();
  mouseStroke.forEach((p, i) => (i ? dctx.lineTo(p.x, p.y) : dctx.moveTo(p.x, p.y)));
  dctx.stroke();
});
window.addEventListener('pointerup', () => {
  if (!mouseStroke) return;
  const pts = mouseStroke;
  mouseStroke = null;
  setTimeout(() => dctx.clearRect(0, 0, drawCanvas.width, drawCanvas.height), 250);
  if (pts.length < 2) return;
  const result = recognize(pts);
  // Lanza desde la cámara hacia el centro del trazo
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const ndc = new THREE.Vector2((cx / window.innerWidth) * 2 - 1, -(cy / window.innerHeight) * 2 + 1);
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(ndc, camera);
  const origin = camera.position.clone().add(new THREE.Vector3(0.15, -0.2, -0.2));
  const target = raycaster.ray.at(4, new THREE.Vector3());
  handleRecognition(result, origin, target.sub(origin).normalize());
});
window.addEventListener('keydown', (e) => { if (e.key === 'r' || e.key === 'R') resetGame(); });

// ======================================================================
// Botones de entrada en AR / VR
// ======================================================================
// Suposición: preferimos AR (passthrough del Quest 3) y ofrecemos VR como alternativa.
const buttons = document.getElementById('buttons');
const status = document.getElementById('status');
let currentMode = null;

async function setupButtons() {
  if (!('xr' in navigator)) {
    status.textContent = 'WebXR no disponible (¿HTTPS?). Modo escritorio: dibuja con el ratón.';
    return;
  }
  const [ar, vr] = await Promise.all([
    navigator.xr.isSessionSupported('immersive-ar').catch(() => false),
    navigator.xr.isSessionSupported('immersive-vr').catch(() => false),
  ]);
  if (ar) addXRButton('Entrar en AR', 'immersive-ar', false);
  if (vr) addXRButton('Entrar en VR', 'immersive-vr', ar);
  status.textContent = ar || vr
    ? `Listo. ${ar ? 'AR (passthrough)' : ''}${ar && vr ? ' y ' : ''}${vr ? 'VR' : ''} disponibles. También puedes probar con el ratón.`
    : 'Este navegador no ofrece AR ni VR inmersivo. Modo escritorio: dibuja con el ratón.';
}

function addXRButton(label, mode, secondary) {
  const b = document.createElement('button');
  b.textContent = label;
  if (secondary) b.classList.add('secondary');
  b.onclick = async () => {
    sfx.unlock();
    if (renderer.xr.isPresenting) { renderer.xr.getSession().end(); return; }
    try {
      const session = await navigator.xr.requestSession(mode, { optionalFeatures: ['local-floor', 'hand-tracking'] });
      currentMode = mode;
      session.addEventListener('end', onSessionEnd);
      await renderer.xr.setSession(session);
      onSessionStart();
    } catch (err) {
      status.textContent = `No se pudo abrir ${label}: ${err.message}`;
    }
  };
  buttons.appendChild(b);
}

function onSessionStart() {
  const isAR = currentMode === 'immersive-ar';
  room.visible = !isAR;
  scene.background = isAR ? null : VR_BACKGROUND;
  scene.fog = isAR ? null : VR_FOG;
  resetGame();
}
function onSessionEnd() {
  room.visible = true;
  scene.background = VR_BACKGROUND;
  scene.fog = VR_FOG;
  currentMode = null;
  camera.position.set(0, 1.6, 0.3);
  camera.quaternion.identity();
}

// ======================================================================
// Bucle principal
// ======================================================================
const clock = new THREE.Clock();
let hudTimer = 0;

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;

  if (renderer.xr.isPresenting) renderer.xr.getCamera().getWorldPosition(headPos);
  else camera.getWorldPosition(headPos);

  for (const c of controllers) sampleStroke(c);

  for (let i = game.creatures.length - 1; i >= 0; i--) {
    const c = game.creatures[i];
    if (c.update(dt, t, creatureCtx)) {
      scene.remove(c.group);
      game.creatures.splice(i, 1);
    }
  }
  updateSpells(dt);
  updatePending(dt);
  updateLights(dt);
  for (const c of controllers) c.userData.trail?.update(dt);
  updateEnvironment(dt, t);
  updateParticleScale();
  fx.update(dt);

  hudTimer -= dt;
  if (hudTimer <= 0) { hudTimer = 0.2; hud.draw(); }

  renderer.render(scene, camera);
});

resetGame();
setupButtons();

// ======================================================================
// Utilidades
// ======================================================================
function getHeadDirection(out) {
  const cam = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
  cam.getWorldDirection(out);
  out.y *= 0.3; // escudo más bien horizontal, delante del pecho/cara
  return out.normalize();
}

let toastTimer;
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.style.opacity = 1;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.style.opacity = 0), 1500);
}

function createHud() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.5, 0.125),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }),
  );
  mesh.position.set(0, -0.28, -0.9);
  mesh.rotation.x = -0.25;
  mesh.renderOrder = 999;
  const h = {
    mesh,
    message: '',
    draw() {
      mesh.visible = renderer.xr.isPresenting; // en escritorio ya está el panel HTML
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(10,14,30,0.7)';
      ctx.beginPath();
      ctx.roundRect(0, 0, canvas.width, canvas.height, 32);
      ctx.fill();
      ctx.fillStyle = '#e8ecff';
      ctx.font = 'bold 44px system-ui, sans-serif';
      const secs = game.over ? '' : `  ·  ${Math.floor((performance.now() - game.startTime) / 1000)}s`;
      ctx.fillText(`Ronda ${game.round}  ·  Vencidas ${game.defeated}/4  ·  Golpes ${game.hits}${secs}`, 32, 70);
      ctx.font = '36px system-ui, sans-serif';
      ctx.fillStyle = '#c9b6ff';
      ctx.fillText(`Última runa: ${game.lastRune}`, 32, 135);
      ctx.fillStyle = '#ffd27a';
      ctx.fillText(h.message || (game.round === 1 ? '◯ escudo   △ fuego   ⚡ rayo   🌀 hielo' : 'Combina: ⚡+△ plasma · ⚡+🌀 tormenta · △+🌀 vapor'), 32, 205);
      tex.needsUpdate = true;
    },
  };
  return h;
}

function buildRoom() {
  const g = new THREE.Group();

  // Cielo con degradado y estrellas (shader barato, sin texturas)
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(30, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `varying vec3 vP;
        float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164))) * 43758.5453); }
        void main(){
          float y = vP.y;
          vec3 c = mix(vec3(0.05,0.04,0.12), vec3(0.01,0.015,0.05), smoothstep(-0.1, 0.6, y));
          c += vec3(0.25,0.12,0.45) * pow(1.0 - abs(y), 6.0) * 0.5;
          vec3 cell = floor(vP * 180.0);
          float st = step(0.9975, h(cell)) * smoothstep(0.0, 0.3, y);
          c += vec3(st);
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  g.add(sky);

  // Suelo de piedra oscura con brillo radial
  const fc = document.createElement('canvas');
  fc.width = fc.height = 512;
  const fg = fc.getContext('2d');
  const grad = fg.createRadialGradient(256, 256, 0, 256, 256, 256);
  grad.addColorStop(0, '#2a2f5a');
  grad.addColorStop(0.5, '#151a36');
  grad.addColorStop(1, '#090c1c');
  fg.fillStyle = grad;
  fg.fillRect(0, 0, 512, 512);
  fg.strokeStyle = 'rgba(120,140,255,0.12)';
  fg.lineWidth = 2;
  for (let r = 40; r < 256; r += 36) { fg.beginPath(); fg.arc(256, 256, r, 0, Math.PI * 2); fg.stroke(); }
  for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; fg.beginPath(); fg.moveTo(256 + Math.cos(a) * 40, 256 + Math.sin(a) * 40); fg.lineTo(256 + Math.cos(a) * 256, 256 + Math.sin(a) * 256); fg.stroke(); }
  const ftex = new THREE.CanvasTexture(fc);
  ftex.colorSpace = THREE.SRGBColorSpace;
  const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 64), new THREE.MeshBasicMaterial({ map: ftex }));
  floor.rotation.x = -Math.PI / 2;
  g.add(floor);

  // Columnas con anillos de runas luminosas
  const colMat = new THREE.MeshLambertMaterial({ color: 0x4a55a0 });
  const bandMat = new THREE.MeshBasicMaterial({ color: 0x7f6bff });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 4.5, 16), colMat);
    col.position.set(Math.cos(a) * 6, 2.25, Math.sin(a) * 6);
    g.add(col);
    for (const y of [0.6, 2.4]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.015, 6, 32), bandMat);
      band.rotation.x = Math.PI / 2;
      band.position.set(col.position.x, y, col.position.z);
      g.add(band);
    }
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.12, 0), new THREE.MeshBasicMaterial({ color: 0xb8a8ff }));
    crystal.position.set(col.position.x, 4.75, col.position.z);
    crystal.add(fx.glowSprite(0x8f7bff, 1.2, 0.8));
    g.add(crystal);
  }

  // Polvo mágico flotando
  const N = 300;
  const dust = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) dust.set([(Math.random() - 0.5) * 12, Math.random() * 4, (Math.random() - 0.5) * 12], i * 3);
  const dgeo = new THREE.BufferGeometry();
  dgeo.setAttribute('position', new THREE.BufferAttribute(dust, 3));
  const motes = new THREE.Points(dgeo, new THREE.PointsMaterial({ color: 0x9f8fff, size: 0.025, map: fx.dotTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.8 }));
  motes.name = 'dust';
  g.add(motes);
  return g;
}

function buildMagicCircle() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.translate(256, 256);
  g.strokeStyle = '#ffffff';
  g.fillStyle = '#ffffff';
  g.shadowColor = '#ffffff';
  g.shadowBlur = 8;
  g.lineWidth = 4;
  for (const rr of [240, 200, 120]) { g.beginPath(); g.arc(0, 0, rr, 0, Math.PI * 2); g.stroke(); }
  // Estrella de 6 puntas
  g.lineWidth = 3;
  for (const off of [0, Math.PI / 3]) {
    g.beginPath();
    for (let k = 0; k <= 3; k++) { const a = off + (k / 3) * Math.PI * 2 - Math.PI / 2; k ? g.lineTo(Math.cos(a) * 200, Math.sin(a) * 200) : g.moveTo(Math.cos(a) * 200, Math.sin(a) * 200); }
    g.stroke();
  }
  // Las 4 runas del juego en el anillo exterior
  g.font = 'bold 30px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const glyphs = ['◯', '△', 'ϟ', '@', '◯', '△', 'ϟ', '@'];
  glyphs.forEach((ch, i) => {
    const a = (i / glyphs.length) * Math.PI * 2;
    g.save();
    g.rotate(a);
    g.fillText(ch, 0, -220);
    g.restore();
  });
  const tex = new THREE.CanvasTexture(c);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1.4, 1.4),
    new THREE.MeshBasicMaterial({ map: tex, color: 0x8f7bff, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.01;
  mesh.userData.pulse = 0;
  return mesh;
}

const CIRCLE_BASE = new THREE.Color(0x8f7bff);
function magicPulse(color) {
  magicCircle.userData.pulse = 1;
  magicCircle.material.color.setHex(color);
}

function updateEnvironment(dt, t) {
  // El círculo sigue al jugador por el suelo y gira despacio
  magicCircle.position.x = headPos.x;
  magicCircle.position.z = headPos.z;
  magicCircle.rotation.z += dt * 0.15;
  const u = magicCircle.userData;
  u.pulse = Math.max(0, u.pulse - dt * 1.5);
  if (u.pulse === 0) magicCircle.material.color.lerp(CIRCLE_BASE, dt * 3);
  magicCircle.material.opacity = 0.35 + u.pulse * 0.5 + Math.sin(t * 2) * 0.05;
  magicCircle.scale.setScalar(1 + u.pulse * 0.15);
  if (room.visible) {
    const dust = room.getObjectByName('dust');
    const a = dust.geometry.attributes.position;
    for (let i = 0; i < a.count; i++) {
      let y = a.getY(i) + dt * 0.05;
      if (y > 4) y = 0;
      a.setY(i, y);
      a.setX(i, a.getX(i) + Math.sin(t * 0.5 + i) * dt * 0.02);
    }
    a.needsUpdate = true;
  }
}

// Tamaño de partícula en píxeles según la resolución del ojo / la pantalla
function updateParticleScale() {
  if (renderer.xr.isPresenting) {
    const xrCam = renderer.xr.getCamera();
    const layer = renderer.xr.getSession()?.renderState.baseLayer;
    const h = layer ? layer.framebufferHeight : 1800;
    const yy = xrCam.cameras[0]?.projectionMatrix.elements[5] ?? 1;
    fx.setScale(h, yy);
  } else {
    fx.setScale(renderer.domElement.height, camera.projectionMatrix.elements[5]);
  }
}

// Exponer para depurar desde la consola
window.__runas = { game, castSpell, resetGame, startRound, makeTextSprite, scene, room, renderer };
