// Catálogo de hechizos y reglas de combinación.
// Dos runas distintas dibujadas seguidas (ver COMBO_WINDOW en main.js) se funden
// en un hechizo combinado. La misma runa dos veces lanza el hechizo simple.

export const SPELLS = {
  // Simples
  escudo: { label: 'Escudo', kind: 'shield', color: 0x66e0ff },
  fuego: { label: 'Fuego', kind: 'projectile', color: 0xff7a1a },
  rayo: { label: 'Rayo', kind: 'instant', color: 0xfff066 },
  hielo: { label: 'Hielo', kind: 'projectile', color: 0xaaddff },
  // Combinados
  plasma: { label: 'Plasma', kind: 'projectile', color: 0xd36bff, combo: true },
  tormenta: { label: 'Tormenta helada', kind: 'instant', color: 0x7fe8ff, combo: true },
  vapor: { label: 'Vapor', kind: 'projectile', color: 0xf2f2f2, combo: true },
  escudoIgneo: { label: 'Escudo ígneo', kind: 'shield', color: 0xff8a3a, combo: true },
  escudoElectrico: { label: 'Escudo eléctrico', kind: 'shield', color: 0xfff066, combo: true },
  muroHielo: { label: 'Muro de hielo', kind: 'shield', color: 0xbff4ff, combo: true },
};

const COMBOS = {
  'fuego+rayo': 'plasma',
  'hielo+rayo': 'tormenta',
  'fuego+hielo': 'vapor',
  'escudo+fuego': 'escudoIgneo',
  'escudo+rayo': 'escudoElectrico',
  'escudo+hielo': 'muroHielo',
};

/** Devuelve el hechizo combinado de dos simples (el orden no importa). */
export function combine(a, b) {
  if (a === b) return a;
  return COMBOS[[a, b].sort().join('+')] ?? b;
}
