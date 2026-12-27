/** A titled block of code with a copy button. */
import { copy, h } from './dom.js';
import { highlight } from './lua.js';

export function codeBlock(code, { title = 'Luau', plain = false } = {}) {
  return h('figure.code',
    h('figcaption', h('span', title), h('button.code__copy', { type: 'button', onclick: event => copy(code, event.currentTarget) }, 'Copy')),
    h('pre', { tabindex: '0' }, h('code', plain ? code : highlight(code))));
}
