/** Discord's flavour of Markdown, built as nodes so a post can never inject markup. */
import { h, link } from './dom.js';
import { codeBlock } from './code.js';

const INLINE = [
  [/`([^`\n]+)`/, match => h('code', match[1])],
  [/\[([^\]\n]+)\]\(<?(https?:\/\/[^\s)>]+)>?\)/, match => link(match[2], match[1])],
  [/<?(https?:\/\/[^\s<>"'`)\]|*]+)>?/, match => link(match[1], match[1])],
  [/<a?:(\w+):\d+>/, match => `:${match[1]}:`],
  [/<@[!&]?\d+>/, () => '@user'],
  [/<#\d+>/, () => '#channel'],
  [/\|\|([\s\S]+?)\|\|/, match => {
    const cover = h('button.spoiler', { type: 'button', 'aria-label': 'Hidden text. Select to reveal.' }, inline(match[1]));
    cover.addEventListener('click', () => { cover.classList.add('is-open'); cover.removeAttribute('aria-label'); });
    return cover;
  }],
  [/\*\*([\s\S]+?)\*\*/, match => h('strong', inline(match[1]))],
  [/__([\s\S]+?)__/, match => h('u', inline(match[1]))],
  [/~~([\s\S]+?)~~/, match => h('s', inline(match[1]))],
  [/\*([^*\n]+)\*/, match => h('em', inline(match[1]))],
  [/(?<![A-Za-z0-9])_([^_\n]+)_(?![A-Za-z0-9])/, match => h('em', inline(match[1]))],
];

function inline(text) {
  let first = null;
  let make = null;
  for (const [pattern, build] of INLINE) {
    const match = text.match(pattern);
    if (match && (!first || match.index < first.index)) { first = match; make = build; }
  }
  if (!first) return text ? [text] : [];
  return [text.slice(0, first.index), make(first), ...inline(text.slice(first.index + first[0].length))].filter(part => part !== '');
}

function blocks(text) {
  const nodes = [];
  let paragraph = [];
  let list = null;
  const flush = () => {
    if (paragraph.length) nodes.push(h('p', paragraph.flatMap((line, i) => (i ? [h('br'), ...inline(line)] : inline(line)))));
    paragraph = [];
    list = null;
  };
  for (const line of text.split('\n')) {
    let match;
    if (!line.trim()) flush();
    else if ((match = line.match(/^\s*(#{1,3})\s+(.+)/))) { flush(); nodes.push(h('h4', inline(match[2]))); }
    else if ((match = line.match(/^\s*-#\s+(.+)/))) { flush(); nodes.push(h('p.fine', inline(match[1]))); }
    else if ((match = line.match(/^\s*>\s?(.*)/))) { flush(); nodes.push(h('blockquote', inline(match[1]))); }
    else if ((match = line.match(/^\s*(?:[-*]|\d+[.)])\s+(.+)/))) {
      if (!list) { flush(); list = h(/^\s*\d/.test(line) ? 'ol' : 'ul'); nodes.push(list); }
      list.append(h('li', inline(match[1])));
    } else {
      if (list) flush();
      paragraph.push(line);
    }
  }
  flush();
  return nodes;
}

export function markdown(text) {
  return text.split(/(```[\s\S]*?```)/g).flatMap(part => {
    const fence = part.match(/^```(?:([\w+-]+)\n)?([\s\S]*?)```$/);
    if (!fence) return blocks(part);
    const code = fence[2].replace(/^\n+|\s+$/g, '');
    return code ? [codeBlock(code, { title: fence[1] || 'Code', plain: !/^lua/i.test(fence[1] || '') })] : [];
  });
}
