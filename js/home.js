/** The store: one search drives both the 3D scene and the catalogue under it. */
import { addressHash, ago, debounce, h, plural, save, tell } from './core/dom.js';
import { groupAuthors, loadCatalogue, search } from './core/data.js';
import { createPluginDialog } from './plugin-dialog.js';
import { createStage } from './stage/stage.js';
import { card } from './cards.js';

const PAGE = 48;
/** Few enough results to lay out flat and read. */
const SPREAD = 40;
const JSZIP = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';

const $ = id => document.getElementById(id);
const root = $('stage');
const tip = $('tip');
const field = $('search');
const cards = $('cards');
const nothing = $('nothing');

let plugins = [];
let results = [];
let printed = 0;
let shape = 'loop';
let stage = null;

const linkTo = plugin => `${location.origin}${location.pathname}#${plugin.id}`;
const cleanAddress = () => `${location.pathname}${field.value.trim() ? `?q=${encodeURIComponent(field.value.trim())}` : ''}`;

const viewer = createPluginDialog({
  linkTo,
  onAuthor: plugin => {
    field.value = `author:${plugin.authorKey}`;
    viewer.close();
    apply(true);
  },
  onClose: () => history.replaceState(history.state, '', cleanAddress()),
});
const inOrder = () => results.map(index => plugins[index]);
const openCard = plugin => viewer.show(plugin, inOrder());

/* ---- Catalogue -------------------------------------------------------------------------- */

function printMore() {
  const next = results.slice(printed, printed + PAGE);
  if (!next.length) return;
  cards.append(...next.map(index => card(plugins[index], `#${plugins[index].id}`, openCard)));
  printed += next.length;
}

function apply(reshape) {
  const query = field.value.trim();
  const type = $('type').value;
  const sort = $('sort').value;
  results = search(plugins, query, type);
  const by = {
    oldest: (a, b) => plugins[a].time - plugins[b].time,
    name: (a, b) => plugins[a].name.localeCompare(plugins[b].name),
    size: (a, b) => plugins[b].bytes - plugins[a].bytes,
  }[sort];
  if (by) results.sort(by);

  const narrowed = Boolean(query) || type !== 'all';
  $('count').textContent = narrowed
    ? `${results.length.toLocaleString('en-US')} of ${plural(plugins.length, 'plugin')}`
    : plural(plugins.length, 'plugin');
  cards.replaceChildren();
  printed = 0;
  printMore();
  nothing.hidden = results.length > 0;
  $('nothing-text').textContent = query ? `No plugin matches “${query}”.` : 'No plugin has that kind of content.';

  if (reshape && stage) {
    if (narrowed && results.length <= SPREAD) {
      document.querySelectorAll('[name="shape"]').forEach(input => { input.checked = false; });
      stage.arrange('grid', results);
    } else {
      document.querySelector(`[name="shape"][value="${shape}"]`).checked = true;
      stage.arrange(shape, results);
    }
  }
  if (!viewer.open) history.replaceState(history.state, '', cleanAddress() + (location.hash.length > 1 && !reshape ? location.hash : ''));
}

/* ---- Scene ------------------------------------------------------------------------------ */

function showTip(plugin, x, y) {
  tip.hidden = !plugin;
  if (!plugin) return;
  if (tip.dataset.id !== plugin.id) {
    tip.dataset.id = plugin.id;
    tip.replaceChildren(h('strong', plugin.name), `${plugin.authorName}, ${plugin.monthLabel}`);
  }
  const flip = x > root.clientWidth - 300;
  const left = flip ? x - tip.offsetWidth - 16 : x + 18;
  const top = Math.min(root.clientHeight - tip.offsetHeight - 8, y + 18);
  tip.style.transform = `translate(${Math.max(8, left)}px, ${top}px)`;
}

const goFlat = () => {
  stage = null;
  viewer.useStage(null);
  tip.hidden = true;
  root.classList.remove('is-live');
  root.classList.add('is-flat');
};

async function startStage() {
  const made = createStage({
    root,
    canvas: $('scene'),
    labelLayer: $('labels'),
    onHover: showTip,
    onPick: plugin => viewer.show(plugin, inOrder(), true),
    onLost: goFlat,
  });
  if (!made) { goFlat(); return; }
  try {
    await made.load(plugins);
  } catch (error) {
    console.error('The 3D view could not load:', error);
    goFlat();
    return;
  }
  if (root.classList.contains('is-flat')) return;
  stage = made;
  viewer.useStage(stage);
  root.classList.add('is-live');
  const narrowed = results.length < plugins.length;
  stage.arrange(narrowed && results.length <= SPREAD ? 'grid' : shape, results);
}

