/**
 * `dsh-copy-code` — Client half.
 *
 * Makes every backticked fragment in the Harness Web GUI copyable by click,
 * and highlights what a click would copy while the pointer is over it:
 *
 * - inline code (`code` outside a block) is one unit: hover paints the whole
 *   span, a click copies its text;
 * - a fenced block (`code` inside `pre`) is per LINE: hover highlights exactly
 *   the line under the pointer, and a click copies that line only. A block is
 *   never copied across lines in one click.
 *
 * The whole thing rides one document-level capture listener plus a pointer
 * hover, so it needs no knowledge of which renderer produced the node (Chat
 * assistant/user rows, tool cards, reasoning bodies, plugin-drawn markdown,
 * the Settings log view).
 *
 * Deliberate limits, so copying never fights the surrounding UI:
 * - only an unmodified left click counts;
 * - a click that finishes a text selection inside the same element is left
 *   alone (that is a selection gesture, not a copy gesture);
 * - the click is never `preventDefault`ed, so host behavior on the same node
 *   (a file link, a block banner) still runs.
 *
 * The confirmation chip and the line highlight are the plugin's own
 * `shell.overlay` entry: the seat is click-through, and both surfaces position
 * themselves as `position: fixed`, so no DOM outside the component is written.
 */
window.__ModuleLoader__.load({
  id: 'dsh-copy-code',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const LOCALE_NS = 'dsh-copy-code';
    const FLASH_LIFETIME_MS = 900;
    const FLASH_LIMIT = 3;
    const PULSE_LIFETIME_MS = 560;
    const PULSE_LIMIT = 3;
    const STYLE_ATTR = 'data-dsh-copy-code-style';
    /** `NodeFilter.SHOW_TEXT`, spelled out so the module needs no globals. */
    const SHOW_TEXT = 4;

    const STYLESHEET = [
      '/* Inline code: the hovered span is exactly what a click copies. */',
      'code {',
      '  cursor: copy;',
      '  transition: background-color 90ms ease-out, box-shadow 90ms ease-out;',
      '}',
      '/* Blocks keep their own paint: their line highlight comes from the overlay. */',
      'code:not(pre code):hover {',
      '  background-color: rgba(47, 111, 237, 0.26);',
      '  background-color: color-mix(in srgb, var(--dsw-alias-brand-primary, #2f6fed) 26%, transparent);',
      '  box-shadow: 0 0 0 3px rgba(47, 111, 237, 0.38),',
      '    inset 0 0 0 2px var(--dsw-alias-brand-primary, #2f6fed);',
      '}',
      '',
      '/* The line a click would copy: brand tint + accent bar + ring. */',
      '.dsh-copy-code-line {',
      '  position: fixed;',
      '  z-index: 2147482000;',
      '  border-radius: 4px;',
      '  background: rgba(47, 111, 237, 0.24);',
      '  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #2f6fed) 24%, transparent);',
      '  box-shadow: inset 3px 0 0 var(--dsw-alias-brand-primary, #2f6fed),',
      '    inset 0 0 0 2px var(--dsw-alias-brand-primary, #2f6fed);',
      '  pointer-events: none;',
      '}',
      '',
      '/* The copied range, flashed green and faded out right after the click. */',
      '.dsh-copy-code-pulse {',
      '  position: fixed;',
      '  z-index: 2147482500;',
      '  border-radius: 4px;',
      '  background: rgba(46, 160, 67, 0.36);',
      '  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #2ea043) 38%, transparent);',
      '  box-shadow: inset 0 0 0 2.5px var(--dsw-alias-state-success-primary, #2ea043);',
      '  pointer-events: none;',
      '  animation: dsh-copy-code-pulse-out 560ms ease-out forwards;',
      '}',
      '',
      '/* The confirmation chip: a solid success pill with a check mark. */',
      '.dsh-copy-code-flash {',
      '  position: fixed;',
      '  z-index: 2147483000;',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 5px;',
      '  transform: translate(-50%, calc(-100% - 12px));',
      '  max-width: 40vw;',
      '  padding: 6px 12px;',
      '  border-radius: 8px;',
      '  background: var(--dsw-alias-state-success-primary, #2ea043);',
      '  color: #ffffff;',
      '  font: 700 14px/19px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;',
      '  white-space: nowrap;',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '  pointer-events: none;',
      '  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);',
      '  animation: dsh-copy-code-flash-in 160ms cubic-bezier(0.2, 0.9, 0.3, 1.3);',
      '}',
      '.dsh-copy-code-flash-check {',
      '  font-size: 14px;',
      '  line-height: 1;',
      '}',
      '',
      '@keyframes dsh-copy-code-flash-in {',
      '  from { opacity: 0; transform: translate(-50%, calc(-100% - 4px)) scale(0.92); }',
      '  to { opacity: 1; transform: translate(-50%, calc(-100% - 12px)) scale(1); }',
      '}',
      '',
      '@keyframes dsh-copy-code-pulse-out {',
      '  0% { opacity: 1; }',
      '  65% { opacity: 1; }',
      '  100% { opacity: 0; }',
      '}',
      '',
      '@media (prefers-reduced-motion: reduce) {',
      '  .dsh-copy-code-flash,',
      '  .dsh-copy-code-pulse { animation: none; }',
      '}',
      '',
    ].join('\n');

    /* ── Text geometry: which line does this point belong to? ────────────── */

    /** The `[start, end)` bounds of the line holding `index`. */
    function lineBoundsAt(text, index) {
      const clamped = Math.max(0, Math.min(index, text.length));
      const start = text.lastIndexOf('\n', Math.max(0, clamped - 1)) + 1;
      let end = text.indexOf('\n', clamped);
      if (end < 0) end = text.length;
      return { start, end };
    }

    /** The caret (text node + offset) under a viewport point. */
    function caretAtPoint(x, y) {
      if (typeof document.caretRangeFromPoint === 'function') {
        const range = document.caretRangeFromPoint(x, y);
        if (range !== null && range !== undefined) {
          return { node: range.startContainer, offset: range.startOffset };
        }
        return null;
      }
      if (typeof document.caretPositionFromPoint === 'function') {
        const position = document.caretPositionFromPoint(x, y);
        if (position !== null && position !== undefined) {
          return { node: position.offsetNode, offset: position.offset };
        }
      }
      return null;
    }

    /** The caret's offset in the element's whole text, or null if outside it. */
    function absoluteOffsetOf(code, node, offset) {
      if (node === null || node === undefined) return null;
      const holder = node.nodeType === 3 ? node.parentNode : node;
      if (holder === null || !code.contains(holder)) return null;
      const walker = document.createTreeWalker(code, SHOW_TEXT);
      let total = 0;
      let current = walker.nextNode();
      while (current !== null) {
        if (current === node) return total + offset;
        total += current.textContent.length;
        current = walker.nextNode();
      }
      return null;
    }

    function pointOffsetOf(code, x, y) {
      const caret = caretAtPoint(x, y);
      if (caret === null) return null;
      return absoluteOffsetOf(code, caret.node, caret.offset);
    }

    /** A DOM Range spanning `[start, end)` of the element's text. */
    function rangeFor(code, start, end) {
      if (typeof document.createRange !== 'function') return null;
      const walker = document.createTreeWalker(code, SHOW_TEXT);
      const range = document.createRange();
      let total = 0;
      let startNode = null;
      let startOffset = 0;
      let endNode = null;
      let endOffset = 0;
      let current = walker.nextNode();
      while (current !== null) {
        const length = current.textContent.length;
        const nextTotal = total + length;
        if (startNode === null && start >= total && start <= nextTotal) {
          startNode = current;
          startOffset = start - total;
        }
        if (end >= total && end <= nextTotal) {
          endNode = current;
          endOffset = end - total;
          break;
        }
        total = nextTotal;
        current = walker.nextNode();
      }
      if (startNode === null || endNode === null) return null;
      try {
        range.setStart(startNode, startOffset);
        range.setEnd(endNode, endOffset);
      } catch {
        return null;
      }
      return range;
    }

    /** Last-resort line index from the click height (wrapped lines ignored). */
    function fallbackLineIndexOf(code, y) {
      const rect = code.getBoundingClientRect();
      const computed = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(code) : null;
      let lineHeight = computed !== null ? parseFloat(computed.lineHeight) : NaN;
      if (!isFinite(lineHeight) || lineHeight <= 0) {
        const fontSize = computed !== null ? parseFloat(computed.fontSize) : NaN;
        lineHeight = isFinite(fontSize) && fontSize > 0 ? fontSize * 1.5 : 0;
      }
      if (lineHeight <= 0) return null;
      const index = Math.floor((y - rect.top) / lineHeight);
      return index >= 0 ? index : null;
    }

    /** The element's text, and the exact line a click at this point copies. */
    function resolveCopyTarget(code, x, y) {
      const text = code.textContent || '';
      if (text.trim() === '') return null;
      // Inline code (and a one-line block) has no line to choose from.
      if (text.indexOf('\n') < 0) return { text, start: 0, end: text.length };
      let bounds = null;
      const offset = pointOffsetOf(code, x, y);
      if (offset !== null) {
        bounds = lineBoundsAt(text, offset);
      } else {
        const index = fallbackLineIndexOf(code, y);
        if (index === null) return null;
        const lines = text.split('\n');
        if (index >= lines.length) return null;
        let start = 0;
        for (let line = 0; line < index; line += 1) start += lines[line].length + 1;
        bounds = { start, end: start + lines[index].length };
      }
      const line = text.slice(bounds.start, bounds.end);
      // A blank line is not worth a clipboard write or a confirmation chip.
      if (line.trim() === '') return null;
      return { text: line, start: bounds.start, end: bounds.end };
    }

    /** Viewport rects for `[start, end)` of the element's text. */
    function rectsFor(code, start, end) {
      const range = rangeFor(code, start, end);
      if (range === null || typeof range.getClientRects !== 'function') return [];
      const rects = [];
      const raw = range.getClientRects();
      for (let index = 0; index < raw.length; index += 1) {
        const rect = raw[index];
        if (rect.width > 0 && rect.height > 0) {
          rects.push({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
        }
      }
      return rects;
    }

    /**
     * A block's line rects hug the text, which reads weakly on short lines.
     * Stretch each row to the `<pre>` box so the band spans the whole block,
     * the way an editor paints the current line. Inline code keeps its box.
     */
    function bandsFor(code, rects) {
      if (rects.length === 0) return rects;
      const block = code.parentElement;
      if (block === null || block === undefined || typeof block.getBoundingClientRect !== 'function') return rects;
      const tagName = typeof block.tagName === 'string' ? block.tagName.toUpperCase() : '';
      if (tagName !== 'PRE') return rects;
      const box = block.getBoundingClientRect();
      if (!(box.width > 0)) return rects;
      return rects.map((rect) => ({ left: box.left, top: rect.top, width: box.width, height: rect.height }));
    }

    /** The line under the pointer in a multi-line block: its rects, or null. */
    function resolveHover(code, x, y) {
      const text = code.textContent || '';
      if (text.indexOf('\n') < 0) return null; // inline: the CSS hover covers it
      const offset = pointOffsetOf(code, x, y);
      if (offset === null) return null;
      const bounds = lineBoundsAt(text, offset);
      if (text.slice(bounds.start, bounds.end).trim() === '') return null;
      const rects = bandsFor(code, rectsFor(code, bounds.start, bounds.end));
      if (rects.length === 0) return null;
      return { start: bounds.start, end: bounds.end, rects };
    }

    /* ── Clipboard ───────────────────────────────────────────────────────── */

    /** Write `text`; false when both the async and the legacy path failed. */
    async function writeClipboard(text) {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {
        // Denied or unavailable: fall through to the legacy path.
      }
      // A renderer without the async clipboard API (non-secure origin) still
      // keeps the gesture working through the synchronous copy command.
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.setAttribute('aria-hidden', 'true');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      let copied = false;
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      }
      area.remove();
      return copied;
    }

    /** The copy hit for this click: `{ code, text, start, end }`, or null. */
    function copyHitOf(event) {
      if (event.button !== 0) return null;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;
      const target = event.target;
      if (target === null || typeof target.closest !== 'function') return null;
      const code = target.closest('code');
      if (code === null) return null;
      const selection = window.getSelection();
      if (
        selection !== null &&
        !selection.isCollapsed &&
        selection.anchorNode !== null &&
        code.contains(selection.anchorNode)
      ) {
        return null;
      }
      const resolved = resolveCopyTarget(code, event.clientX, event.clientY);
      if (resolved === null) return null;
      return { code, text: resolved.text, start: resolved.start, end: resolved.end };
    }

    /* ── Overlay: the line highlight and the confirmation chip ───────────── */

    /** Tiny pub/sub between the DOM handlers and the overlay entry. */
    function createBus() {
      const listeners = new Set();
      let serial = 0;
      return {
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        publish(event) {
          for (const listener of Array.from(listeners)) {
            try {
              listener(event);
            } catch {
              // One broken subscriber must never stop the copy itself.
            }
          }
        },
        nextKey() {
          serial += 1;
          return serial;
        },
      };
    }

    function Overlay(props) {
      const bus = props.bus;
      const [state, setState] = React.useState({ flashes: [], pulses: [], highlight: null });

      React.useEffect(() => {
        // A slot entry that throws would be blanked by the renderer; an
        // injection that somehow arrives empty must not become that throw.
        if (bus === undefined || typeof bus.subscribe !== 'function') return undefined;
        return bus.subscribe((event) => {
          if (event.type === 'highlight') {
            setState((previous) =>
              previous.highlight === event.highlight ? previous : { ...previous, highlight: event.highlight },
            );
            return;
          }
          if (event.type === 'clear-highlight') {
            setState((previous) => (previous.highlight === null ? previous : { ...previous, highlight: null }));
            return;
          }
          if (event.type === 'pulse') {
            const pulse = event.pulse;
            setState((previous) => ({
              ...previous,
              pulses: [...previous.pulses.slice(-(PULSE_LIMIT - 1)), pulse],
            }));
            window.setTimeout(() => {
              setState((previous) => {
                const pulses = previous.pulses.filter((item) => item.key !== pulse.key);
                return pulses.length === previous.pulses.length ? previous : { ...previous, pulses };
              });
            }, PULSE_LIFETIME_MS);
            return;
          }
          if (event.type === 'flash') {
            const flash = event.flash;
            setState((previous) => ({
              ...previous,
              flashes: [...previous.flashes.slice(-(FLASH_LIMIT - 1)), flash],
            }));
            window.setTimeout(() => {
              setState((previous) => {
                const flashes = previous.flashes.filter((item) => item.key !== flash.key);
                return flashes.length === previous.flashes.length ? previous : { ...previous, flashes };
              });
            }, FLASH_LIFETIME_MS);
          }
        });
      }, [bus]);

      const highlight = state.highlight;
      return h(
        React.Fragment,
        null,
        highlight === null
          ? null
          : highlight.rects.map((rect, index) =>
              h('div', {
                key: 'line-' + index,
                className: 'dsh-copy-code-line',
                style: {
                  left: rect.left + 'px',
                  top: rect.top + 'px',
                  width: rect.width + 'px',
                  height: rect.height + 'px',
                },
              }),
            ),
        state.pulses.map((pulse) =>
          pulse.rects.map((rect, index) =>
            h('div', {
              key: 'pulse-' + pulse.key + '-' + index,
              className: 'dsh-copy-code-pulse',
              style: {
                left: rect.left + 'px',
                top: rect.top + 'px',
                width: rect.width + 'px',
                height: rect.height + 'px',
              },
            }),
          ),
        ),
        state.flashes.map((flash) => {
          const halfChip = 48;
          const left = Math.min(Math.max(flash.x, halfChip), Math.max(halfChip, window.innerWidth - halfChip));
          return h(
            'div',
            {
              key: flash.key,
              className: 'dsh-copy-code-flash',
              style: { left: left + 'px', top: flash.y + 'px' },
              role: 'status',
              'aria-live': 'polite',
            },
            h('span', { className: 'dsh-copy-code-flash-check', 'aria-hidden': 'true' }, '✓'),
            h('span', null, flash.label),
          );
        }),
      );
    }

    /** Insert this package's stylesheet; returns its disposer. */
    function insertStylesheet() {
      const existing = document.querySelector('style[' + STYLE_ATTR + ']');
      if (existing !== null) return () => {};
      const tag = document.createElement('style');
      tag.setAttribute(STYLE_ATTR, '');
      tag.textContent = STYLESHEET;
      document.head.appendChild(tag);
      return () => {
        tag.remove();
      };
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const bus = createBus();

        ctx.effect(() => {
          const disposers = [];
          const disposeAll = () => {
            while (disposers.length > 0) {
              const dispose = disposers.pop();
              try {
                dispose();
              } catch {
                // A failing disposer must not strand the others.
              }
            }
          };

          const locale = ctx.locale;
          let translate = (key) => (key === 'copied' ? 'Copied' : key);
          if (locale !== undefined) {
            disposers.push(locale.register(LOCALE_NS, 'zh', { copied: '已复制' }));
            disposers.push(locale.register(LOCALE_NS, 'en', { copied: 'Copied' }));
            translate = locale.bind(LOCALE_NS);
          }

          const onClick = (event) => {
            if (event.defaultPrevented) return;
            const hit = copyHitOf(event);
            if (hit === null) return;
            // Read the geometry before the async clipboard write: the pointer
            // position for the chip, the copied range's rects for the pulse.
            const x = event.clientX;
            const y = event.clientY;
            const rects = bandsFor(hit.code, rectsFor(hit.code, hit.start, hit.end));
            void writeClipboard(hit.text).then((copied) => {
              if (!copied) return;
              const key = bus.nextKey();
              bus.publish({ type: 'flash', flash: { key, x, y, label: String(translate('copied')) } });
              if (rects.length > 0) bus.publish({ type: 'pulse', pulse: { key, rects } });
            });
          };
          document.addEventListener('click', onClick, true);
          disposers.push(() => {
            document.removeEventListener('click', onClick, true);
          });

          /* The hovered line of a multi-line block is highlighted, because
             that — not the whole block — is what a click copies. */
          let hoverLine = null;
          let hoverPoint = null;
          let hoverFrame = 0;
          let highlightVisible = false;

          const clearHighlight = () => {
            hoverLine = null;
            if (!highlightVisible) return;
            highlightVisible = false;
            bus.publish({ type: 'clear-highlight' });
          };

          const updateHover = () => {
            const point = hoverPoint;
            if (point === null) return;
            const target = point.target;
            const code =
              target !== null && target !== undefined && typeof target.closest === 'function'
                ? target.closest('code')
                : null;
            if (code === null) {
              clearHighlight();
              return;
            }
            const next = resolveHover(code, point.x, point.y);
            if (next === null) {
              clearHighlight();
              return;
            }
            if (hoverLine !== null && hoverLine.code === code && hoverLine.start === next.start && hoverLine.end === next.end) {
              return;
            }
            hoverLine = { code, start: next.start, end: next.end };
            highlightVisible = true;
            bus.publish({ type: 'highlight', highlight: { rects: next.rects } });
          };

          const onMouseMove = (event) => {
            hoverPoint = { x: event.clientX, y: event.clientY, target: event.target };
            if (typeof window.requestAnimationFrame !== 'function') {
              updateHover();
              return;
            }
            if (hoverFrame !== 0) return;
            hoverFrame = window.requestAnimationFrame(() => {
              hoverFrame = 0;
              updateHover();
            });
          };
          const onPointerLeft = () => {
            hoverPoint = null;
            clearHighlight();
          };
          const onScroll = () => {
            // Fixed-position rects go stale as soon as the content moves.
            clearHighlight();
          };

          document.addEventListener('mousemove', onMouseMove, true);
          disposers.push(() => {
            document.removeEventListener('mousemove', onMouseMove, true);
          });
          document.addEventListener('mouseleave', onPointerLeft);
          disposers.push(() => {
            document.removeEventListener('mouseleave', onPointerLeft);
          });
          window.addEventListener('scroll', onScroll, true);
          disposers.push(() => {
            window.removeEventListener('scroll', onScroll, true);
          });
          disposers.push(() => {
            if (hoverFrame !== 0 && typeof window.cancelAnimationFrame === 'function') {
              window.cancelAnimationFrame(hoverFrame);
            }
            hoverFrame = 0;
            highlightVisible = false;
          });

          disposers.push(insertStylesheet());

          disposers.push(
            ctx.slots.inject('shell.overlay', () =>
              ctx.slots.register(
                {
                  name: 'shell.overlay',
                  id: 'dsh-copy-code:overlay',
                  order: 4,
                  registrant: 'dsh-copy-code',
                  inject: () => ({ bus }),
                },
                Overlay,
              ),
            ),
          );

          return disposeAll;
        }, 'dsh-copy-code: click-to-copy');
      },
    };
  },
});
