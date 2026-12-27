/** A short walk through the maker. Each step frames one part of the page. */
import { h } from '../core/dom.js';

const STEPS = [
  ['#details', 'Name your plugin', 'The name also becomes the file name. The description shows up in Infinite Yield.'],
  ['#command-part', 'Add commands', 'Each command has a name, a usage line, a description and optional aliases. Select one to edit it.'],
  ['#tabs', 'Write the code', 'Every command has its own tab. Shared code holds services and helpers, and the first tab is the finished file.'],
  ['#sources', 'Start from something', 'Open a .iy or .lua file, or remix a plugin from the store. You can also drop a file anywhere on this page.'],
  ['#download', 'Download it', 'Save the file to the workspace folder of your executor, then add it in Infinite Yield under Settings, Plugins.'],
];

let running = false;

export function startTour() {
  if (running) return;
  running = true;
  let at = 0;
  const frame = h('div.tour__frame');
  const title = h('h2', { id: 'tour-title' });
  const text = h('p', { 'aria-live': 'polite' });
  const count = h('span.fine');
  const back = h('button.btn.btn--small', { type: 'button', onclick: () => show(at - 1) }, 'Back');
  const next = h('button.btn.btn--small.btn--primary', { type: 'button', onclick: () => (at === STEPS.length - 1 ? tour.close() : show(at + 1)) });
  const box = h('div.tour__card', title, text,
    h('div.tour__actions', count, h('button.btn.btn--small', { type: 'button', onclick: () => tour.close() }, 'Skip'), back, next));
  const tour = h('dialog.tour', { 'aria-labelledby': 'tour-title' }, frame, box);

  const place = () => {
    const target = document.querySelector(STEPS[at][0]).getBoundingClientRect();
    const pad = 8;
    const top = Math.max(4, target.top - pad);
    const bottom = Math.min(innerHeight - 4, target.bottom + pad);
    Object.assign(frame.style, {
      left: `${Math.max(4, target.left - pad)}px`, top: `${top}px`,
      width: `${Math.min(innerWidth - 8, target.width + pad * 2)}px`, height: `${Math.max(40, bottom - top)}px`,
    });
    const size = box.getBoundingClientRect();
    const beside = target.right + 24 + size.width < innerWidth && target.height > 160;
    const below = bottom + 16 + size.height < innerHeight;
    const left = beside ? target.right + 24 : Math.min(innerWidth - size.width - 16, Math.max(16, target.left));
    const y = beside ? Math.max(16, target.top) : below ? bottom + 16 : Math.max(16, top - size.height - 16);
    Object.assign(box.style, { left: `${left}px`, top: `${Math.min(y, innerHeight - size.height - 16)}px` });
  };
  const show = step => {
    at = step;
    title.textContent = STEPS[at][1];
    text.textContent = STEPS[at][2];
    count.textContent = `${at + 1} of ${STEPS.length}`;
    back.hidden = at === 0;
    next.textContent = at === STEPS.length - 1 ? 'Finish' : 'Next';
    document.querySelector(STEPS[at][0]).scrollIntoView({ block: 'center', behavior: 'instant' });
    place();
  };
  addEventListener('resize', place);
  tour.addEventListener('close', () => { removeEventListener('resize', place); tour.remove(); running = false; });
  document.body.append(tour);
  tour.showModal();
  show(0);
  next.focus();
}
