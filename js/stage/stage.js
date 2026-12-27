/**
 * The interactive scene: camera, pointer, and the motion between layouts.
 *
 * The page's own scrolling is never taken over. A drag turns the scene, a plain wheel scrolls the
 * page, and only a pinch (or ctrl + wheel, which is how browsers report one) zooms. Rendering stops
 * while the stage is off screen, the tab is hidden, or a dialog covers it.
 */
import {
  aboutY, blend, clamp, easeInOut, easeOut, fromAxes, look, mix, multiply, normalize, orthographic,
  perspective, quatMultiply, rotate,
} from './math.js';
import { createRenderer, SLAB_HEIGHT, SLAB_WIDTH, STRIDE } from './renderer.js';
import { FOV, LAYOUTS } from './layouts.js';

const SUN = normalize([-0.45, 0.85, 0.62]);
const INK_FONT = '"Archivo", "Arial Narrow", system-ui, sans-serif';

const rgb = value => {
  const parts = value.match(/[\d.]+/g)?.map(Number) || [36, 36, 37];
  return parts.slice(0, 3).map(part => part / 255);
};
const hexToRgb = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255);

/** Break a name into at most two lines and find the largest size that fits. */
function setName(context, name, width, height) {
  const words = name.split(/(?<=[\s_\-,.])|(?<=[a-z])(?=[A-Z])/);
  const options = [[name]];
  for (let i = 1; i < words.length; i += 1) options.push([words.slice(0, i).join('').trim(), words.slice(i).join('').trim()]);
  let best = { size: 0, lines: [name] };
  for (const lines of options) {
    context.font = `800 100px ${INK_FONT}`;
    const widest = Math.max(...lines.map(line => context.measureText(line).width));
    const size = Math.min((width / widest) * 100, height / (lines.length * 0.98), height * 0.62);
    if (size > best.size) best = { size, lines };
  }
  return best;
}

function printLabel(context, plugin, width, height) {
  const pad = width * 0.07;
  context.textBaseline = 'alphabetic';
  context.textAlign = 'left';
  context.fillStyle = '#fff';
  const { size, lines } = setName(context, plugin.name, width - pad * 2, height * 0.56);
  context.font = `800 ${size}px ${INK_FONT}`;
  lines.forEach((line, i) => context.fillText(line, pad, pad + size * (0.78 + i * 0.95)));
  const small = height * 0.105;
  context.fillStyle = '#c4c4c4';
  context.font = `600 ${small}px ${INK_FONT}`;
  let author = plugin.authorName;
  while (author.length > 3 && context.measureText(author).width > width * 0.58) author = `${author.slice(0, -2).trim()}…`;
  context.fillText(author, pad, height - pad);
  context.textAlign = 'right';
  context.fillText(plugin.monthLabel, width - pad, height - pad);
}

