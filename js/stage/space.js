/**
 * The galaxy's shape, and the stars, dust and gas that fill it. Pure numbers: layouts.js hangs the
 * slabs on the same arms that renderer.js draws the dust along.
 */

export const GALAXY_RADIUS = 46;
export const CORE_RADIUS = 9;
export const ARMS = 4;
const WINDING = 2.1;

/** The angle an arm has reached at a distance from the core. */
export const armAngle = (arm, r) => (arm / ARMS) * Math.PI * 2 + Math.log(Math.max(r, 1) / CORE_RADIUS) * WINDING;

/** Repeatable random numbers, so the sky is the same on every visit. */
export function dice(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const bell = roll => (roll() + roll() + roll() - 1.5) / 1.5;

const STARS = 2600;
const DUST = 15000;
const GAS = 130;
/** Floats per point: position, size, colour, kind (0 far star, 1 dust, 2 gas). */
export const POINT_STRIDE = 8;

export function buildSky() {
  const roll = dice(20190501);
  const points = [];

  for (let i = 0; i < STARS; i += 1) {
    const y = roll() * 2 - 1;
    const angle = roll() * Math.PI * 2;
    const flat = Math.sqrt(1 - y * y);
    const power = 0.25 + 0.75 * roll() ** 5;
    const warm = roll();
    points.push(
      Math.cos(angle) * flat, y, Math.sin(angle) * flat, 1 + 2.4 * roll() ** 9,
      power * (0.75 + warm * 0.25), power * 0.86, power * (1 - warm * 0.3), 0,
    );
  }

  for (let i = 0; i < DUST; i += 1) {
    const inCore = i < DUST * 0.24;
    let x; let y; let z; let r;
    if (inCore) {
      r = CORE_RADIUS * 1.3 * roll() ** 1.4;
      const angle = roll() * Math.PI * 2;
      x = Math.cos(angle) * r;
      z = Math.sin(angle) * r;
      y = bell(roll) * 4 * Math.exp(-r / 7);
    } else {
      r = CORE_RADIUS * 0.7 + (GALAXY_RADIUS * 1.15 - CORE_RADIUS) * roll() ** 0.85;
      const spread = bell(roll) * (0.2 + 0.5 * roll()) + (roll() < 0.18 ? (roll() - 0.5) * 1.6 : 0);
      const angle = armAngle(i % ARMS, r) + spread;
      x = Math.cos(angle) * r;
      z = Math.sin(angle) * r;
      y = bell(roll) * 1.8;
    }
    const heat = Math.exp(-r / 13);
    const pink = !inCore && roll() < 0.07;
    const power = (0.22 + 0.5 * roll() ** 3) * (inCore ? 0.8 : 1);
    points.push(
      x, y, z, 0.05 + 0.09 * roll() ** 4,
      power * (pink ? 1 : 0.62 + heat * 0.38),
      power * (pink ? 0.42 : 0.74 + heat * 0.04),
      power * (pink ? 0.55 : 1 - heat * 0.5), 1,
    );
  }

  for (let i = 0; i < GAS; i += 1) {
    const inCore = i < 12;
    const r = inCore ? CORE_RADIUS * 0.5 * roll() : CORE_RADIUS + (GALAXY_RADIUS - CORE_RADIUS) * roll();
    const angle = inCore ? roll() * Math.PI * 2 : armAngle(i % ARMS, r) + bell(roll) * 0.22;
    const tint = inCore ? [0.15, 0.085, 0.045] : roll() < 0.3 ? [0.07, 0.022, 0.045] : [0.02, 0.036, 0.085];
    points.push(
      Math.cos(angle) * r, bell(roll) * 0.8, Math.sin(angle) * r, inCore ? 9 + roll() * 7 : 6 + roll() * 9,
      ...tint, 2,
    );
  }
  return new Float32Array(points);
}
