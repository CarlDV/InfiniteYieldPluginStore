/**
 * The plugin maker.
 *
 * The project object is the truth. The form edits its fields and the editor edits its code, one tab
 * per command. The first tab shows the finished file. Typing in that tab pauses the form, because
 * the two would otherwise overwrite each other; the banner offers both ways out.
 */
import { ask, closeDialog, copy, debounce, h, icon, save, tell, wireDialog } from '../core/dom.js';
import { loadCatalogue, search } from '../core/data.js';
import { card } from '../cards.js';
import { createEditor } from './editor.js';
import { blankProject, format, generate, newId, parse, sign } from './plugin-file.js';
import { startTour } from './tour.js';

const DRAFT = 'iy-maker-draft';
const $ = id => document.getElementById(id);

let project = blankProject();
let tab = 'file';
/** The finished file after someone typed in it, or null while it is generated. */
let manual = null;
let filter = '';
let touched = false;
let editor = null;

/* ---- Project ---------------------------------------------------------------------------- */

const current = () => project.commands.find(command => command.id === tab);
const wholeFile = () => manual ?? generate(project);
const fileName = () => `${project.name.replace(/[^\w-]/g, '') || 'plugin'}.iy`;
const clash = command => project.commands.some(other =>
  other !== command && other.key.trim().toLowerCase() === command.key.trim().toLowerCase());

const keep = debounce(() => {
  try { localStorage.setItem(DRAFT, JSON.stringify({ project, manual })); } catch { /* No room or no storage; the work stays on the page. */ }
}, 400);

function changed() {
  touched = true;
  keep();
}

function restore() {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT));
    if (!Array.isArray(draft?.project?.commands)) return;
    project = { ...blankProject(), ...draft.project };
    manual = typeof draft.manual === 'string' ? draft.manual : null;
    touched = true;
  } catch { /* A damaged draft is the same as none. */ }
}

function use(next) {
  project = next;
  manual = null;
  filter = '';
  $('command-search').value = '';
  tab = 'file';
  changed();
  drawAll();
}

/* ---- Drawing ---------------------------------------------------------------------------- */

function showCode() {
  if (!editor) return;
  editor.set(tab === 'file' ? wholeFile() : tab === 'shared' ? project.header : current()?.code ?? '');
}

function openTab(next, focus = false) {
  tab = next;
  drawTabs();
  drawCommands();
  showCode();
  if (focus) editor?.focus();
}

function drawTabs() {
  const tabs = [['file', fileName(), 'The finished file'], ['shared', 'Shared code', 'Services and helpers every command can use']];
  if (manual === null) project.commands.forEach(command => tabs.push([command.id, command.key || 'untitled', `Code for ${command.key}`]));
  else tabs.length = 1;
  $('tabs').replaceChildren(...tabs.map(([id, label, title]) =>
    h('button.tab', { type: 'button', role: 'tab', title, 'aria-selected': String(id === tab), onclick: () => openTab(id) }, label)));
  $('tabs').querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  $('hint').textContent = tab === 'file'
    ? 'The finished file. It updates as you edit.'
    : tab === 'shared'
      ? 'Runs once, above the plugin table. Put services and helper functions here.'
      : 'Runs when the command is used. args holds the words after it, speaker is the player.';
  $('paused').hidden = manual === null;
  $('form').inert = manual !== null;
}

function commandForm(command) {
  const problem = h('p.error', { id: 'key-error', hidden: true }, 'Another command already uses this name.');
  const field = (id, label, value, help, apply) => {
    const input = h('input.input', { id, value, autocomplete: 'off', spellcheck: 'false' });
    input.addEventListener('input', () => { apply(input); changed(); refreshNames(command); });
    return h('div.field', h('label', { for: id }, label), input, h('small', help));
  };
  const check = () => {
    const bad = clash(command) || !command.key.trim();
    problem.hidden = !bad;
    problem.textContent = command.key.trim() ? 'Another command already uses this name.' : 'Give the command a name.';
    key.querySelector('input').setAttribute('aria-invalid', String(bad));
  };
  const key = field('command-key', 'Name', command.key, 'What Infinite Yield calls it internally, for example fly.', input => { command.key = input.value; check(); });
  key.querySelector('input').setAttribute('aria-describedby', 'key-error');
  key.append(problem);
  const form = h('div.command__form', key,
    field('command-usage', 'Usage', command.listName, 'How it appears in the command list, for example fly [speed].', input => { command.listName = input.value; }),
    field('command-about', 'Description', command.desc, 'One line on what it does.', input => { command.desc = input.value; }),
    field('command-aliases', 'Aliases', command.aliases.join(', '), 'Other words that run it, separated by commas.', input => {
      command.aliases = input.value.split(',').map(alias => alias.trim()).filter(Boolean);
    }),
    h('div.command__actions',
      h('button.btn.btn--small', { type: 'button', onclick: event => copy(`${command.listName} - ${command.desc}`, event.currentTarget) }, 'Copy usage'),
      h('button.btn.btn--small', { type: 'button', onclick: () => removeCommand(command) }, icon('trash', 16), 'Delete')));
  check();
  return form;
}

