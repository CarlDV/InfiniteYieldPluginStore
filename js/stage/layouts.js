/**
 * The shapes the catalogue can take.
 *
 * A layout receives plugins and answers three questions: where each slab goes (`place`), where the
 * camera starts (`view`), and which words belong in the scene (`labels`). There is no DOM and no
 * WebGL in this file.
 *
 *   loop      the Infinite Yield mark, newest to oldest, always moving
 *   timeline  one column per month
 *   authors   one tower per author
 *   wall      A to Z on the inside of a cylinder
 *   galaxy    a spiral in outer space, newest at the core
 *   grid      a flat spread for a handful of search results
 */
import { aboutY, clamp, cross, dot, fromAxes, normalize, quatMultiply } from './math.js';
import { SLAB_HEIGHT, SLAB_WIDTH } from './renderer.js';
import { ARMS, armAngle, bell, CORE_RADIUS, dice, GALAXY_RADIUS } from './space.js';

export const FOV = 0.62;
const FACE_UP = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
const UPRIGHT = [0, 0, 0, 1];

/** How far back the camera has to stand to see width by height. */
export function fit(width, height, aspect) {
  const half = Math.tan(FOV / 2);
  return Math.max(height / 2 / half, width / 2 / (half * aspect));
}

/* ---- Loop ------------------------------------------------------------------------------- */

const LEMNISCATE_LENGTH = 5.2441;
const SAMPLES = 1440;

/** A lemniscate resampled so that equal steps cover equal distance. */
function buildTrack(size, tilt, lift) {
  const point = t => {
    const d = 1 + Math.sin(t) ** 2;
    const x = (size * Math.cos(t)) / d;
    const y = (size * Math.sin(t) * Math.cos(t)) / d;
    return [
      x * Math.cos(tilt) - y * Math.sin(tilt),
      x * Math.sin(tilt) + y * Math.cos(tilt),
      Math.sin(t) * lift,
    ];
  };
  const fine = [];
  let total = 0;
  let last = point(0);
  const steps = SAMPLES * 4;
  for (let i = 0; i <= steps; i += 1) {
    const next = point((i / steps) * Math.PI * 2);
    total += Math.hypot(next[0] - last[0], next[1] - last[1], next[2] - last[2]);
    fine.push([total, next]);
    last = next;
  }
  const track = [];
  let cursor = 0;
  for (let i = 0; i < SAMPLES; i += 1) {
    const wanted = (i / SAMPLES) * total;
    while (fine[cursor][0] < wanted) cursor += 1;
    track.push(fine[cursor][1]);
  }
  return track.map((position, i) => {
    const next = track[(i + 1) % SAMPLES];
    const before = track[(i + SAMPLES - 1) % SAMPLES];
    return { position, along: normalize([next[0] - before[0], next[1] - before[1], next[2] - before[2]]) };
  });
}

