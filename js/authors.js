/** Everyone who has posted a plugin, and what they posted. */
import { addressHash, closeDialog, copy, debounce, formatDate, h, icon, plural, wireDialog } from './core/dom.js';
import { groupAuthors, loadCatalogue } from './core/data.js';
import { avatar, createPluginDialog } from './plugin-dialog.js';
import { card } from './cards.js';

const $ = id => document.getElementById(id);
const field = $('search');
const people = $('people');
const nothing = $('nothing');
const profile = h('dialog.profile', { 'aria-labelledby': 'profile-name' });
wireDialog(profile);
document.body.append(profile);

let authors = [];

const storeLink = plugin => `${location.origin}/#${plugin.id}`;
const viewer = createPluginDialog({
  linkTo: storeLink,
  track: false,
  onAuthor: () => viewer.close(),
});

const face = author => ({ avatar: author.avatar, authorName: author.name, name: author.name });
const handle = author => (author.key !== author.name ? `@${author.key}` : '');

/** One mark per plugin, oldest first, coloured by year. */
function strip(author) {
  const marks = author.plugins.slice().reverse();
  return h(`span.strip${marks.length > 40 ? '.strip--dense' : ''}`, { 'aria-hidden': 'true' },
    marks.map(plugin => h('i', { style: { '--plate': plugin.color } })));
}

function openProfile(author) {
  const list = h('ul.cards');
  const none = h('p.fine', { hidden: true }, 'None of their plugins match.');
  const fill = query => {
    const found = author.plugins.filter(plugin => `${plugin.name} ${plugin.description}`.toLowerCase().includes(query));
    list.replaceChildren(...found.map(plugin => card(plugin, storeLink(plugin), chosen => viewer.show(chosen, found))));
    none.hidden = found.length > 0;
  };
  fill('');
  const newest = author.plugins[0].time;
  const oldest = author.plugins.at(-1).time;
  const span = author.plugins.length > 1 ? `, from ${formatDate(oldest)} to ${formatDate(newest)}` : `, posted ${formatDate(newest)}`;
  const address = `${location.origin}${location.pathname}#${encodeURIComponent(author.key)}`;
  profile.replaceChildren(h('div.profile__frame',
    h('div.profile__head',
      avatar(face(author), 64),
      h('div', h('h2', { id: 'profile-name' }, author.name), h('p', `${plural(author.plugins.length, 'plugin')}${span}`)),
      h('button.icon-button', { type: 'button', 'aria-label': 'Close', onclick: () => closeDialog(profile) }, icon('close')),
      author.key === 'Deleted User' && h('p.profile__tools', 'These plugins come from many different people whose Discord accounts no longer exist.'),
      h('div.profile__tools',
        author.plugins.length > 6 && h('div.search', icon('search'),
          h('input.input', { type: 'search', placeholder: 'Search their plugins', 'aria-label': 'Search their plugins', oninput: event => fill(event.target.value.trim().toLowerCase()) })),
        h('a.btn', { href: `/?q=${encodeURIComponent(`author:${author.key}`)}` }, 'See them in 3D'),
        h('button.btn', { type: 'button', onclick: event => copy(address, event.currentTarget) }, 'Copy link'))),
    h('div.profile__body', list, none)));
  if (!profile.open) profile.showModal();
  history.replaceState(history.state, '', address);
}
profile.addEventListener('close', () => history.replaceState(history.state, '', location.pathname));

function render() {
  const query = field.value.trim().toLowerCase();
  const found = authors.filter(author => `${author.name} ${author.key}`.toLowerCase().includes(query));
  found.sort({
    plugins: (a, b) => b.plugins.length - a.plugins.length,
    name: (a, b) => a.name.localeCompare(b.name),
    recent: (a, b) => b.plugins[0].time - a.plugins[0].time,
  }[$('sort').value]);
  people.replaceChildren(...found.map(author => h('li',
    h('button.person', { type: 'button', onclick: () => openProfile(author) },
      avatar(face(author), 44),
      h('span.person__name', h('strong', author.name), h('small', handle(author) || `Last posted ${formatDate(author.plugins[0].time)}`)),
      h('span.person__count', { 'aria-label': plural(author.plugins.length, 'plugin') }, author.plugins.length),
      strip(author)))));
  nothing.hidden = found.length > 0;
  $('nothing-text').textContent = `No author matches “${field.value.trim()}”.`;
}

function openFromAddress() {
  const key = addressHash();
  const author = key && authors.find(entry => entry.key === key);
  if (author) openProfile(author);
}

field.addEventListener('input', debounce(render, 120));
$('sort').addEventListener('change', render);

try {
  const { plugins } = await loadCatalogue();
  authors = groupAuthors(plugins);
  $('about').textContent = `${plural(authors.length, 'person', 'people')} have shared plugins with the Infinite Yield community. Each mark is one plugin, from grey for the oldest to red for the newest.`;
  render();
  window.addEventListener('hashchange', openFromAddress);
  openFromAddress();
} catch (error) {
  console.error(error);
  nothing.hidden = false;
  $('nothing-text').textContent = 'The author list could not be loaded. Check your connection, then reload the page.';
}