export function createStage({ root, canvas, labelLayer, onHover, onPick, onLost }) {
  const renderer = createRenderer(canvas);
  if (!renderer) return null;

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let plugins = [];
  let slabs = [];
  let data = new Float32Array(0);
  let layout = null;
  let layoutName = 'loop';
  let shown = [];
  let labels = [];
  let flight = null;

  const camera = { yaw: 0, pitch: 0.2, distance: 60, target: [0, 0, 0] };
  const goal = { yaw: 0, pitch: 0.2, distance: 60, target: [0, 0, 0] };
  const spin = { yaw: 0, pan: 0 };
  let floor = -10;
  let radius = 40;
  /** 0 in the room, 1 in outer space, and in between on the way. */
  let space = 0;
  /** The picture moves away from the title, which is at the bottom, or at the top on a small screen. */
  let shift = 0.14;
  let width = 1;
  let height = 1;
  let ratio = Math.min(devicePixelRatio || 1, 2);
  let colors = { ground: [0.14, 0.14, 0.145], pool: [0.2, 0.2, 0.21], dark: true };

  const pointer = { x: 0, y: 0, inside: false, type: 'mouse' };
  let hovered = -1;
  let drag = null;
  const touches = new Map();

  let visible = true;
  let covered = false;
  let running = false;
  let lastFrame = 0;
  let clock = 0;
  let slow = 0;
  let awakeUntil = 0;
  let eye = [0, 0, 60];
  let axes = look(eye, [0, 0, 0]);
  let viewProjection = new Float32Array(16);

  /* ---- Theme and size ---------------------------------------------------------------- */

  function readColors() {
    const probe = document.createElement('i');
    root.append(probe);
    const read = name => { probe.style.color = `var(${name})`; return rgb(getComputedStyle(probe).color); };
    colors = {
      ground: read('--stage'),
      pool: read('--stage-pool'),
      dark: root.classList.contains('is-space') || document.documentElement.dataset.theme !== 'light',
    };
    probe.remove();
    wake();
  }

  function measure() {
    width = Math.max(1, root.clientWidth);
    height = Math.max(1, root.clientHeight);
    shift = matchMedia('(max-width: 900px)').matches ? -0.14 : 0.14;
    renderer.resize(Math.round(width * ratio), Math.round(height * ratio));
  }

  /* ---- Layouts ----------------------------------------------------------------------- */

  function writeLabels() {
    labelLayer.replaceChildren();
    labels = layout.labels.map(label => {
      const node = document.createElement('span');
      node.className = 'stage-label';
      node.textContent = label.text;
      if (label.note) {
        const note = document.createElement('small');
        note.textContent = label.note;
        node.append(note);
      }
      labelLayer.append(node);
      return { node, position: label.position };
    });
    for (const label of labels) label.half = [label.node.offsetWidth / 2 + 6, label.node.offsetHeight / 2];
  }

  function aim(instant) {
    const { view } = layout;
    goal.yaw = view.yaw;
    // Turn the short way when the scene has been spun round several times.
    camera.yaw = goal.yaw + Math.atan2(Math.sin(camera.yaw - goal.yaw), Math.cos(camera.yaw - goal.yaw));
    goal.pitch = view.pitch;
    goal.distance = view.distance;
    goal.target = view.target.slice();
    spin.yaw = 0;
    spin.pan = 0;
    if (instant) Object.assign(camera, { yaw: goal.yaw, pitch: goal.pitch, distance: goal.distance, target: goal.target.slice() });
  }

  /** Move every slab to a layout. `ids` is the ordered list of plugins that stay in view. */
  function arrange(name, ids = shown, { instant = false, keepCamera = false } = {}) {
    layoutName = name;
    shown = ids;
    const list = ids.map(index => plugins[index]);
    layout = list.length ? LAYOUTS[name](list, width / height) : LAYOUTS.grid([], width / height);
    root.classList.toggle('is-space', Boolean(layout.space));
    readColors();
    const now = clock;
    const place = new Map(ids.map((index, order) => [index, order]));
    slabs.forEach((slab, index) => {
      const order = place.has(index) ? place.get(index) : -1;
      slab.order = order;
      slab.from = { position: slab.position.slice(), rotation: slab.rotation.slice(), scale: slab.scale };
      slab.start = now + (instant || calm.matches ? 0 : (order < 0 ? 0 : (order / ids.length) * 0.55) + slab.seed * 0.12);
      slab.duration = instant || calm.matches ? 0 : order < 0 ? 0.45 : 1.15;
      slab.arc = slab.duration && order >= 0 ? 2 + slab.seed * 5 : 0;
    });
    writeLabels();
    if (!keepCamera) aim(instant || calm.matches);
    wake();
  }

  /* ---- Pointer ----------------------------------------------------------------------- */

  function rayAt(x, y) {
    const half = Math.tan(FOV / 2);
    const nx = ((x / width) * 2 - 1) * half * (width / height);
    const ny = (1 - (y / height) * 2 - shift) * half;
    return normalize([0, 1, 2].map(i => axes.right[i] * nx + axes.up[i] * ny - axes.back[i]));
  }

  /** The nearest slab under a point, by testing the ray against each box. */
  function slabAt(x, y) {
    const ray = rayAt(x, y);
    let nearest = Infinity;
    let found = -1;
    slabs.forEach((slab, index) => {
      if (slab.scale < 0.5) return;
      const toSlab = [eye[0] - slab.position[0], eye[1] - slab.position[1], eye[2] - slab.position[2]];
      const along = -(toSlab[0] * ray[0] + toSlab[1] * ray[1] + toSlab[2] * ray[2]);
      if (along < 0 || along - 1 > nearest) return;
      const missed = toSlab[0] ** 2 + toSlab[1] ** 2 + toSlab[2] ** 2 - along * along;
      if (missed > 1.1) return;
      const inverse = [-slab.rotation[0], -slab.rotation[1], -slab.rotation[2], slab.rotation[3]];
      const o = rotate(inverse, toSlab);
      const d = rotate(inverse, ray);
      const size = [SLAB_WIDTH / 2, SLAB_HEIGHT / 2, slab.thickness / 2];
      let near = 0;
      let far = Infinity;
      for (let i = 0; i < 3; i += 1) {
        const a = (-size[i] - o[i]) / d[i];
        const b = (size[i] - o[i]) / d[i];
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
      }
      if (near <= far && near < nearest) { nearest = near; found = index; }
    });
    return found;
  }

  function setHover(index) {
    if (index === hovered) {
      if (index >= 0) onHover(plugins[index], pointer.x, pointer.y);
      return;
    }
    hovered = index;
    canvas.style.cursor = index >= 0 ? 'pointer' : '';
    onHover(index >= 0 ? plugins[index] : null, pointer.x, pointer.y);
  }

  const here = event => {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };

  function turn(dx, dy) {
    const { view, pan } = layout;
    if (pan) {
      const perPixel = (2 * Math.tan(FOV / 2) * camera.distance) / height;
      goal.target[0] = clamp(goal.target[0] - dx * perPixel, pan[0], pan[1]);
      spin.pan = -dx * perPixel;
    } else {
      const speed = view.inside ? 0.0022 : 0.005;
      const way = view.inside ? 1 : -1;
      goal.yaw += dx * speed * way;
      spin.yaw = dx * speed * way;
    }
    goal.pitch += dy * 0.004;
    settleGoal();
  }

  /** Where a point on the screen meets the plane of the galaxy, kept inside its rim. */
  function roamTo(x, y) {
    const ray = rayAt(x, y);
    const down = -eye[1] / ray[1];
    const far = down > 0 && down < camera.distance * 3 ? down : camera.distance;
    const spot = [eye[0] + ray[0] * far, 0, eye[2] + ray[2] * far];
    const over = Math.hypot(spot[0], spot[2]) / layout.view.roam;
    return over > 1 ? [spot[0] / over, 0, spot[2] / over] : spot;
  }

  function settleGoal() {
    const { view, pan } = layout;
    goal.pitch = clamp(goal.pitch, ...view.pitchRange);
    if (view.yawRange) goal.yaw = clamp(goal.yaw, ...view.yawRange);
    const range = view.distanceRange || [Math.min(view.distance, 7), view.distance * 1.5];
    goal.distance = clamp(goal.distance, ...range);
    if (pan) goal.target[0] = clamp(goal.target[0], ...pan);
  }

  /** `at` is the point on the screen to zoom towards, where the layout lets you roam. */
  function zoom(factor, at) {
    if (!layout) return;
    if (layout.view.roam) {
      const toward = factor > 1 ? layout.view.target : at && roamTo(...at);
      const share = factor > 1 ? 1 - 1 / factor : 1 - factor;
      if (toward) goal.target = goal.target.map((value, i) => mix(value, toward[i], share));
    }
    // From inside the wall, backing away from the far side is what makes it smaller.
    if (layout.view.inside) goal.distance += Math.log(factor) * 14;
    else goal.distance *= factor;
    settleGoal();
    wake();
  }

  const listeners = new AbortController();
  const on = (target, type, handler, options = {}) =>
    target.addEventListener(type, handler, { signal: listeners.signal, ...options });

  on(canvas, 'pointerdown', event => {
    if (event.button || !layout) return;
    [pointer.x, pointer.y] = here(event);
    pointer.type = event.pointerType;
    touches.set(event.pointerId, [event.clientX, event.clientY]);
    if (touches.size === 1) drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: 0 };
    canvas.setPointerCapture(event.pointerId);
    wake();
  });
  on(canvas, 'pointermove', event => {
    [pointer.x, pointer.y] = here(event);
    pointer.inside = true;
    pointer.type = event.pointerType;
    if (touches.has(event.pointerId) && touches.size === 2) {
      const spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
      const before = spread();
      touches.set(event.pointerId, [event.clientX, event.clientY]);
      zoom(before / Math.max(1, spread()), [pointer.x, pointer.y]);
      if (drag) drag.moved = 99;
    } else if (drag && drag.id === event.pointerId) {
      touches.set(event.pointerId, [event.clientX, event.clientY]);
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      drag.x = event.clientX;
      drag.y = event.clientY;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.moved > 5) {
        setHover(-1);
        canvas.classList.add('is-dragging');
        turn(dx, pointer.type === 'touch' ? 0 : dy);
      }
    }
    wake();
  });
  const release = event => {
    touches.delete(event.pointerId);
    if (!drag || drag.id !== event.pointerId) return;
    const click = event.type === 'pointerup' && drag.moved <= 5;
    drag = null;
    canvas.classList.remove('is-dragging');
    if (!click) return;
    spin.yaw = 0;
    spin.pan = 0;
    const index = slabAt(...here(event));
    if (index >= 0) onPick(plugins[index]);
    else if (layout.view.roam) {
      goal.target = roamTo(...here(event));
      goal.distance = Math.min(goal.distance, Math.max(14, goal.distance * 0.4));
      wake();
    }
  };
  on(canvas, 'pointerup', release);
  on(canvas, 'pointercancel', release);
  on(canvas, 'pointerleave', () => { pointer.inside = false; setHover(-1); });
  on(canvas, 'wheel', event => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    zoom(Math.exp(clamp(event.deltaY, -60, 60) * 0.006), here(event));
  }, { passive: false });
  on(canvas, 'keydown', event => {
    if (!layout || event.altKey || event.ctrlKey || event.metaKey) return;
    const moves = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 30], ArrowDown: [0, -30] };
    if (moves[event.key]) turn(...moves[event.key]);
    else if (event.key === '+' || event.key === '=') zoom(0.8);
    else if (event.key === '-') zoom(1.25);
    else return;
    spin.yaw = 0;
    spin.pan = 0;
    event.preventDefault();
    wake();
  });
  on(canvas, 'webglcontextlost', event => {
    event.preventDefault();
    destroy();
    onLost();
  });

  /* ---- Frames ------------------------------------------------------------------------ */

  function moveCamera(dt) {
    const { view } = layout;
    if (!drag && !calm.matches) {
      spin.yaw *= Math.exp(-dt * 4);
      spin.pan *= Math.exp(-dt * 4);
      goal.yaw += spin.yaw;
      if (layout.pan) goal.target[0] += spin.pan;
      if (layout.idle === 'spin' && hovered < 0 && !flight) goal.yaw += dt * (view.inside ? 0.018 : 0.05);
      settleGoal();
    }
    const ease = calm.matches ? 1 : 1 - Math.exp(-dt * (drag ? 14 : 3.6));
    for (const key of ['yaw', 'pitch', 'distance']) camera[key] = mix(camera[key], goal[key], ease);
    camera.target = camera.target.map((value, i) => mix(value, goal.target[i], ease));
    floor = mix(floor, layout.floor, calm.matches ? 1 : 1 - Math.exp(-dt * 3));
    radius = mix(radius, layout.radius, calm.matches ? 1 : 1 - Math.exp(-dt * 3));
    const wantedSpace = layout.space ? 1 : 0;
    space = mix(space, wantedSpace, calm.matches ? 1 : 1 - Math.exp(-dt * 2.6));
    if (Math.abs(space - wantedSpace) < 0.004) space = wantedSpace;

    const sway = layout.idle === 'sway' && !calm.matches ? Math.sin(clock * 0.22) * 0.13 : 0;
    const yaw = camera.yaw + sway;
    const flat = Math.cos(camera.pitch) * camera.distance;
    eye = [
      camera.target[0] + Math.sin(yaw) * flat,
      Math.max(floor + 0.6, camera.target[1] + Math.sin(camera.pitch) * camera.distance),
      camera.target[2] + Math.cos(yaw) * flat,
    ];
    axes = look(eye, camera.target);
    viewProjection = multiply(perspective(FOV, width / height, 0.5, 700, shift), axes.matrix);
  }

  /** The pose that lines a slab up with a box on the page. */
  function poseAt(box, thickness) {
    const frame = canvas.getBoundingClientRect();
    const half = Math.tan(FOV / 2);
    const depth = (SLAB_WIDTH * height) / (2 * half * Math.max(40, box.width));
    const x = (((box.left + box.width / 2 - frame.left) / width) * 2 - 1) * half * (width / height) * depth;
    const y = (1 - ((box.top + box.height / 2 - frame.top) / height) * 2 - shift) * half * depth;
    return {
      position: [0, 1, 2].map(i => eye[i] + axes.right[i] * x + axes.up[i] * y - axes.back[i] * (depth + thickness / 2)),
      rotation: fromAxes(axes.right, axes.up, axes.back),
    };
  }

  function moveSlabs(dt) {
    let busy = false;
    slabs.forEach((slab, index) => {
      const t = slab.duration ? clamp((clock - slab.start) / slab.duration) : 1;
      if (t < 1) busy = true;
      if (slab.order >= 0) {
        const goalPose = layout.place(slab.order, calm.matches ? 0 : clock, axes);
        const e = easeInOut(t);
        const lift = Math.sin(t * Math.PI) * slab.arc;
        slab.position = goalPose.position.map((value, i) => mix(slab.from.position[i], value, e) + axes.back[i] * lift);
        if (t < 1) slab.rotation = blend(slab.from.rotation, goalPose.rotation, e);
        else slab.rotation = calm.matches ? goalPose.rotation : blend(slab.rotation, goalPose.rotation, 1 - Math.exp(-dt * 9));
        slab.scale = mix(slab.from.scale, 1, clamp(e * 1.6));
      } else {
        slab.scale = mix(slab.from.scale, 0, easeOut(t));
      }

      const wanted = index === hovered && !flight ? 1 : 0;
      slab.hover = calm.matches ? wanted : mix(slab.hover, wanted, 1 - Math.exp(-dt * 14));
      if (slab.hover > 0.002) {
        const toward = normalize([eye[0] - slab.position[0], eye[1] - slab.position[1], eye[2] - slab.position[2]]);
        slab.shown = slab.position.map((value, i) => value + toward[i] * slab.hover * 1.1);
      } else {
        slab.shown = slab.position;
      }
    });
    return busy;
  }

  function moveFlight() {
    if (!flight) return null;
    const { slab } = flight;
    const t = calm.matches ? 1 : clamp((clock - flight.start) / flight.duration);
    const e = flight.returning ? 1 - easeInOut(t) : easeInOut(t);
    const pose = poseAt(flight.box, slab.thickness);
    const spun = quatMultiply(pose.rotation, aboutY((1 - e) * Math.PI * 2));
    const result = {
      position: slab.position.map((value, i) => mix(value, pose.position[i], e)),
      rotation: blend(slab.rotation, spun, clamp(e * 1.8)),
      glow: clamp((e - 0.55) / 0.45),
    };
    if (t >= 1 && flight.done) { const { done } = flight; flight.done = null; done(); }
    if (t >= 1 && flight.returning) flight = null;
    return result;
  }

  function fill() {
    const flown = moveFlight();
    const flying = flight?.index ?? -1;
    slabs.forEach((slab, index) => {
      const at = index * STRIDE;
      const own = index === flying && flown;
      data.set(own ? flown.position : slab.shown, at);
      data[at + 3] = slab.scale;
      data.set(own ? flown.rotation : slab.rotation, at + 4);
      data[at + 15] = own ? flown.glow : slab.hover * 0.35;
    });
  }

  /** Labels come in order of importance; one that would land on an earlier one stays hidden. */
  function moveLabels() {
    const m = viewProjection;
    const taken = [];
    for (const { node, half, position: [x, y, z] } of labels) {
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      const px = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * width;
      const py = (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5) * height;
      const seen = w > 1 && px > -80 && px < width + 80 && py > 0 && py < height
        && !taken.some(([ox, oy, other]) => Math.abs(px - ox) < half[0] + other[0] && Math.abs(py - oy) < half[1] + other[1]);
      if (seen) taken.push([px, py, half]);
      node.style.visibility = seen ? 'visible' : 'hidden';
      if (seen) node.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }

  function draw() {
    const inside = Boolean(layout.view.inside);
    const reach = Math.max(radius, 12);
    const center = layout.pan ? [camera.target[0], 6, 0] : [camera.target[0], camera.target[1], camera.target[2]];
    // In space the light travels with the viewer, so no side of the galaxy is dark.
    const lamp = [0, 1, 2].map(i => axes.back[i] * 0.8 + axes.up[i] * 0.5 - axes.right[i] * 0.4);
    const sun = space ? normalize(SUN.map((value, i) => mix(value, lamp[i], space))) : SUN;
    const light = multiply(
      orthographic(layout.pan ? 40 : reach, 1, reach * 6 + 80),
      look(center.map((value, i) => value + sun[i] * (reach * 3 + 40)), center).matrix,
    );
    renderer.draw(data, slabs.length, {
      camera: viewProjection,
      light,
      eye,
      sun,
      space,
      time: clock,
      ratio,
      focal: 1 / (2 * Math.tan(FOV / 2)),
      center,
      level: floor,
      radius: reach,
      ground: colors.ground,
      pool: colors.pool,
      shadow: colors.dark ? 0.55 : 0.26,
      ambient: colors.dark ? 0.46 : 0.58,
      fog: layout.space ? [camera.distance + reach * 0.5, camera.distance + reach * 4]
        : inside ? [60, 260] : [camera.distance * 1.05 + reach * 0.1, camera.distance * 1.5 + reach * 2.2],
    });
  }

  /** Trade sharpness for speed when a device cannot keep up. */
  function watchSpeed(dt) {
    slow = dt > 0.03 ? slow + 1 : Math.max(0, slow - 0.5);
    if (slow > 40 && ratio > 1) {
      ratio = Math.max(1, ratio * 0.75);
      slow = 0;
      measure();
    }
  }

  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.25, (now - lastFrame) / 1000 || 0.016);
    if (now - lastFrame < 200) watchSpeed((now - lastFrame) / 1000);
    lastFrame = now;
    clock += dt;
    moveCamera(dt);
    const busy = moveSlabs(dt);
    if (pointer.inside && !drag && !flight && pointer.type !== 'touch') setHover(slabAt(pointer.x, pointer.y));
    fill();
    moveLabels();
    draw();
    const settled = calm.matches && !busy && now > awakeUntil;
    const waiting = covered && flight && !flight.returning && !flight.done && clock > flight.start + flight.duration;
    if (settled || waiting || (covered && !flight)) { running = false; return; }
    requestAnimationFrame(frame);
  }

  function wake() {
    awakeUntil = performance.now() + 300;
    if (running || !visible || document.hidden || !layout) return;
    running = true;
    lastFrame = performance.now();
    requestAnimationFrame(frame);
  }

  const watcher = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) wake(); else running = false;
  });
  watcher.observe(root);
  const sizer = new ResizeObserver(() => {
    const before = width / height;
    measure();
    if (layout && Math.abs(width / height - before) > 0.12) arrange(layoutName, shown, { instant: true });
    wake();
  });
  sizer.observe(root);
  const themes = new MutationObserver(readColors);
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  on(document, 'visibilitychange', () => { if (document.hidden) running = false; else wake(); });
  on(calm, 'change', () => arrange(layoutName, shown, { instant: true }));

  function destroy() {
    running = false;
    layout = null;
    listeners.abort();
    watcher.disconnect();
    sizer.disconnect();
    themes.disconnect();
  }

  measure();
  readColors();

  return {
    /** Print the labels and hand over the catalogue. Slabs start scattered so the first layout gathers them. */
    async load(list) {
      plugins = list;
      const sizes = list.map(plugin => Math.log10(Math.max(100, plugin.bytes)));
      slabs = list.map((plugin, index) => {
        const seed = (Math.sin(index * 127.1) * 43758.5453) % 1;
        const chance = Math.abs(seed);
        const angle = index * 2.399963;
        return {
          position: [Math.cos(angle) * 60, (chance - 0.5) * 50, Math.sin(angle) * 60 - 20],
          rotation: aboutY(angle),
          scale: 0,
          hover: 0,
          seed: chance,
          order: -1,
          // A bigger script makes a thicker slab: 100 bytes to 250 KB covers 0.09 to 0.3.
          thickness: mix(0.09, 0.3, clamp((sizes[index] - 2) / 3.2)),
        };
      });
      data = new Float32Array(slabs.length * STRIDE);
      slabs.forEach((slab, index) => {
        slab.shown = slab.position;
        const at = index * STRIDE;
        data.set(hexToRgb(list[index].color), at + 8);
        data[at + 11] = slab.thickness;
        data.set(renderer.cell(index), at + 12);
      });
      await Promise.race([
        Promise.all([document.fonts.load(`800 40px ${INK_FONT}`), document.fonts.load(`600 20px ${INK_FONT}`)]),
        new Promise(resolve => { setTimeout(resolve, 2500); }),
      ]).catch(() => {});
      await renderer.print(list.length, (context, index, w, h) => printLabel(context, list[index], w, h), width < 700 ? 1280 : 2048);
    },
    arrange,
    zoom,
    reset: () => { if (layout) { aim(false); wake(); } },
    get visible() { return visible; },

    /** Fly one slab to a box on the page. Resolves on arrival. */
    fly(plugin, box) {
      const index = plugins.indexOf(plugin);
      if (index < 0 || !layout || !visible) return Promise.resolve();
      setHover(-1);
      const slab = slabs[index];
      if (slab.order < 0) return Promise.resolve();
      return new Promise(resolve => {
        flight = { index, slab, box, start: clock, duration: calm.matches ? 0 : 0.72, returning: false, done: resolve };
        wake();
        // Never leave a dialog waiting on a frame that will not come.
        setTimeout(resolve, 1400);
      });
    },
    /** Swap which slab is out without animating it, for next and previous. */
    hold(plugin) {
      const index = plugins.indexOf(plugin);
      if (!flight || index < 0) return;
      flight = { ...flight, index, slab: slabs[index], done: null };
    },
    land() {
      covered = false;
      if (flight && !flight.returning) flight = { ...flight, start: clock, duration: calm.matches ? 0 : 0.7, returning: true, done: null };
      wake();
    },
    cover() { covered = true; },
  };
}
