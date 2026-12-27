/** A plugin in the catalogue: the slab's face, then what it does. */
import { h } from './core/dom.js';
import { plate } from './plugin-dialog.js';

const HAS = { video: 'Video', image: 'Screenshot', loadstring: 'Loads remote code' };

export function card(plugin, href, open) {
  const has = Object.keys(HAS).filter(key => plugin.has.has(key)).map(key => HAS[key]);
  return h('li', h('a.card', {
    href,
    onclick: event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.button) return;
      event.preventDefault();
      open(plugin);
    },
  },
  plate(plugin),
  h('div',
    h('p.card__about', plugin.summary || 'No description.'),
    has.length > 0 && h('p.card__has', has.join(', ')))));
}
