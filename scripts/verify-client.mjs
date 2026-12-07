/**
 * Headless wiring check for the `dsh-copy-code` client bundle.
 *
 * The bundle is plain browser JavaScript, so a minimal fake document/window
 * plus a React stub is enough to prove the parts a browser would otherwise
 * hide:
 * - inline code copies its whole text;
 * - a multi-line block copies ONLY the line under the click (never across
 *   lines), a blank line copies nothing;
 * - hovering a multi-line block publishes the hovered line's rects, hovering
 *   away clears them;
 * - a click that ends a selection inside the code, modifier clicks and
 *   clicks outside code are ignored;
 * - the overlay entry renders the confirmation chip and the line highlight.
 *
 * Run with `node scripts/verify-client.mjs`.
 *
 * It is NOT a substitute for clicking in the real GUI: the real DOM, the real
 * React, and the real clipboard permission are outside this harness.
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

process.on('unhandledRejection', (error) => {
  console.error('UNHANDLED REJECTION', error);
});

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

const copies = [];
const rendered = [];

/** One fake element: enough of `Element` for `closest`/`contains`/styles. */
function fakeElement(tagName) {
  return {
    tagName: tagName.toUpperCase(),
    style: {},
    textContent: '',
    attributes: {},
    children: [],
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    remove() {},
  };
}

/** A fake `code` element holding one text node. */
function fakeCode(text) {
  const textNode = { nodeType: 3, textContent: text, parentNode: null };
  const code = {
    nodeType: 1,
    textContent: text,
    textNode,
    contains(node) {
      return node === textNode || node === code;
    },
    getBoundingClientRect() {
      return { left: 0, top: 100, width: 400, height: 60 };
    },
  };
  textNode.parentNode = code;
  return code;
}

/** The caret `document.caretRangeFromPoint` hands back for the next query. */
let answerCaret = null;

const documentStub = {
  listeners: [],
  head: fakeElement('head'),
  body: fakeElement('body'),
  caretRetired: null,
  addEventListener(type, listener, capture) {
    this.listeners.push({ type, listener, capture });
  },
  removeEventListener(type, listener) {
    this.listeners = this.listeners.filter((row) => row.listener !== listener);
  },
  querySelector() {
    return null;
  },
  createElement(tagName) {
    return fakeElement(tagName);
  },
  execCommand() {
    return true;
  },
  caretRangeFromPoint() {
    return answerCaret === null ? null : { startContainer: answerCaret.node, startOffset: answerCaret.offset };
  },
  createTreeWalker(element) {
    let served = false;
    return {
      nextNode() {
        if (served) return null;
        served = true;
        return element.textNode;
      },
    };
  },
  createRange() {
    const range = {
      startNode: null,
      startOffset: 0,
      endNode: null,
      endOffset: 0,
      setStart(node, offset) {
        this.startNode = node;
        this.startOffset = offset;
      },
      setEnd(node, offset) {
        this.endNode = node;
        this.endOffset = offset;
      },
      getClientRects() {
        return [{ left: 10, top: 106, width: 120, height: 18 }];
      },
    };
    documentStub.lastRange = range;
    return range;
  },
};

function selectionState(isCollapsed, anchorNode) {
  return { isCollapsed, anchorNode };
}

/** rAF queue: the bundle assigns the id AFTER the call, so flush by hand. */
let frameQueue = [];

const windowStub = {
  innerWidth: 1200,
  selection: selectionState(true, null),
  setTimeout() {
    return 0;
  },
  getSelection() {
    return this.selection;
  },
  requestAnimationFrame(callback) {
    frameQueue.push(callback);
    return frameQueue.length;
  },
  cancelAnimationFrame() {},
  getComputedStyle() {
    return { lineHeight: '18px', fontSize: '12px' };
  },
  listeners: [],
  addEventListener(type, listener) {
    this.listeners.push({ type, listener });
  },
  removeEventListener(type, listener) {
    this.listeners = this.listeners.filter((row) => row.listener !== listener);
  },
};

