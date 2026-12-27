/** Small DOM helpers. Text always goes in as text, so nothing from Discord is ever parsed as HTML. */

/**
 * h('a.link', { href }, 'text', child) builds an element.
 * Properties starting with "on" are listeners; false, null and undefined are skipped.
 */
export function h(selector, props, ...children) {
  const [tag, ...classes] = selector.split('.');
  const node = document.createElement(tag || 'div');
  if (classes.length) node.className = classes.join(' ');
  if (props && (props.nodeType || typeof props !== 'object' || Array.isArray(props))) {
    children.unshift(props);
    props = null;
  }
  for (const [key, value] of Object.entries(props || {})) {
    if (value === false || value === null || value === undefined) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'style') for (const [name, rule] of Object.entries(value)) node.style.setProperty(name, rule);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

export function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `assets/icons.svg#${name}`);
  svg.append(use);
  return svg;
}

/** Only web links may leave the page; anything else becomes null. */
export function webUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

export const link = (url, text, className = '') => {
  const href = webUrl(url);
  return href
    ? h(`a${className}`, { href, target: '_blank', rel: 'noopener noreferrer' }, text)
    : h(`span${className}`, text);
};

export const plural = (count, one, many = `${one}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;

export function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const step = Math.min(2, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** step;
  return `${step && value < 10 ? value.toFixed(1) : Math.round(value)} ${['B', 'KB', 'MB'][step]}`;
}

export const formatDate = date => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function ago(date) {
  const minutes = Math.round((Date.now() - date) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  if (minutes < 60 * 36) return `${plural(Math.round(minutes / 60), 'hour')} ago`;
  return `${plural(Math.round(minutes / 1440), 'day')} ago`;
}

export function debounce(action, wait) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => action(...args), wait); };
}

/** Copy text and say so on the button itself, then put its label back. */
export async function copy(text, button) {
  let worked = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const field = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    field.value = text;
    (button?.closest('dialog') || document.body).append(field);
    field.select();
    worked = document.execCommand('copy');
    field.remove();
  }
  if (!button || button.dataset.busy) return;
  button.dataset.busy = 'true';
  const label = button.querySelector('[data-label]') || button;
  const before = [...label.childNodes];
  label.replaceChildren(worked ? 'Copied' : 'Copy failed');
  setTimeout(() => { label.replaceChildren(...before); delete button.dataset.busy; }, 1600);
}

export function save(content, filename, type = 'text/plain') {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  const anchor = h('a', { href: url, download: filename });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Close a <dialog> with its leaving animation. */
export function closeDialog(dialog) {
  if (!dialog.open || dialog.classList.contains('is-leaving')) return;
  dialog.classList.add('is-leaving');
  const wait = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220;
  setTimeout(() => { dialog.classList.remove('is-leaving'); dialog.close(); }, wait);
}

/** Escape and a click on the backdrop both leave through the same door. */
export function wireDialog(dialog) {
  let pressedOutside = false;
  dialog.addEventListener('cancel', event => {
    if (event.target !== dialog) return;
    event.preventDefault();
    closeDialog(dialog);
  });
  dialog.addEventListener('pointerdown', event => { pressedOutside = event.target === dialog; });
  dialog.addEventListener('click', event => { if (event.target === dialog && pressedOutside) closeDialog(dialog); });
}

/** A question or a notice. Resolves true when the first button is chosen. */
export function ask(message, { title = 'Are you sure?', yes = 'Continue', no = 'Cancel' } = {}) {
  return new Promise(resolve => {
    let answer = false;
    const dialog = h('dialog.ask', { 'aria-labelledby': 'ask-title' },
      h('div.ask__body', h('h2', { id: 'ask-title' }, title), h('p', message)),
      h('div.ask__actions',
        no && h('button.btn', { type: 'button', onclick: () => closeDialog(dialog) }, no),
        h('button.btn.btn--primary', { type: 'button', autofocus: true, onclick: () => { answer = true; closeDialog(dialog); } }, yes)));
    wireDialog(dialog);
    dialog.addEventListener('close', () => { dialog.remove(); resolve(answer); });
    document.body.append(dialog);
    dialog.showModal();
  });
}
export const tell = (message, title = 'Something went wrong') => ask(message, { title, yes: 'OK', no: null });

/** The part of the address after #, or nothing when it is malformed. */
export function addressHash() {
  try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; }
}
