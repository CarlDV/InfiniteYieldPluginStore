/** Loads the catalogue and works out everything the pages need to know about each plugin. */

export const SITE = 'https://iyplugins.pages.dev';
const VIDEO = /\.(mp4|webm|mov|avi|mkv)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const SCRIPT = /\.(iy|lua)$/i;

export const kindOf = filename =>
  (VIDEO.test(filename) ? 'video' : IMAGE.test(filename) ? 'image' : SCRIPT.test(filename) || /\.txt$/i.test(filename) ? 'script' : 'file');

/* Age is colour everywhere on the site: slate for the first year, red for the current one. */
const RAMP = ['#8a94ad', '#86a5c9', '#7fbcc4', '#94cba0', '#d9d27a', '#f2b75c', '#f58f58', '#f0605a'];
export function yearColor(year, first, last) {
  const at = last === first ? RAMP.length - 1 : ((year - first) / (last - first)) * (RAMP.length - 1);
  const low = Math.floor(at);
  const high = Math.min(RAMP.length - 1, low + 1);
  const channel = i => {
    const [a, b] = [RAMP[low], RAMP[high]].map(hex => parseInt(hex.slice(i, i + 2), 16));
    return Math.round(a + (b - a) * (at - low)).toString(16).padStart(2, '0');
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

/** First readable line of a Discord post, without its markup, commands or title. */
function summarize(text, name) {
  const lines = text
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .replace(/<a?:\w+:\d+>|<[@#][!&]?\d+>/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .split('\n')
    .map(line => line.replace(/^\s*(-#|#{1,3}|>+|[-*])\s+/, '').replace(/[*_~`|]/g, '').trim())
    .filter(line => /[a-z0-9]{2}/i.test(line));
  if (lines.length > 1 && lines[0].toLowerCase().replace(/\W|plugin/g, '') === name.toLowerCase().replace(/\W|plugin/g, '')) lines.shift();
  return lines.slice(0, 3).join(' ');
}

function prepare(raw) {
  const time = new Date(raw.date);
  const files = (raw.files || []).map(file => ({ ...file, kind: kindOf(file.filename) }));
  const scripts = files.filter(file => SCRIPT.test(file.filename));
  const has = new Set();
  if (files.some(file => file.kind === 'image')) has.add('image');
  if (files.some(file => file.kind === 'video')) has.add('video');
  if (raw.code_blocks?.length) has.add('code');
  if (raw.links?.length) has.add('link');
  if (raw.loadstring_urls?.length) has.add('loadstring');
  const name = (raw.name || '').trim() || 'Untitled';
  const authorName = raw.author?.name || 'Unknown';
  return {
    ...raw,
    name,
    time,
    files,
    scripts,
    has,
    description: raw.description || '',
    links: raw.links || [],
    embeds: raw.embeds || [],
    loadstrings: raw.loadstring_urls || [],
    year: time.getUTCFullYear(),
    monthLabel: time.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
    bytes: scripts.reduce((sum, file) => sum + (file.size || 0), 0),
    authorName,
    authorKey: raw.author?.username || authorName,
    avatar: raw.author?.avatar || null,
    summary: summarize(raw.description || '', name),
  };
}

export async function loadCatalogue() {
  // Revalidates against the CDN, so a fresh sync shows up without downloading an unchanged file again.
  const response = await fetch('data/plugins.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error(`The catalogue answered with ${response.status}.`);
  const data = await response.json();
  const plugins = (data.plugins || []).map(prepare).sort((a, b) => b.time - a.time);
  const years = plugins.map(plugin => plugin.year);
  const first = Math.min(...years);
  const last = Math.max(...years);
  plugins.forEach(plugin => { plugin.color = yearColor(plugin.year, first, last); });
  return { plugins, first, last, updated: data.scraped_at ? new Date(data.scraped_at) : null };
}

/** Everyone who has posted, with their newest name and picture. */
export function groupAuthors(plugins) {
  const authors = new Map();
  for (const plugin of plugins) {
    let author = authors.get(plugin.authorKey);
    if (!author) {
      author = { key: plugin.authorKey, name: plugin.authorName, avatar: plugin.avatar, plugins: [] };
      authors.set(plugin.authorKey, author);
    }
    if (plugin.avatar && (!author.avatar || author.avatar.includes('embed/avatars'))) author.avatar = plugin.avatar;
    author.plugins.push(plugin);
  }
  return [...authors.values()];
}

/** Discord serves any power of two; asking for 1024 px to fill a 32 px circle is waste. */
export function avatarUrl(url, size = 64) {
  if (!url || !/^https:\/\/cdn\.discordapp\.com\//.test(url)) return url;
  return url.includes('/embed/') ? url : `${url.split('?')[0]}?size=${size}`;
}

/** `author:name` narrows to one person; every other word has to appear somewhere. */
export function search(plugins, query, type = 'all') {
  let rest = query.trim().toLowerCase();
  let author = null;
  const match = rest.match(/^author:\s*(.+)$/);
  if (match) { author = match[1].trim(); rest = ''; }
  const words = rest.split(/\s+/).filter(Boolean);
  const scored = [];
  plugins.forEach((plugin, index) => {
    if (type !== 'all' && !plugin.has.has(type)) return;
    const name = plugin.name.toLowerCase();
    const person = plugin.authorName.toLowerCase();
    const key = plugin.authorKey.toLowerCase();
    if (author && person !== author && key !== author) return;
    let score = 0;
    for (const word of words) {
      if (name.startsWith(word)) score += 4;
      else if (name.includes(word)) score += 3;
      else if (person.includes(word) || key.includes(word)) score += 2;
      else if (plugin.description.toLowerCase().includes(word)) score += 1;
      else return;
    }
    scored.push([score, index]);
  });
  return scored.sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, index]) => index);
}

/** Infinite Yield only opens names that end in a lower case ".iy". */
export const pluginFileName = filename => `${filename.replace(/\.(iy|lua)$/i, '')}.iy`;

/**
 * The script a player pastes into an executor. It works whether or not Infinite Yield is running.
 *
 * Some executors give every script its own globals, so `addPlugin` can be out of reach. For a fresh
 * start the plugin is therefore listed in IY_FE.iy, the save Infinite Yield reads on launch. A save
 * that exists but cannot be read is left alone.
 */
export function installScript(plugin) {
  const quote = text => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const files = plugin.scripts.map(file => ({
    name: quote(pluginFileName(file.filename)),
    url: quote(/^https?:/.test(file.url) ? file.url : `${SITE}/plugins/${plugin.id}/${encodeURIComponent(file.filename)}`),
  }));
  return `local plugins = {
${files.map(file => `    [${file.name}] = ${file.url},`).join('\n')}
}
for name, url in pairs(plugins) do
    local code = game:HttpGet(url)
    assert(not code:find("^%s*<"), name .. " could not be downloaded")
    writefile(name, code)
end

local env = getgenv and getgenv() or _G
local function findAdd()
    return addPlugin or env.addPlugin or (shared and shared.addPlugin)
end
local function addAll()
    local add = findAdd()
    local drop = deletePlugin or env.deletePlugin or (shared and shared.deletePlugin)
    for name in pairs(plugins) do
        if add and drop then pcall(drop, name) end
        if add then add(name) else warn("Saved. In Infinite Yield, run: addplugin " .. name) end
    end
end

if findAdd() or IY_LOADED or env.IY_LOADED then
    addAll()
else
    local http = game:GetService("HttpService")
    local listed = pcall(function()
        local save = isfile("IY_FE.iy") and http:JSONDecode(readfile("IY_FE.iy")) or {}
        save.PluginsTable = save.PluginsTable or {}
        for name in pairs(plugins) do
            if not table.find(save.PluginsTable, name) then table.insert(save.PluginsTable, name) end
        end
        writefile("IY_FE.iy", http:JSONEncode(save))
    end)
    loadstring(game:HttpGet("https://raw.githubusercontent.com/EdgeIY/infiniteyield/master/source"))()
    if not listed then addAll() end
end`;
}