function flushFrames() {
  const queued = frameQueue;
  frameQueue = [];
  for (const callback of queued) callback();
}

const navigatorStub = {
  clipboard: {
    async writeText(text) {
      copies.push(text);
    },
  },
};

/* ── React stub: one component instance, hooks recorded per render ───────── */
let hookStates = [];
let hookIndex = 0;
let effectRan = false;

const React = {
  Fragment: Symbol('Fragment'),
  createElement(type, props, ...children) {
    if (type === 'div') rendered.push({ props, children });
    return { type, props, children };
  },
  useState(initial) {
    const index = hookIndex;
    hookIndex += 1;
    if (!(index in hookStates)) hookStates[index] = initial;
    return [
      hookStates[index],
      (next) => {
        hookStates[index] = typeof next === 'function' ? next(hookStates[index]) : next;
      },
    ];
  },
  useEffect(effect) {
    if (effectRan) return undefined;
    effectRan = true;
    return effect();
  },
};

/* ── Load the bundle: capture the registered factory ─────────────────────── */
let factory = null;
const sandbox = {
  window: {
    __ModuleLoader__: {
      load(entry) {
        factory = entry.factory;
      },
    },
  },
  document: documentStub,
  navigator: navigatorStub,
  console,
};
sandbox.window.innerWidth = windowStub.innerWidth;
sandbox.window.getSelection = windowStub.getSelection.bind(windowStub);
sandbox.window.setTimeout = windowStub.setTimeout;
sandbox.window.requestAnimationFrame = windowStub.requestAnimationFrame;
sandbox.window.cancelAnimationFrame = windowStub.cancelAnimationFrame;
sandbox.window.getComputedStyle = windowStub.getComputedStyle;
sandbox.window.addEventListener = windowStub.addEventListener.bind(windowStub);
sandbox.window.removeEventListener = windowStub.removeEventListener.bind(windowStub);
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: 'client.js' });

const requireStub = (id) => {
  if (id === 'react') return React;
  throw new Error(`unexpected require: ${id}`);
};

const plugin = factory(requireStub);
const registrations = [];
const registeredLocale = [];
const localeDicts = {};

const ctx = {
  locale: {
    register(namespace, locale, dict) {
      registeredLocale.push({ namespace, locale });
      localeDicts[locale] = dict;
      return () => {};
    },
    bind() {
      return (key) => localeDicts.zh[key] ?? key;
    },
  },
  slots: {
    inject(_slotName, callback) {
      callback();
      return () => {};
    },
    register(options, component) {
      registrations.push({ slotName: options.name, options, component });
      return () => {};
    },
  },
  effect(callback) {
    return callback();
  },
};

plugin.apply(ctx);

const clickListener = documentStub.listeners.find((row) => row.type === 'click' && row.capture === true);
const moveListener = documentStub.listeners.find((row) => row.type === 'mousemove' && row.capture === true);
const overlay = registrations.find((row) => row.slotName === 'shell.overlay');
const overlayProps = overlay.options.inject();

function render() {
  hookIndex = 0;
  rendered.length = 0;
  overlay.component(overlayProps);
}

const classOf = (entry) => entry.props.className;
const chips = () => rendered.filter((entry) => classOf(entry) === 'dsh-copy-code-flash');
const lines = () => rendered.filter((entry) => classOf(entry) === 'dsh-copy-code-line');

/** Let the clipboard promise chain settle (async + await + then ≈ 4 ticks). */
async function flush() {
  for (let tick = 0; tick < 8; tick += 1) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
}

function targetOf(code) {
  return {
    closest(selector) {
      return selector === 'code' ? code : null;
    },
  };
}

function clickOn(code, { x = 120, y = 104, ...extra } = {}) {
  clickListener.listener({
    button: 0,
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    clientX: x,
    clientY: y,
    target: targetOf(code),
    ...extra,
  });
}

