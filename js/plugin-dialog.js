/**
 * The window a plugin opens in, used by the store and the authors page.
 *
 * Its label is the same object as the slab in the scene: same proportions, same colour, same
 * lettering. That is what lets a slab fly to it and hand over without a visible cut.
 */
import { closeDialog, copy, formatBytes, formatDate, h, icon, link, plural, webUrl, wireDialog } from './core/dom.js';
import { avatarUrl, installScript, pluginFileName } from './core/data.js';
import { codeBlock } from './core/code.js';
import { findCommands } from './core/lua.js';
import { markdown } from './core/markdown.js';

const LARGEST_PREVIEW = 400 * 1024;
const sources = new Map();

/** A plugin's code, fetched once and shared by the command list and the previews. */
function source(file) {
  if (!sources.has(file.url)) {
    const request = fetch(file.url).then(response => {
      if (!response.ok) throw new Error(String(response.status));
      return response.text();
    });
    request.catch(() => sources.delete(file.url));
    sources.set(file.url, request);
  }
  return sources.get(file.url);
}

export function avatar(plugin, size) {
  const letter = h('span.avatar', { 'aria-hidden': 'true', style: { '--size': `${size}px` } }, (plugin.authorName || plugin.name)[0].toUpperCase());
  const url = webUrl(avatarUrl(plugin.avatar, size > 40 ? 128 : 64));
  if (!url) return letter;
  const image = h('img', { src: url, alt: '', loading: 'lazy', width: size, height: size });
  image.addEventListener('error', () => image.remove());
  letter.append(image);
  return letter;
}

/** The printed face shared by the dialog and the catalogue cards. */
export function plate(plugin, tag = 'h3', id) {
  const longest = Math.max(...plugin.name.split(/[\s_\-,.]|(?<=[a-z])(?=[A-Z])/).map(word => word.length));
  const size = Math.min(23, 125 / Math.max(longest, plugin.name.length * 0.52));
  return h('div.plate', { style: { '--plate': plugin.color, '--name': size.toFixed(1) } },
    h(`${tag}.plate__name`, { id }, plugin.name.split(/(?<=[_\-,.])|(?<=[a-z])(?=[A-Z])/).flatMap((part, i) => (i ? [h('wbr'), part] : [part]))),
    h('div.plate__foot', h('span', plugin.authorName), h('span', plugin.monthLabel)));
}

function embed(data) {
  const video = data.video?.url || '';
  const tube = video.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=))([\w-]{6,})/)?.[1];
  const picture = webUrl(data.image?.url || data.thumbnail?.url);
  let media = null;
  if (tube) {
    media = h('iframe', { src: `https://www.youtube-nocookie.com/embed/${tube}`, title: data.title || 'Video', loading: 'lazy', allowfullscreen: true });
  } else if (/\.(mp4|webm)(\?|$)/i.test(video) && webUrl(video)) {
    media = h('video', { src: webUrl(video), controls: true, preload: 'metadata' });
  } else if (picture) {
    media = h('img', { src: picture, alt: '', loading: 'lazy' });
    media.addEventListener('error', () => media.remove());
  }
  return h('div.embed',
    data.provider?.name && h('small', data.provider.name),
    data.title && (data.url ? link(data.url, data.title, '.embed__title') : h('strong', data.title)),
    data.description && h('p', data.description.length > 260 ? `${data.description.slice(0, 260)}…` : data.description),
    media);
}

function fileRow(file) {
  const readable = file.kind === 'script';
  const name = file.filename.replace(/\.lua$/i, '.iy');
  const row = h('li.file',
    h('div.file__line',
      h('span.file__name', file.filename),
      h('span.file__size', formatBytes(file.size)),
      readable && file.size <= LARGEST_PREVIEW && h('button.btn.btn--small', {
        type: 'button',
        'aria-expanded': 'false',
        onclick: async event => {
          const button = event.currentTarget;
          const open = row.querySelector('.file__code');
          if (open) { open.remove(); button.textContent = 'View code'; button.setAttribute('aria-expanded', 'false'); return; }
          const box = h('div.file__code', h('p.fine', 'Loading…'));
          row.append(box);
          button.textContent = 'Hide code';
          button.setAttribute('aria-expanded', 'true');
          try { box.replaceChildren(codeBlock(await source(file), { title: file.filename })); }
          catch { box.replaceChildren(h('p.fine', 'This file could not be loaded. Download it instead.')); }
        },
      }, 'View code'),
      h('a.btn.btn--small', { href: file.url, download: name }, 'Download')));
  if (file.kind === 'image') row.append(h('a.file__media', { href: file.url, target: '_blank', rel: 'noopener' }, h('img', { src: file.url, alt: `Screenshot posted with the plugin: ${file.filename}`, loading: 'lazy' })));
  if (file.kind === 'video') row.append(h('video.file__media', { src: file.url, controls: true, preload: 'metadata' }));
  return row;
}

const section = (title, ...content) => h('section.sheet__part', h('h3', title), ...content);

/**
 * @param {object} options
 * @param {(plugin: object) => void} options.onAuthor  what choosing the author does
 * @param {(plugin: object) => string} options.linkTo  the address that opens this plugin
 * @param {object} [options.stage]  the 3D scene, where the page has one
 * @param {boolean} [options.track]  put the open plugin in the address bar
 */