/** Update a command's row and tab in place, so typing in its form never loses focus. */
function refreshNames(command) {
  const row = $('commands').querySelector(`[data-id="${command.id}"]`);
  row.querySelector('strong').textContent = command.listName || command.key || 'Untitled';
  row.querySelector('small').textContent = command.desc || 'No description';
  $('tabs').querySelector('[aria-selected="true"]').textContent = command.key || 'untitled';
}

function drawCommands() {
  const list = project.commands.filter(command =>
    `${command.key} ${command.listName} ${command.desc}`.toLowerCase().includes(filter) || command.id === tab);
  $('commands').replaceChildren(...list.map(command => {
    const open = command.id === tab;
    return h(`li.command${open ? '.is-open' : ''}`, { 'data-id': command.id },
      h('button.command__row', { type: 'button', 'aria-expanded': String(open), onclick: () => openTab(open ? 'file' : command.id) },
        h('strong', command.listName || command.key || 'Untitled'), h('small', command.desc || 'No description')),
      open && commandForm(command));
  }));
  $('command-find').hidden = project.commands.length < 7;
  $('commands-empty').hidden = list.length > 0;
  $('commands-empty').textContent = project.commands.length ? 'No command matches.' : 'No commands yet. Add one to get started.';
  $('copy-commands').disabled = !project.commands.length;
}

function drawAll() {
  $('name').value = project.name;
  $('description').value = project.description;
  drawTabs();
  drawCommands();
  showCode();
}

/* ---- Actions ---------------------------------------------------------------------------- */

function addCommand() {
  let number = project.commands.length + 1;
  while (project.commands.some(command => command.key === `command${number}`)) number += 1;
  const command = { id: newId(), key: `command${number}`, listName: `command${number}`, desc: '', aliases: [], code: '-- code here' };
  project.commands.push(command);
  changed();
  openTab(command.id);
  const key = $('command-key');
  key.focus();
  key.select();
}

async function removeCommand(command) {
  if (!await ask(`Its code will be deleted too.`, { title: `Delete ${command.key || 'this command'}?`, yes: 'Delete' })) return;
  project.commands = project.commands.filter(other => other !== command);
  changed();
  openTab('file');
}

function onCode(value) {
  if (tab === 'file') {
    const first = manual === null;
    manual = value;
    if (first) { drawTabs(); drawCommands(); }
  } else if (tab === 'shared') project.header = value;
  else if (current()) current().code = value;
  changed();
}

/** Load a file's text. Follows one remote loader, after asking. */
async function open(text, label) {
  let next;
  try {
    next = parse(text);
  } catch (error) {
    console.error(error);
    await tell('The file could not be read as an Infinite Yield plugin.', `${label} did not open`);
    return false;
  }
  if (next.commands) {
    if (!next.commands.length) await tell('Its commands are written in a way the maker cannot split up. The name, description and the code around them were loaded.', 'No commands were found');
    use(next);
    return true;
  }
  if (next.loader) {
    if (!await ask(`This file only downloads its real code from ${next.loader}. Fetch that code and edit it?`, { title: 'The code is somewhere else', yes: 'Fetch it' })) return false;
    try {
      const response = await fetch(next.loader);
      if (!response.ok) throw new Error(`the address answered with ${response.status}`);
      const remote = await response.text();
      if (parse(remote).commands) return open(remote, label);
      await tell('The downloaded script is not written as an Infinite Yield plugin table, so it cannot be edited here.', 'No plugin was found there');
    } catch (error) {
      await tell(`The code could not be fetched: ${error.message}. The site may not allow downloads from a browser.`);
    }
    return false;
  }
  await tell('The file has no Commands table, so there is nothing to edit here.', `${label} is not a plugin the maker can read`);
  return false;
}

const mayReplace = () => !touched || ask('Your current project will be replaced.', { title: 'Open another plugin?', yes: 'Replace it' });

async function openFile(file) {
  if (!file) return;
  if (!/\.(iy|lua|txt)$/i.test(file.name)) { await tell('Choose a file that ends in .iy or .lua.', 'That is not a plugin file'); return; }
  if (await mayReplace()) await open(await file.text(), file.name);
}

/* ---- Remixing --------------------------------------------------------------------------- */