function moveOver(code, { x = 120, y = 104 } = {}) {
  moveListener.listener({ clientX: x, clientY: y, target: targetOf(code) });
  flushFrames();
}

/** Point the caret API at `offset` inside `code`. */
function caretAt(code, offset) {
  answerCaret = { node: code.textNode, offset };
}

const results = {};

/* 0. Mount: the entry is registered and the overlay subscribes. */
render();
results.mounted = effectRan === true && hookStates.length > 0;

/* 1. Inline code: one click copies the whole span, no line resolution. */
const inline = fakeCode('npm run dev');
clickOn(inline);
await flush();
render();
results.inlineCopied = copies.length === 1 && copies[0] === 'npm run dev';
results.inlineChip =
  chips().length === 1 &&
  chips()[0].children[0].children[0] === '✓' &&
  chips()[0].children[1].children[0] === '已复制';
const pulses = rendered.filter((entry) => classOf(entry) === 'dsh-copy-code-pulse');
results.copiedPulse =
  pulses.length === 1 && pulses[0].props.style.top === '106px' && pulses[0].props.style.left === '10px';

/* 2. Multi-line block: each click copies only its own line. */
const block = fakeCode('alpha\nbeta\ngamma');
caretAt(block, 4); // inside "alpha"
clickOn(block);
await flush();
caretAt(block, 8); // inside "beta"
clickOn(block);
await flush();
caretAt(block, 11); // start of "gamma"
clickOn(block);
await flush();
render();
results.lineCopies =
  copies.length === 4 && copies[1] === 'alpha' && copies[2] === 'beta' && copies[3] === 'gamma';

/* 3. A blank line copies nothing (no clipboard write, no new chip). */
const blankBlock = fakeCode('alpha\n\ngamma');
render();
const chipsBeforeBlank = chips().length;
caretAt(blankBlock, 6); // the empty line's offset
clickOn(blankBlock);
await flush();
render();
results.blankLineIgnored = copies.length === 4 && chips().length === chipsBeforeBlank;

/* 4. Hover highlights the hovered line only, and clears when leaving. */
const hoverBlock = fakeCode('one\ntwo\nthree');
hoverBlock.parentElement = {
  tagName: 'PRE',
  getBoundingClientRect() {
    return { left: 0, top: 100, width: 400, height: 60 };
  },
};
caretAt(hoverBlock, 5); // inside "two"
moveOver(hoverBlock);
render();
const highlighted = lines();
results.hoverHighlight =
  highlighted.length === 1 &&
  highlighted[0].props.style.top === '106px' &&
  highlighted[0].props.style.left === '0px' &&
  highlighted[0].props.style.width === '400px';

moveOver({ closest: () => null });
render();
results.hoverCleared = lines().length === 0;

/* 5. Selection-ending clicks, modifier clicks and non-code clicks are ignored. */
windowStub.selection = selectionState(false, block.textNode);
clickOn(block);
await flush();
windowStub.selection = selectionState(true, null);
clickOn(block, { metaKey: true });
clickOn(block, { button: 2 });
clickListener.listener({
  button: 0,
  defaultPrevented: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  clientX: 0,
  clientY: 0,
  target: { closest: () => null },
});
await flush();
render();
results.otherClicksIgnored = copies.length === 4;

/* 6. The chip stack is capped, so repeated clicks cannot pile up forever. */
for (const text of ['one', 'two', 'three', 'four']) {
  clickOn(fakeCode(text));
  await flush();
}
render();
results.cappedChips = hookStates[0].flashes.length <= 3;

const passed =
  plugin.inject.join(',') === 'slots,locale' &&
  registeredLocale.length === 2 &&
  clickListener !== undefined &&
  moveListener !== undefined &&
  overlay !== undefined &&
  Object.values(results).every(Boolean);

console.log(JSON.stringify({ passed, results, copies }, null, 2));
if (!passed) process.exitCode = 1;