function loop(plugins, aspect) {
  const lanes = clamp(Math.round(Math.sqrt(plugins.length) / 4), 1, 6);
  const columns = Math.max(14, Math.ceil(plugins.length / lanes));
  const size = (columns * SLAB_WIDTH * 1.07) / LEMNISCATE_LENGTH;
  const portrait = aspect < 0.85;
  const tilt = portrait ? Math.PI / 2 - 0.16 : -0.24;
  const track = buildTrack(size, tilt, size * 0.17);
  const shingle = 0.5;
  const long = size * 2 + lanes * 1.4;
  const short = size * 0.78 + lanes * 1.4;

  return {
    place(k, time) {
      const lane = k % lanes;
      const progress = (((Math.floor(k / lanes) / columns + time * 0.0032) % 1) + 1) % 1;
      const { position, along } = track[Math.floor(progress * SAMPLES) % SAMPLES];
      const next = track[(Math.floor(progress * SAMPLES) + 1) % SAMPLES];
      const part = (progress * SAMPLES) % 1;
      const facing = [0, 0, 1];
      const lean = dot(facing, along);
      let out = normalize([-along[0] * lean, -along[1] * lean, 1 - along[2] * lean]);
      let across = cross(out, along);
      // The band rolls gently as it goes round, so its edge catches the light.
      const roll = 0.42 * Math.sin(progress * Math.PI * 4);
      const c = Math.cos(roll);
      const s = Math.sin(roll);
      [out, across] = [
        out.map((value, i) => value * c - across[i] * s),
        across.map((value, i) => value * c + out[i] * s),
      ];
      const offset = (lane - (lanes - 1) / 2) * SLAB_HEIGHT * 1.09;
      const cs = Math.cos(shingle);
      const sn = Math.sin(shingle);
      // Half the track runs right to left. Those slabs turn over so their names stay upright.
      const upright = along[0] + along[1] * 0.02 < 0 ? -1 : 1;
      return {
        position: position.map((value, i) => value + (next.position[i] - value) * part + across[i] * offset),
        rotation: fromAxes(
          along.map((value, i) => (value * cs + out[i] * sn) * upright),
          across.map(value => value * upright),
          out.map((value, i) => value * cs - along[i] * sn),
        ),
      };
    },
    view: {
      target: [0, 0, 0],
      yaw: portrait ? 0.12 : -0.42,
      pitch: portrait ? 0.12 : 0.17,
      distance: portrait ? fit(short * 1.08, long * 1.34, aspect) : fit(long * 1.02, short * 1.5, aspect),
      pitchRange: [-0.05, 1.2],
    },
    floor: -(portrait ? long : short) / 2 - size * 0.13,
    radius: size * 1.25,
    idle: 'sway',
    labels: [],
  };
}

/* ---- Timeline --------------------------------------------------------------------------- */

function timeline(plugins, aspect) {
  const monthOf = plugin => plugin.time.getUTCFullYear() * 12 + plugin.time.getUTCMonth();
  const months = plugins.map(monthOf);
  const first = Math.min(...months);
  const last = Math.max(...months);
  const step = SLAB_WIDTH * 1.12;
  const column = month => (month - first) * step + (Math.floor(month / 12) - Math.floor(first / 12)) * 0.9;
  const width = column(last);
  const filled = new Map();
  const spots = [];
  // Oldest at the bottom of each stack, so the newest plugin of a month sits on top.
  plugins.map((plugin, index) => index)
    .sort((a, b) => plugins[a].time - plugins[b].time)
    .forEach(index => {
      const height = filled.get(months[index]) || 0;
      filled.set(months[index], height + 1);
      spots[index] = [column(months[index]) - width / 2, height * SLAB_HEIGHT * 1.08 + SLAB_HEIGHT / 2, 0];
    });
  const tallest = Math.max(...filled.values()) * SLAB_HEIGHT * 1.08;

  const labels = [];
  for (let year = Math.floor(first / 12); year <= Math.floor(last / 12); year += 1) {
    const start = Math.max(first, year * 12);
    const count = months.filter(month => Math.floor(month / 12) === year).length;
    if (count) labels.push({ text: String(year), note: `${count}`, position: [column(start) - width / 2, -0.35, 1.6] });
  }

  const reach = Math.min(width, 46);
  const height = Math.min(tallest, 20);
  return {
    place: k => ({ position: spots[k], rotation: UPRIGHT }),
    view: {
      target: [width / 2 - reach * 0.4, height * 0.4, 0],
      yaw: 0.36,
      pitch: 0.12,
      distance: clamp(fit(reach * 0.88, height * 1.4, aspect), 14, 56),
      pitchRange: [0.02, 0.9],
      yawRange: [-0.9, 0.9],
    },
    pan: [-width / 2, width / 2],
    floor: 0,
    radius: 34,
    labels,
  };
}

/* ---- Authors ---------------------------------------------------------------------------- */

