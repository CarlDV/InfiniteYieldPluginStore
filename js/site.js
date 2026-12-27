/** What every page shares: the theme switch, copy buttons, and coloured code in static pages. */
import { copy } from './core/dom.js';
import { highlight } from './core/lua.js';

const root = document.documentElement;

function label() {
  const next = root.dataset.theme === 'light' ? 'dark' : 'light';
  document.querySelectorAll('.theme-switch').forEach(button => button.setAttribute('aria-label', `Use the ${next} theme`));
}
function setTheme(theme) {
  root.dataset.theme = theme;
  label();
}
label();

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.matches('.theme-switch')) {
    const next = root.dataset.theme === 'light' ? 'dark' : 'light';
    try { localStorage.setItem('iy-theme', next); } catch { /* Private windows still switch for this visit. */ }
    setTheme(next);
  } else if (button.dataset.copy === 'code') {
    copy(button.closest('.code').querySelector('code').textContent, button);
  } else if (button.dataset.copy === 'link') {
    copy(`${location.origin}${location.pathname}#${button.dataset.target}`, button);
  }
});

window.addEventListener('storage', event => {
  if (event.key === 'iy-theme') setTheme(event.newValue === 'light' ? 'light' : 'dark');
});

document.querySelectorAll('code[data-lua]').forEach(node => node.replaceChildren(...highlight(node.textContent)));