$('shapes').addEventListener('change', event => {
  shape = event.target.value;
  $('hint').textContent = shape === 'galaxy'
    ? 'Newest at the core, oldest at the rim. Select empty space to fly there.'
    : 'Drag to look around. Select a slab to open it.';
  stage?.arrange(shape, results);
});
$('zoom-in').addEventListener('click', () => stage?.zoom(0.72));
$('zoom-out').addEventListener('click', () => stage?.zoom(1.38));
$('zoom-reset').addEventListener('click', () => stage?.reset());

/* ---- Finder ----------------------------------------------------------------------------- */

const typed = debounce(() => apply(true), 220);
field.addEventListener('input', typed);
$('type').addEventListener('change', () => apply(true));
$('sort').addEventListener('change', () => apply(true));
$('clear').addEventListener('click', () => {
  field.value = '';
  $('type').value = 'all';
  apply(true);
  field.focus({ preventScroll: true });
});
document.addEventListener('keydown', event => {
  const typing = event.target.closest?.('input, textarea, select, [contenteditable]');
  const shortcut = (event.key === '/' && !typing) || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k');
  if (!shortcut || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  field.focus({ preventScroll: true });
  field.select();
});

/* ---- Download everything ---------------------------------------------------------------- */

function loadZip() {
  if (window.JSZip) return Promise.resolve();
  return new Promise((resolve, reject) => {
    document.head.append(h('script', { src: JSZIP, onload: resolve, onerror: () => reject(new Error('The zip library did not load. Check your connection and try again.')) }));
  });
}

$('download-all').addEventListener('click', async event => {
  const button = event.currentTarget;
  const label = button.querySelector('[data-label]');
  const before = label.textContent;
  button.disabled = true;
  label.textContent = 'Starting…';
  try {
    await loadZip();
    const zip = new window.JSZip();
    const names = new Set();
    const files = plugins.flatMap(plugin => plugin.scripts);
    const queue = files.slice();
    let done = 0;
    let missed = 0;
    const worker = async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        try {
          const response = await fetch(file.url);
          if (!response.ok) throw new Error(String(response.status));
          const code = await response.text();
          const [, base, end] = file.filename.match(/^(.*?)(\.[^.]*)?$/);
          let name = file.filename;
          for (let copyNumber = 1; names.has(name.toLowerCase()); copyNumber += 1) name = `${base}_${copyNumber}${end || ''}`;
          names.add(name.toLowerCase());
          zip.file(name, code);
        } catch { missed += 1; }
        done += 1;
        label.textContent = `Fetching ${done} of ${files.length}`;
      }
    };
    await Promise.all(Array.from({ length: 16 }, worker));
    if (missed === files.length) throw new Error('None of the plugin files could be fetched. Check your connection and try again.');
    label.textContent = 'Packing…';
    save(await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }), 'iy-plugins-all.zip');
    if (missed) await tell(`${plural(missed, 'file')} could not be fetched, so the zip has the other ${files.length - missed}.`, 'The zip is missing some files');
  } catch (error) {
    await tell(error.message, 'The zip could not be made');
  } finally {
    label.textContent = before;
    button.disabled = false;
  }
});

/* ---- Start ------------------------------------------------------------------------------ */

function openFromAddress() {
  const id = addressHash();
  const plugin = id && plugins.find(entry => entry.id === id);
  if (plugin) viewer.show(plugin, results.includes(plugins.indexOf(plugin)) ? inOrder() : [plugin]);
}

try {
  const catalogue = await loadCatalogue();
  plugins = catalogue.plugins;
  const people = groupAuthors(plugins).length;
  $('about').textContent = `${plural(plugins.length, 'plugin')} by ${plural(people, 'author')}, collected from the Infinite Yield Discord since ${catalogue.first}.${catalogue.updated ? ` Updated ${ago(catalogue.updated)}.` : ''}`;
  field.value = new URLSearchParams(location.search).get('q') || '';
  apply(false);
  new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) printMore(); }, { rootMargin: '900px' }).observe($('more'));
  window.addEventListener('hashchange', openFromAddress);
  openFromAddress();
  startStage();
} catch (error) {
  console.error(error);
  goFlat();
  $('about').textContent = 'The catalogue could not be loaded.';
  $('count').textContent = '';
  nothing.hidden = false;
  $('nothing-text').textContent = 'The catalogue could not be loaded. Check your connection.';
  $('clear').replaceWith(h('button.btn', { type: 'button', onclick: () => location.reload() }, 'Try again'));
}