function authors(plugins, aspect) {
  const byAuthor = new Map();
  plugins.forEach((plugin, index) => {
    if (!byAuthor.has(plugin.authorKey)) byAuthor.set(plugin.authorKey, []);
    byAuthor.get(plugin.authorKey).push(index);
  });
  const ranked = [...byAuthor.values()].sort((a, b) => b.length - a.length);
  const limit = 24;
  const rise = 0.34;
  const spots = [];
  const labels = [];
  let tower = 0;
  ranked.forEach((own, rank) => {
    const start = tower;
    for (let from = 0; from < own.length; from += limit) {
      const angle = tower * 2.399963;
      const radius = 1.42 * Math.sqrt(tower + 0.35);
      const x = Math.cos(angle) * radius * 1.12;
      const z = Math.sin(angle) * radius;
      own.slice(from, from + limit).forEach((index, level) => {
        spots[index] = [x, 0.2 + level * rise, z];
      });
      tower += 1;
    }
    if (rank < 9 && own.length > 1) {
      const anchor = spots[own[0]];
      const height = Math.min(own.length, limit) * rise + 0.9;
      labels.push({
        text: plugins[own[0]].authorName,
        note: `${own.length}`,
        position: tower - start > 1 ? [0, height, 0] : [anchor[0], height, anchor[2]],
      });
    }
  });
  const spread = 1.42 * Math.sqrt(tower) * 2 + 3;
  return {
    place: k => ({ position: spots[k], rotation: FACE_UP }),
    view: {
      target: [0, 2, 0],
      yaw: 0.5,
      pitch: 0.5,
      distance: fit(spread * 0.92, spread * 0.6, aspect),
      pitchRange: [0.12, 1.35],
    },
    floor: 0,
    radius: spread * 0.8,
    idle: 'spin',
    labels,
  };
}

/* ---- Wall ------------------------------------------------------------------------------- */

function wall(plugins, aspect) {
  const rows = clamp(Math.round(Math.sqrt(plugins.length) / 3), 2, 8);
  const columns = Math.max(16, Math.ceil(plugins.length / rows));
  const radius = (columns * SLAB_WIDTH * 1.09) / (Math.PI * 2);
  const rank = [];
  plugins.map((plugin, index) => index)
    .sort((a, b) => plugins[a].name.localeCompare(plugins[b].name))
    .forEach((index, order) => { rank[index] = order; });
  const tall = rows * SLAB_HEIGHT * 1.12;
  const letters = new Set();
  const labels = [];
  const angleOf = order => (Math.floor(order / rows) / columns) * Math.PI * 2;
  [...rank.keys()].sort((a, b) => rank[a] - rank[b]).forEach(index => {
    const letter = plugins[index].name.trim()[0]?.toUpperCase();
    if (!letter || !/[A-Z]/.test(letter) || letters.has(letter)) return;
    letters.add(letter);
    const angle = angleOf(rank[index]);
    labels.push({ text: letter, position: [Math.sin(angle) * radius, tall + 0.6, -Math.cos(angle) * radius] });
  });
  // Stand on the near side of the middle and look across at the far side.
  const back = clamp(fit(1, tall * 1.45, aspect) - radius, -radius * 0.6, radius * 0.72);
  return {
    place(k) {
      const angle = angleOf(rank[k]);
      const y = tall - ((rank[k] % rows) + 0.5) * SLAB_HEIGHT * 1.12 + 0.3;
      return { position: [Math.sin(angle) * radius, y, -Math.cos(angle) * radius], rotation: aboutY(-angle) };
    },
    view: {
      target: [0, tall / 2 + 0.3, 0],
      yaw: 0,
      pitch: 0.03,
      distance: Math.max(1, back),
      distanceRange: [0.5, radius * 0.82],
      pitchRange: [-0.12, 0.35],
      inside: true,
    },
    floor: 0,
    radius: radius * 1.6,
    idle: 'spin',
    labels,
  };
}

/* ---- Galaxy ----------------------------------------------------------------------------- */

/** Push crowded slabs apart until each has room to be read. */
function spreadOut(spots, room) {
  for (let pass = 0; pass < 24; pass += 1) {
    let moved = false;
    for (let a = 0; a < spots.length; a += 1) {
      for (let b = a + 1; b < spots.length; b += 1) {
        const p = spots[a];
        const q = spots[b];
        const x = q[0] - p[0];
        const z = q[2] - p[2];
        if (x > room || x < -room || z > room || z < -room) continue;
        const y = q[1] - p[1];
        const apart = Math.hypot(x, y, z) || 0.01;
        if (apart >= room) continue;
        const push = ((room - apart) / apart) * 0.5;
        p[0] -= x * push; p[1] -= y * push; p[2] -= z * push;
        q[0] += x * push; q[1] += y * push; q[2] += z * push;
        moved = true;
      }
    }
    if (!moved) return;
  }
}

