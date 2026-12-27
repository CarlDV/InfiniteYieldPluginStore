/** The contents list on the API page, and the live executor table on the help page. */
import { h, link } from './core/dom.js';

const links = new Map([...document.querySelectorAll('.docs__nav a')].map(anchor => [anchor.hash.slice(1), anchor]));
const sections = [...links.keys()].map(id => document.getElementById(id)).filter(Boolean);
if (sections.length) {
  const mark = () => {
    const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
    const here = end ? sections.at(-1) : sections.findLast(section => section.getBoundingClientRect().top < innerHeight * 0.3) || sections[0];
    links.forEach((anchor, id) => (id === here.id ? anchor.setAttribute('aria-current', 'true') : anchor.removeAttribute('aria-current')));
  };
  let queued = false;
  addEventListener('scroll', () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; mark(); });
  }, { passive: true });
  mark();
}

const table = document.getElementById('executors');
if (table) {
  try {
    const response = await fetch('https://weao.xyz/api/status/exploits', { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(String(response.status));
    const list = await response.json();
    if (!Array.isArray(list) || !list.length) throw new Error('No executors were listed.');
    list.sort((a, b) => Number(b.updateStatus) - Number(a.updateStatus) || (b.index || 0) - (a.index || 0) || String(a.title).localeCompare(String(b.title)));
    table.replaceChildren(...list.filter(entry => !entry.hidden).map(entry => h('li.executor',
      h('div', link(entry.websitelink || 'https://weao.gg', entry.title), h('small', entry.version || 'Version unknown')),
      h('span', entry.platform || ''),
      h('span', entry.free ? 'Free' : entry.cost || 'Paid'),
      h(entry.updateStatus ? 'span.is-ok' : 'span.is-old', entry.updateStatus ? 'Updated' : 'Outdated'))));
  } catch (error) {
    console.warn('Executor status is unavailable:', error);
    table.replaceChildren(h('li', 'The live list is not available right now. ', link('https://weao.gg', 'See it on weao.gg')));
  }
}