export function createPluginDialog({ onAuthor, linkTo, stage = null, track = true, onClose = () => {} }) {
  const dialog = h('dialog.sheet', { 'aria-labelledby': 'sheet-name' });
  wireDialog(dialog);
  document.body.append(dialog);
  let list = [];
  let at = 0;
  let turn = 0;
  let scene = stage;

  function step(by) {
    if (list.length < 2) return;
    at = (at + by + list.length) % list.length;
    scene?.hold(list[at]);
    render(list[at]);
    dialog.querySelector(by > 0 ? '[data-next]' : '[data-previous]')?.focus();
  }

  function render(plugin) {
    turn += 1;
    const mine = turn;
    const script = plugin.scripts.length ? installScript(plugin) : null;
    const commands = h('div');
    const first = plugin.scripts[0];

    if (first && first.size <= LARGEST_PREVIEW) {
      source(first).then(code => {
        const found = findCommands(code);
        if (mine !== turn || !found.length) return;
        commands.replaceWith(section(plural(found.length, 'command'),
          h('dl.commands', found.map(({ usage, about }) => h('div', h('dt', usage), about && h('dd', about))))));
      }).catch(() => { /* The download button still works, and the file row explains a failure. */ });
    }

    const media = plugin.files.filter(file => file.kind === 'image' || file.kind === 'video');
    const extra = plugin.links.filter(url => !plugin.embeds.some(data => data.url === url));
    const facts = [
      ['Posted', formatDate(plugin.time)],
      ['Size', formatBytes(plugin.bytes)],
      ['Loads remote code', plugin.loadstrings.length ? 'Yes' : 'No'],
    ];

    dialog.replaceChildren(h('div.sheet__frame',
      h('div.sheet__side',
        plate(plugin, 'h2', 'sheet-name'),
        h('button.sheet__author', { type: 'button', onclick: () => onAuthor(plugin) },
          avatar(plugin, 40), h('span', h('strong', plugin.authorName), h('small', 'See all their plugins'))),
        script && h('button.btn.btn--primary.btn--wide', { type: 'button', onclick: event => copy(script, event.currentTarget) },
          icon('copy'), h('span', { 'data-label': '' }, 'Copy install script')),
        first && h('a.btn.btn--wide', { href: first.url, download: pluginFileName(first.filename) }, icon('download'), `Download ${first.filename.length > 20 ? 'file' : first.filename}`),
        h('dl.facts', facts.map(([name, value]) => h('div', h('dt', name), h('dd', value)))),
        h('div.sheet__links',
          webUrl(plugin.message_url) && h('a', { href: webUrl(plugin.message_url), target: '_blank', rel: 'noopener' }, 'Open the Discord post'),
          h('button.text-button', { type: 'button', onclick: event => copy(linkTo(plugin), event.currentTarget) }, 'Copy link'))),
      h('div.sheet__main', { tabindex: '-1' },
        plugin.description.trim()
          ? h('div.prose', markdown(plugin.description.trim()))
          : h('p.fine', 'The author posted this without a description.'),
        media.length > 0 && section('Preview', h('ul.files', media.map(fileRow))),
        commands,
        script && section('Install',
          h('p', 'Paste this into your executor. It starts Infinite Yield if it is not running yet.'),
          codeBlock(script, { title: 'Install script' })),
        plugin.loadstrings.length > 0 && section('Remote code',
          h('p', 'This plugin downloads and runs code from these addresses, which can change after it was posted.'),
          h('ul.links', plugin.loadstrings.map(url => h('li', link(url, url))))),
        section('Files', h('ul.files', plugin.files.filter(file => !media.includes(file)).map(fileRow))),
        (plugin.embeds.length > 0 || extra.length > 0) && section('Links',
          plugin.embeds.map(embed),
          extra.length > 0 && h('ul.links', [...new Set(extra)].map(url => h('li', link(url, url)))))),
      h('div.sheet__bar',
        list.length > 1 && h('button.icon-button', { type: 'button', 'data-previous': '', 'aria-label': 'Previous plugin', onclick: () => step(-1) }, icon('left')),
        list.length > 1 && h('span.sheet__count', `${at + 1} of ${list.length}`),
        list.length > 1 && h('button.icon-button', { type: 'button', 'data-next': '', 'aria-label': 'Next plugin', onclick: () => step(1) }, icon('right')),
        h('button.icon-button', { type: 'button', 'aria-label': 'Close', onclick: () => closeDialog(dialog) }, icon('close')))));
    dialog.querySelector('.sheet__main').scrollTop = 0;
    dialog.scrollTop = 0;
    if (track) history.replaceState(history.state, '', linkTo(plugin));
  }

  dialog.addEventListener('keydown', event => {
    if (event.target.closest('pre, video, input') || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowLeft') step(-1);
    else if (event.key === 'ArrowRight') step(1);
    else return;
    event.preventDefault();
  });
  // Leaving starts as the fade starts, so the slab is already on its way back.
  new MutationObserver(() => { if (dialog.classList.contains('is-leaving')) scene?.land(); })
    .observe(dialog, { attributes: true, attributeFilter: ['class'] });
  dialog.addEventListener('close', () => { turn += 1; scene?.land(); dialog.replaceChildren(); onClose(); });

  return {
    get open() { return dialog.open; },
    close: () => closeDialog(dialog),
    useStage(next) { scene = next; },
    /** `from3d` sends the slab over first and shows the window as it lands. */
    async show(plugin, within = [plugin], from3d = false) {
      list = within;
      at = Math.max(0, list.indexOf(plugin));
      if (dialog.open) { render(plugin); return; }
      const flies = from3d && scene?.visible;
      if (flies) dialog.classList.add('is-arriving');
      render(plugin);
      dialog.showModal();
      if (flies) {
        await scene.fly(plugin, dialog.querySelector('.plate').getBoundingClientRect());
        dialog.classList.remove('is-arriving');
      }
      if (dialog.open && !dialog.classList.contains('is-leaving')) scene?.cover();
    },
  };
}
