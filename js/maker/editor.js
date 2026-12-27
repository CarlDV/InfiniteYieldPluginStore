/** The code editor. Monaco from a CDN, or a plain text box when it cannot load. */
import { h } from '../core/dom.js';

const BASE = 'https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.46.0/min';
const LOAD_LIMIT = 15000;

const WORDS = {
  Class: ['game', 'workspace', 'script', 'math', 'string', 'table', 'coroutine', 'task', 'tick', 'os', 'debug', 'Instance', 'Vector3', 'Vector2', 'CFrame', 'Color3', 'UDim2', 'UDim', 'Ray', 'RaycastParams', 'TweenInfo', 'Enum', 'BrickColor', 'pcall', 'xpcall', 'print', 'warn', 'error'],
  Variable: ['args', 'speaker'],
  Function: ['notify', 'execCmd', 'getRoot', 'getPlayer'],
  Method: ['GetService', 'FindFirstChild', 'WaitForChild', 'GetChildren', 'GetDescendants', 'Clone', 'Destroy', 'IsA', 'FindFirstChildOfClass', 'FindFirstChildWhichIsA', 'FireServer', 'InvokeServer', 'Connect', 'Disconnect', 'Wait', 'ClearAllChildren'],
  Interface: ['Players', 'ReplicatedStorage', 'StarterGui', 'StarterPack', 'StarterPlayer', 'Lighting', 'MaterialService', 'Workspace', 'RunService', 'TweenService', 'UserInputService', 'HttpService', 'TeleportService', 'CollectionService', 'MarketplaceService', 'PhysicsService', 'SoundService', 'TextService', 'ContextActionService', 'VoiceChatService'],
};

function loadMonaco() {
  window.MonacoEnvironment = {
    getWorkerUrl: () => `data:text/javascript;charset=utf-8,${encodeURIComponent(
      `self.MonacoEnvironment={baseUrl:'${BASE}/'};importScripts('${BASE}/vs/base/worker/workerMain.js');`,
    )}`,
  };
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('The code editor did not load.'));
    setTimeout(fail, LOAD_LIMIT);
    document.head.append(h('script', {
      src: `${BASE}/vs/loader.min.js`,
      onerror: fail,
      onload: () => {
        window.require.config({ paths: { vs: `${BASE}/vs` } });
        window.require(['vs/editor/editor.main'], () => resolve(window.monaco), fail);
      },
    }));
  });
}

function prepare(monaco) {
  const colors = {
    dark: { base: 'vs-dark', ground: '#1a1a1b', text: '#f4f4f5', comment: '929298', string: 'a8d5a0', keyword: 'ff9d97', number: 'f2c57e' },
    light: { base: 'vs', ground: '#fbfbfc', text: '#242425', comment: '6a6a72', string: '28693a', keyword: 'a92321', number: '855000' },
  };
  for (const [name, set] of Object.entries(colors)) {
    monaco.editor.defineTheme(`iy-${name}`, {
      base: set.base,
      inherit: true,
      rules: ['comment', 'string', 'keyword', 'number'].map(token => ({ token, foreground: set[token] })),
      colors: { 'editor.background': set.ground, 'editor.foreground': set.text, 'editorGutter.background': set.ground },
    });
  }
  monaco.languages.registerCompletionItemProvider('lua', {
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber, endLineNumber: position.lineNumber,
        startColumn: word.startColumn, endColumn: word.endColumn,
      };
      return {
        suggestions: Object.entries(WORDS).flatMap(([kind, words]) => words.map(label => ({
          label, insertText: label, range, kind: monaco.languages.CompletionItemKind[kind],
        }))),
      };
    },
  });
}

const themeName = () => (document.documentElement.dataset.theme === 'light' ? 'iy-light' : 'iy-dark');

export async function createEditor(host, onChange) {
  let quiet = false;
  let monaco;
  try {
    monaco = await loadMonaco();
  } catch (error) {
    console.warn(error);
    const box = h('textarea.plain-editor', { spellcheck: 'false', 'aria-label': 'Code', oninput: () => onChange(box.value) });
    host.replaceChildren(box);
    return {
      rich: false,
      get: () => box.value,
      set: value => { box.value = value; },
      focus: () => box.focus(),
      wrap: on => { box.wrap = on ? 'soft' : 'off'; },
      minimap() {},
    };
  }
  prepare(monaco);
  host.replaceChildren();
  const editor = monaco.editor.create(host, {
    value: '',
    language: 'lua',
    theme: themeName(),
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    padding: { top: 16, bottom: 16 },
    fontSize: 14,
    fontFamily: "'JetBrains Mono', Consolas, monospace",
    automaticLayout: true,
    ariaLabel: 'Code',
  });
  document.fonts.ready.then(() => monaco.editor.remeasureFonts());
  editor.onDidChangeModelContent(() => { if (!quiet) onChange(editor.getValue({ lineEnding: '\n' })); });
  new MutationObserver(() => monaco.editor.setTheme(themeName()))
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return {
    rich: true,
    get: () => editor.getValue({ lineEnding: '\n' }),
    set(value) { quiet = true; editor.setValue(value); quiet = false; },
    focus: () => editor.focus(),
    wrap: on => editor.updateOptions({ wordWrap: on ? 'on' : 'off' }),
    minimap: on => editor.updateOptions({ minimap: { enabled: on } }),
  };
}
