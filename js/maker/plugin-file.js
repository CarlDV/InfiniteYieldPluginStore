/** Turning a plugin into Luau and back. Pure text in, plain objects out; no DOM. */

const SIGNATURE = 'MADE WITH IY PLUGIN MAKER';
const RULE = '-'.repeat(80);
const BANNER = `${RULE}\n-- ${SIGNATURE} (https://iyplugins.pages.dev/maker)\n-- This plugin was generated automatically using IY Plugin Maker.\n${RULE}`;

const quote = text => `"${String(text || '')
  .replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '').replace(/\n/g, '\\n')}"`;
const unquote = text => text.replace(/\\(n|t|["'\\])/g, (_, mark) => ({ n: '\n', t: '\t' }[mark] || mark));

export const blankProject = () => ({
  name: 'ExamplePlugin',
  description: 'This is a helpful template created using IY Plugin Maker.',
  header: '',
  footer: 'return Plugin',
  commands: [{
    id: newId(),
    key: 'example',
    listName: 'example / ex',
    desc: 'Prints a message to the console',
    aliases: ['ex'],
    code: 'print("Hello from ExamplePlugin!")',
  }],
});

let counter = 0;
export function newId() {
  counter += 1;
  return `cmd_${Date.now().toString(36)}_${counter}`;
}

export function generate({ name, description, header, footer, commands }) {
  const body = commands.map(command => [
    `        [${quote(command.key)}] = {`,
    `            ["ListName"] = ${quote(command.listName)},`,
    `            ["Description"] = ${quote(command.desc)},`,
    `            ["Aliases"] = {${command.aliases.map(quote).join(', ')}},`,
    '            ["Function"] = function(args, speaker)',
    ...command.code.split('\n').map(line => (line.trim() ? `                ${line}` : '')),
    '            end',
    '        }',
  ].join('\n')).join(',\n');
  return `${header.trim() ? `${header.trim()}\n\n` : ''}local Plugin = {
    ["PluginName"] = ${quote(name)},
    ["PluginDescription"] = ${quote(description)},
    ["Commands"] = {
${body}
    }
}

${footer.trim() || 'return Plugin'}
`;
}

export const sign = code => (code.includes(SIGNATURE) ? code : `${BANNER}\n\n${code}`);

/* ---- Reading ---------------------------------------------------------------------------- */

const LITERALS = /--\[(=*)\[[\s\S]*?\]\1\]|--[^\n]*|\[(=*)\[[\s\S]*?\]\2\]|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/g;

/** The same text with strings and comments blanked out, so positions still line up. */
const mask = code => code.replace(LITERALS, text => text.replace(/[^\n]/g, ' '));

function closingBrace(masked, open) {
  let depth = 0;
  for (let i = open; i < masked.length; i += 1) {
    if (masked[i] === '{') depth += 1;
    else if (masked[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Where the `end` that closes a function starts. `from` is just after its parameter list. */
function closingEnd(masked, from) {
  const words = /\b(function|do|then|repeat|end|until|elseif)\b/g;
  words.lastIndex = from;
  let depth = 1;
  for (let match = words.exec(masked); match; match = words.exec(masked)) {
    // `elseif` gives back the level its own `then` is about to take again.
    if (['end', 'until', 'elseif'].includes(match[1])) depth -= 1;
    else depth += 1;
    if (depth === 0) return match.index;
  }
  return -1;
}

const keyed = name => `(?:\\[\\s*["']${name}["']\\s*\\]|\\b${name})\\s*=\\s*`;
function readString(text, name) {
  const match = text.match(new RegExp(`${keyed(name)}(["'])((?:\\\\[\\s\\S]|(?!\\1)[^\\\\])*)\\1`));
  return match ? unquote(match[2]) : null;
}

function dedent(code) {
  const lines = code.replace(/\t/g, '    ').split('\n').map(line => line.trimEnd());
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  const indent = Math.min(...lines.filter(Boolean).map(line => line.match(/^ */)[0].length));
  return lines.map(line => line.slice(Number.isFinite(indent) ? indent : 0)).join('\n');
}

/**
 * Read a plugin file. `commands` is null when the file has no command table, and `loader` is the
 * address when the file only downloads its real code from somewhere else.
 */
export function parse(source) {
  const text = source.replace(/\r\n?/g, '\n');
  const masked = mask(text);
  const project = {
    name: readString(text, 'PluginName') ?? 'ImportedPlugin',
    description: readString(text, 'PluginDescription') ?? '',
    header: '',
    footer: 'return Plugin',
    commands: null,
    loader: null,
  };

  const table = new RegExp(`${keyed('Commands')}\\{`).exec(text);
  if (!table) {
    project.loader = text.match(/loadstring\s*\(\s*game\s*:\s*HttpGet(?:Async)?\s*\(\s*\(?\s*(["'])(https?:\/\/.*?)\1/i)?.[2] || null;
    return project;
  }

  // The plugin table is the innermost `name = {` that wraps the commands.
  const owners = [...masked.slice(0, table.index).matchAll(/(?:\blocal\s+)?\b[A-Za-z_]\w*\s*=\s*\{/g)].reverse();
  for (const owner of owners) {
    const close = closingBrace(masked, owner.index + owner[0].length - 1);
    if (close > table.index) {
      project.header = text.slice(0, owner.index).replace(BANNER, '').trim();
      project.footer = text.slice(close + 1).trim() || 'return Plugin';
      break;
    }
  }

  const open = table.index + table[0].length - 1;
  const close = closingBrace(masked, open);
  const body = text.slice(open + 1, close < 0 ? undefined : close);
  const bodyMask = masked.slice(open + 1, close < 0 ? undefined : close);
  const fields = '(?:ListName|Description|Aliases|Function)';
  const entry = new RegExp(`(?:\\[\\s*(["'])((?:\\\\.|(?!\\1)[^\\\\\\n])+)\\1\\s*\\]|\\b([A-Za-z_]\\w*))\\s*=\\s*\\{(?=\\s*(?:--[^\\n]*\\n\\s*)*(?:\\[\\s*["']${fields}|${fields}\\b))`, 'g');

  project.commands = [...body.matchAll(entry)].map(match => {
    const start = match.index + match[0].length - 1;
    const end = closingBrace(bodyMask, start);
    const block = body.slice(start, end < 0 ? undefined : end);
    const blockMask = bodyMask.slice(start, end < 0 ? undefined : end);
    const run = new RegExp(`${keyed('Function')}function\\s*\\([^)]*\\)`).exec(block);
    let code = '-- code here';
    if (run) {
      const from = run.index + run[0].length;
      const stop = closingEnd(blockMask, from);
      code = dedent(block.slice(from, stop < 0 ? undefined : stop));
    }
    const aliases = new RegExp(`${keyed('Aliases')}\\{([^}]*)\\}`).exec(block);
    const key = unquote(match[2] || match[3]);
    return {
      id: newId(),
      key,
      listName: readString(block, 'ListName') ?? key,
      desc: readString(block, 'Description') ?? '',
      aliases: aliases ? [...aliases[1].matchAll(/(["'])(.*?)\1/g)].map(alias => unquote(alias[2]).trim()).filter(Boolean) : [],
      code,
    };
  });
  return project;
}

/* ---- Tidying ---------------------------------------------------------------------------- */

/** Re-indent a script by its blocks. Strings and comments are set aside first and come back untouched. */
export function format(code) {
  const kept = [];
  const skeleton = code.replace(LITERALS, text => `\u0001${kept.push(text) - 1}\u0002`);
  let depth = 0;
  const lines = skeleton.split('\n').map(raw => {
    const line = raw.trim();
    if (!line) return '';
    const back = /^(end|until|else|elseif)\b|^[})]/.test(line) ? 1 : 0;
    const indent = '    '.repeat(Math.max(0, depth - back));
    const opens = (line.match(/\b(then|do|function|repeat|else)\b|\{/g) || []).length;
    const closes = (line.match(/\b(end|until|else|elseif)\b|\}/g) || []).length;
    depth = Math.max(0, depth + opens - closes);
    return indent + line;
  });
  return lines.join('\n').replace(/\u0001(\d+)\u0002/g, (_, index) => kept[index]);
}
