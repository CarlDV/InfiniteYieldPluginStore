/** Reading Luau: colouring it, and finding the commands a plugin adds. */
import { h } from './dom.js';

const TOKENS = /(--\[(=*)\[[\s\S]*?\]\2\]|--[^\n]*)|(\[(=*)\[[\s\S]*?\]\4\]|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`)|\b(and|break|continue|do|else|elseif|end|false|for|function|if|in|local|nil|not|or|repeat|return|then|true|until|while)\b|\b(0x[\da-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b|([A-Za-z_]\w*)(?=\s*[({"'])/gi;
const TOO_LONG = 60000;

/** Coloured nodes for a script. Very long files stay plain, because thousands of spans are slow. */
export function highlight(code) {
  if (code.length > TOO_LONG) return [code];
  const nodes = [];
  let last = 0;
  for (const match of code.matchAll(TOKENS)) {
    const kind = match[1] ? 'comment' : match[3] ? 'string' : match[5] ? 'keyword' : match[6] ? 'number' : 'call';
    // The pattern ignores case for hex and exponents, but Lua's keywords are lower case only.
    if (kind === 'keyword' && match[0] !== match[0].toLowerCase()) continue;
    if (match.index > last) nodes.push(code.slice(last, match.index));
    nodes.push(h(`span.lua-${kind}`, match[0]));
    last = match.index + match[0].length;
  }
  nodes.push(code.slice(last));
  return nodes;
}

const unescape = text => text.replace(/\\(["'\\])/g, '$1').replace(/\\n/g, ' ');

/** The commands in a plugin's table, as Infinite Yield would list them. */
export function findCommands(code) {
  const field = name => new RegExp(`\\[?\\s*["']?${name}["']?\\s*\\]?\\s*=\\s*(["'])((?:\\\\.|(?!\\1)[^\\\\\\n])*)\\1`);
  const list = new RegExp(field('ListName').source, 'g');
  const starts = [...code.matchAll(list)];
  return starts.map((match, i) => {
    const block = code.slice(match.index, starts[i + 1]?.index ?? match.index + 1200);
    const about = block.match(field('Description'));
    return { usage: unescape(match[2]).trim(), about: about ? unescape(about[2]).trim() : '' };
  }).filter(command => command.usage);
}