async function remix() {
  const list = h('ul.cards', h('li.fine', 'Loading plugins…'));
  const field = h('input.input', { type: 'search', placeholder: 'Search plugins or authors', 'aria-label': 'Search plugins or authors', autofocus: true });
  const dialog = h('dialog.remix', { 'aria-labelledby': 'remix-title' },
    h('div.remix__frame',
      h('div.remix__head', h('h2', { id: 'remix-title' }, 'Start from a community plugin'),
        h('button.icon-button', { type: 'button', 'aria-label': 'Close', onclick: () => closeDialog(dialog) }, icon('close')),
        h('div.search', icon('search'), field)),
      h('div.remix__body', list)));
  wireDialog(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  try {
    const { plugins } = await loadCatalogue();
    const choose = async plugin => {
      if (!await mayReplace()) return;
      try {
        const response = await fetch(plugin.scripts[0].url);
        if (!response.ok) throw new Error(String(response.status));
        if (await open(await response.text(), plugin.name)) closeDialog(dialog);
      } catch {
        await tell('Its file could not be fetched. Check your connection and try again.');
      }
    };
    const fill = () => {
      const found = search(plugins, field.value).map(index => plugins[index]).filter(plugin => plugin.scripts.length);
      list.replaceChildren(...found.slice(0, 48).map(plugin => card(plugin, `/#${plugin.id}`, choose)));
      if (!found.length) list.append(h('li.fine', 'No plugin matches.'));
      else if (found.length > 48) list.append(h('li.fine', `${found.length - 48} more. Search to narrow them down.`));
    };
    field.addEventListener('input', debounce(fill, 150));
    fill();
  } catch {
    list.replaceChildren(h('li.fine', 'The catalogue could not be loaded. Check your connection and open this again.'));
  }
}

/* ---- Wiring ----------------------------------------------------------------------------- */

$('name').addEventListener('input', event => { project.name = event.target.value; changed(); drawTabs(); if (tab === 'file') showCode(); });
$('description').addEventListener('input', event => { project.description = event.target.value; changed(); if (tab === 'file') showCode(); });
$('command-search').addEventListener('input', event => { filter = event.target.value.trim().toLowerCase(); drawCommands(); });
$('add-command').addEventListener('click', addCommand);
$('copy-commands').addEventListener('click', event =>
  copy(project.commands.map(command => `${command.listName} - ${command.desc}`).join('\n'), event.currentTarget));

$('open-file').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', event => { const [file] = event.target.files; openFile(file); event.target.value = ''; });
$('remix').addEventListener('click', remix);
$('start-over').addEventListener('click', async () => {
  if (touched && !await ask('Your current project will be deleted.', { title: 'Start over?', yes: 'Start over' })) return;
  use(blankProject());
  touched = false;
});
$('tour').addEventListener('click', () => {
  $('maker').classList.remove('is-wide');
  $('toggle-form').setAttribute('aria-pressed', 'false');
  startTour();
});

$('keep-edits').addEventListener('click', async () => {
  const text = manual;
  const next = parse(text);
  if (next.commands) use(next);
  else await tell('The Commands table is missing or broken, so the form cannot read it. Fix the file or discard your edits.', 'The edits could not be read');
});
$('drop-edits').addEventListener('click', () => { manual = null; changed(); drawAll(); });

const toggle = (id, apply) => $(id).addEventListener('click', event => {
  const on = event.currentTarget.getAttribute('aria-pressed') !== 'true';
  event.currentTarget.setAttribute('aria-pressed', String(on));
  apply(on);
});
toggle('toggle-form', on => $('maker').classList.toggle('is-wide', on));
toggle('toggle-wrap', on => editor?.wrap(on));
toggle('toggle-map', on => editor?.minimap(on));
$('format').addEventListener('click', () => {
  if (!editor) return;
  const tidy = format(editor.get());
  if (tidy === editor.get()) return;
  editor.set(tidy);
  onCode(tidy);
});
$('copy-file').addEventListener('click', event => copy(sign(wholeFile()), event.currentTarget));
$('download').addEventListener('click', async () => {
  const bad = manual === null && project.commands.find(command => clash(command) || !command.key.trim());
  if (bad) {
    openTab(bad.id);
    $('command-key').focus();
    return;
  }
  save(sign(wholeFile()), fileName());
});

let within = 0;
const carriesFile = event => event.dataTransfer?.types.includes('Files');
document.addEventListener('dragenter', event => { if (carriesFile(event)) { within += 1; $('drop').hidden = false; } });
document.addEventListener('dragleave', event => { if (carriesFile(event)) { within -= 1; if (within <= 0) { within = 0; $('drop').hidden = true; } } });
document.addEventListener('dragover', event => { if (carriesFile(event)) event.preventDefault(); });
document.addEventListener('drop', event => {
  if (!carriesFile(event)) return;
  event.preventDefault();
  within = 0;
  $('drop').hidden = true;
  openFile(event.dataTransfer.files[0]);
});

restore();
drawAll();
editor = await createEditor($('editor'), onCode);
$('toggle-map').hidden = !editor.rich;
showCode();