function galaxy(plugins, aspect) {
  const roll = dice(608);
  const byAge = plugins.map((plugin, index) => index).sort((a, b) => plugins[b].time - plugins[a].time);
  const inCore = Math.round(plugins.length * 0.14);
  const spots = [];
  const years = new Map();
  byAge.forEach((index, order) => {
    let r;
    let angle;
    let y;
    if (order < inCore) {
      r = (CORE_RADIUS - 1.5) * Math.sqrt((order + 0.5) / inCore);
      angle = order * 2.399963;
      y = bell(roll) * 3.2 * (1 - r / CORE_RADIUS);
    } else {
      r = CORE_RADIUS + (GALAXY_RADIUS - CORE_RADIUS) * ((order - inCore) / (plugins.length - inCore)) ** 0.8;
      angle = armAngle(order % ARMS, r) + (bell(roll) * 3.4) / r;
      y = bell(roll) * 1.7;
    }
    spots[index] = [Math.cos(angle) * r, y, Math.sin(angle) * r];
    const year = plugins[index].time.getUTCFullYear();
    if (!years.has(year)) years.set(year, []);
    years.get(year).push(r);
  });
  spreadOut(spots, 2.05);
  const tilts = plugins.map(() => [roll() * Math.PI * 2, 0.18 + roll() * 0.22]);
  const labels = [...years].map(([year, reach]) => {
    const r = reach[Math.floor(reach.length / 2)];
    const angle = armAngle(0, r);
    return {
      text: String(year),
      note: `${reach.length}`,
      position: r < CORE_RADIUS ? [0, 6, 0] : [Math.cos(angle) * r, 3.6, Math.sin(angle) * r],
    };
  });
  return {
    // Every slab keeps facing the viewer, give or take a slow drift, so names read from any side.
    place(k, time, axes) {
      const [phase, amount] = tilts[k];
      const [x, y, z] = spots[k];
      const nod = Math.cos(time * 0.31 + phase) * amount * 0.35;
      return {
        position: [x, y + Math.sin(time * 0.4 + phase) * 0.18, z],
        rotation: quatMultiply(
          quatMultiply(fromAxes(axes.right, axes.up, axes.back), aboutY(Math.sin(time * 0.37 + phase) * amount)),
          [Math.sin(nod), 0, 0, Math.cos(nod)],
        ),
      };
    },
    view: {
      target: [0, 0, 0],
      yaw: 0.7,
      pitch: 0.52,
      distance: fit(GALAXY_RADIUS * 1.75, GALAXY_RADIUS * 1.05, aspect),
      distanceRange: [7, fit(GALAXY_RADIUS * 1.75, GALAXY_RADIUS * 1.05, aspect) * 1.4],
      pitchRange: [-1.3, 1.3],
      roam: GALAXY_RADIUS,
    },
    space: true,
    floor: -160,
    radius: GALAXY_RADIUS * 1.1,
    idle: 'spin',
    labels,
  };
}

/* ---- Grid ------------------------------------------------------------------------------- */

function grid(plugins, aspect) {
  const count = Math.max(1, plugins.length);
  const stepX = SLAB_WIDTH * 1.12;
  const stepY = SLAB_HEIGHT * 1.16;
  const columns = clamp(Math.round(Math.sqrt((count * aspect * stepY) / stepX)), 1, count);
  const rows = Math.ceil(count / columns);
  const bend = 14;
  return {
    place(k) {
      const row = Math.floor(k / columns);
      const inRow = row === rows - 1 ? count - row * columns : columns;
      const x = ((k % columns) - (inRow - 1) / 2) * stepX;
      return { position: [x, (rows - row - 0.5) * stepY, (x * x) / (bend * 2)], rotation: aboutY(-x / bend) };
    },
    view: {
      target: [0, (rows * stepY) / 2, 0],
      yaw: 0,
      pitch: 0.06,
      distance: Math.max(6, fit(columns * stepX * 1.12, rows * stepY * 1.5, aspect)),
      pitchRange: [-0.02, 0.9],
      yawRange: [-1, 1],
    },
    floor: -0.35,
    radius: 14,
    labels: [],
  };
}

export const LAYOUTS = { loop, timeline, authors, wall, galaxy, grid };
