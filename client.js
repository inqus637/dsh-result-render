// dsh-result-render — client half: makes subagent <result status="…"> XML
// answers readable in the DSH Web chat.
//
// Modes (localStorage['dsh-result-render:mode'], default 'card'; a saved
// value keeps priority over the default):
//   'off'  — plugin inert; built-in rendering untouched.
//   'wrap' — MutationObserver marks assistant seat nodes that contain the
//            detection pattern with data-dsh-result-xml="1"; a CSS rule gives
//            every markdown container inside such a seat white-space: pre-wrap
//            + overflow-wrap: break-word. Add-only DOM touches on SEAT nodes
//            (never React-owned nodes); known artifact: a mixed prose+XML
//            message gets pre-wrap over its whole seat (documented in README).
//   'card' — a shadow renderer for the keyed slot 'conversation.chat.node'
//            (key 'assistant-step') replaces the built-in AssistantNodeView:
//            detected text blocks become a structured card (status badge +
//            summary via MarkdownText + collapsible raw body), other blocks
//            keep basic MarkdownText semantics.
//
// Card renderer registration strategy (the "reliable" choice, documented):
// the shadow entry is REGISTERED ONLY WHILE mode === 'card'. In 'off'/'wrap'
// the built-in renderer is not shadowed at all, so those modes never depend
// on duplicating its contract (disclosure/reasoning slots/mentions).
// Shadowing mechanics: keyed-slot cells resolve to the LOWEST priority entry
// (SlotCore.entriesOfSlot — "register at a different priority to shadow it
// (lowest renders)"); the built-in assistant-step registers at priority 0, so
// this entry uses SHADOW_PRIORITY < 0. The entry declares NO children (the
// built-in entry already declares conversation.chat.reasoning.body /
// conversation.chat.message.images — re-declaring throws), hence card mode
// renders reasoning as a plain <details> and images via loadImage directly;
// that fidelity loss is card-mode-only and documented in the README.
//
// Hot-swap idempotence (dsh-client-hmr teardown+re-import of the fiber):
// every side effect is installed under the plugin fiber — slots.inject /
// slots.register ride the caller's ctx.effect, the observer and listeners are
// removed in a ctx.effect cleanup, and the single <style> carries
// data-plugin="dsh-result-render" so removeOwnedStyles(id) (client-modules)
// reclaims it on reload even if this fiber's disposer missed it. All state
// lives in localStorage/DOM only.
window.__ModuleLoader__.load({
	id: 'dsh-result-render',
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

		const React = require('react');
		const h = React.createElement;
		const { MarkdownText, JsonBlock } = require('@deepseek-ai/dsh-client-ui-primitives');

		const PLUGIN_ID = 'dsh-result-render';
		const MODE_KEY = 'dsh-result-render:mode';
		const MODE_EVENT = 'dsh-result-render:mode-changed';
		const MODES = ['off', 'wrap', 'card'];
		const DEFAULT_MODE = 'card';
		const NEXT_MODE = { off: 'wrap', wrap: 'card', card: 'off' };
		const MODE_LABELS = {
			off: 'XML-результат: выкл',
			wrap: 'XML-результат: переносы',
			card: 'XML-результат: карточка',
		};
		// Detection patterns — one regex per answer shape; extend this array to
		// cover more strict XML answer blocks without touching the machinery.
		const RESULT_PATTERNS = [
			/<result\s+status=/,
		];
		const MARK_ATTR = 'data-dsh-result-xml';
		// Keyed-slot cell winner is the LOWEST priority (entriesOfSlot); the
		// built-in assistant-step sits at priority 0, so any negative value
		// shadows it without colliding (same key + same priority would throw).
		const SHADOW_PRIORITY = -100;

		function readMode() {
			try {
				const value = window.localStorage.getItem(MODE_KEY);
				return MODES.includes(value) ? value : DEFAULT_MODE;
			} catch {
				return DEFAULT_MODE;
			}
		}

		function writeMode(mode) {
			try {
				window.localStorage.setItem(MODE_KEY, mode);
			} catch {
				// Storage unavailable (private mode): keep the in-memory switch.
			}
		}

		function matchesResultXml(text) {
			const value = String(text ?? '');
			return RESULT_PATTERNS.some((pattern) => pattern.test(value));
		}

		//#region styles
		const STYLE_CSS_ID = `${PLUGIN_ID}/style`;
		const CSS = `
[data-dsh-result-xml] [class*="markdown"]{white-space:pre-wrap;overflow-wrap:break-word}
.dsh-rr-toggle{box-sizing:border-box;font:inherit;font-size:12px;line-height:18px;display:inline-flex;align-items:center;height:28px;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap;transition:background-color .12s,color .12s}
.dsh-rr-toggle:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsh-rr-toggle[data-mode="off"]{opacity:.6}
.dsh-rr-root{min-width:0}
.dsh-rr-body{display:flex;flex-direction:column;gap:8px;min-width:0}
.dsh-rr-card{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;min-width:0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
.dsh-rr-card-head{display:flex;align-items:center;gap:8px}
.dsh-rr-badge{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:10px;font-size:11px;font-weight:600;letter-spacing:.02em;background:color-mix(in srgb,currentColor 14%,transparent);color:var(--dsw-alias-label-secondary)}
.dsh-rr-badge[data-status="DONE"]{color:#30a46c}
.dsh-rr-badge[data-status="BLOCKED"]{color:#e5484d}
.dsh-rr-badge[data-status="NEEDS_USER"]{color:#d9a514}
.dsh-rr-card-title{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.dsh-rr-card-body>summary,.dsh-rr-reasoning>summary{cursor:pointer;font-size:12px;color:var(--dsw-alias-label-secondary);user-select:none}
.dsh-rr-raw{white-space:pre-wrap;overflow-wrap:break-word;margin:6px 0 0;font-family:var(--dsw-font-mono,monospace);font-size:12px}
.dsh-rr-images{display:flex;flex-wrap:wrap;gap:8px}
.dsh-rr-image{max-width:240px;max-height:240px;border-radius:8px}
.dsh-rr-image-fallback,.dsh-rr-stopped{font-size:12px;color:var(--dsw-alias-label-tertiary)}
`;
		// One owned <style>: data-plugin lets client-modules removeOwnedStyles(id)
		// reclaim it on hot-swap; data-plugin-css gives the uniqueness probe.
		// styleEl stays null when a previous-generation tag is still present —
		// this fiber must not remove what it did not create.
		let styleEl = null;
		function ensureStyle() {
			if (typeof document === 'undefined') return;
			if (styleEl !== null && styleEl.isConnected) return;
			const existing = document.querySelector(`style[data-plugin-css="${STYLE_CSS_ID}"]`);
			if (existing !== null) {
				styleEl = null;
				return;
			}
			const tag = document.createElement('style');
			tag.dataset.plugin = PLUGIN_ID;
			tag.dataset.pluginCss = STYLE_CSS_ID;
			tag.textContent = CSS;
			document.head.appendChild(tag);
			styleEl = tag;
		}
		function disposeStyle() {
			if (styleEl !== null && styleEl.isConnected) styleEl.remove();
			styleEl = null;
		}
		//#endregion

		//#region wrap mode: seat marking observer
		let observer = null;
		let scanTimer;
		let scanIsFrame = false;

		function scanSeats() {
			scanTimer = undefined;
			if (observer === null) return;
			const seats = document.querySelectorAll('[data-chat-flow-kind]');
			for (const seat of seats) {
				const marked = seat.getAttribute(MARK_ATTR) === '1';
				const hit = matchesResultXml(seat.textContent);
				if (hit && !marked) seat.setAttribute(MARK_ATTR, '1');
				else if (!hit && marked) seat.removeAttribute(MARK_ATTR);
			}
		}

		function scheduleScan() {
			if (scanTimer !== undefined) return;
			if (typeof requestAnimationFrame === 'function') {
				scanIsFrame = true;
				scanTimer = requestAnimationFrame(scanSeats);
			} else {
				scanIsFrame = false;
				scanTimer = setTimeout(scanSeats, 16);
			}
		}

		function cancelScan() {
			if (scanTimer === undefined) return;
			if (scanIsFrame) cancelAnimationFrame(scanTimer);
			else clearTimeout(scanTimer);
			scanTimer = undefined;
		}

		function clearWrapMarks() {
			for (const seat of document.querySelectorAll(`[${MARK_ATTR}]`)) {
				seat.removeAttribute(MARK_ATTR);
			}
		}

		function startWrap() {
			ensureStyle();
			if (observer === null) {
				try {
					observer = new MutationObserver(scheduleScan);
					observer.observe(document.body, { childList: true, subtree: true, characterData: true });
				} catch {
					observer = null;
				}
			}
			scheduleScan();
		}

		function stopWrap() {
			if (observer !== null) {
				observer.disconnect();
				observer = null;
			}
			cancelScan();
			clearWrapMarks();
		}
		//#endregion

		//#region card mode: shadow assistant-step renderer
		// The shadow entry exists only while mode === 'card' (see the header
		// note): chatNodeDeclared tracks the conversation.chat.node declaration
		// lifetime (slots.inject callback), cardDispose the active registration.
		let chatNodeDeclared = false;
		let cardDispose = null;

		function releaseCardEntry() {
			if (cardDispose === null) return;
			const dispose = cardDispose;
			cardDispose = null;
			try {
				dispose();
			} catch {
				// Already disposed by the fiber cascade; nothing to unwind.
			}
		}

		function syncCardEntry(ctx) {
			const want = readMode() === 'card';
			if (want && chatNodeDeclared && cardDispose === null) {
				try {
					cardDispose = ctx.slots.register({
						name: 'conversation.chat.node',
						key: 'assistant-step',
						priority: SHADOW_PRIORITY,
					}, ResultAssistantView);
				} catch (error) {
					console.error('[dsh-result-render] failed to register the assistant-step shadow renderer:', error);
				}
			} else if (!want) {
				releaseCardEntry();
			}
		}

		function parseResultXml(text) {
			const status = /<result\b[^>]*?\bstatus="([^"]*)"/.exec(text);
			const summary = /<summary\b[^>]*?>([\s\S]*?)<\/summary>/i.exec(text);
			return {
				status: status === null ? '' : status[1],
				summary: summary === null ? '' : summary[1].trim(),
			};
		}

		function ResultCard({ text, streaming }) {
			const parsed = React.useMemo(() => parseResultXml(text), [text]);
			return h('div', { className: 'dsh-rr-card' },
				h('div', { className: 'dsh-rr-card-head' },
					h('span', { className: 'dsh-rr-badge', 'data-status': parsed.status }, parsed.status === '' ? 'result' : parsed.status),
					h('span', { className: 'dsh-rr-card-title' }, 'XML-результат'),
				),
				parsed.summary === '' ? null : h(MarkdownText, { text: parsed.summary, streaming }),
				h('details', { className: 'dsh-rr-card-body' },
					h('summary', null, 'Полный ответ'),
					h('pre', { className: 'dsh-rr-raw' }, text),
				),
			);
		}

		// Card mode cannot renderSlot the built-in image gallery (its entry
		// owns the children declarations), so images go through loadImage
		// directly: peek synchronously when available, resolve async otherwise.
		function CardImage({ attachment, loadImage }) {
			const [url, setUrl] = React.useState(() => {
				if (typeof loadImage?.peek === 'function') {
					try {
						return loadImage.peek(attachment);
					} catch {
						return undefined;
					}
				}
				return undefined;
			});
			React.useEffect(() => {
				if (url !== undefined || typeof loadImage !== 'function') return undefined;
				let alive = true;
				try {
					const result = loadImage(attachment);
					if (result !== null && typeof result.then === 'function') {
						result.then(
							(value) => {
								if (alive) setUrl(value);
							},
							() => {},
						);
					}
				} catch {
					// Leave the fallback label in place.
				}
				return () => {
					alive = false;
				};
			}, [attachment, loadImage, url]);
			if (url === undefined || url === null || url === '') {
				return h('span', { className: 'dsh-rr-image-fallback' }, 'изображение');
			}
			return h('img', { className: 'dsh-rr-image', src: url, alt: '' });
		}

		// Mirrors AssistantMarkdown's block pass (groupPart filtering, streaming,
		// interrupted marker, tool-call skipping) with card substitutions for
		// detected text; the built-in reasoning disclosure and image gallery
		// slots are intentionally not reproduced (card-mode-only trade).
		function ResultAssistantView(props) {
			const node = props.node;
			if (node === undefined || node.kind !== 'assistant-step') return null;
			const data = node.data;
			if (data === undefined) return null;
			const blocks = Array.isArray(data.blocks) ? data.blocks : [];
			const streaming = data.status === 'running';
			const groupPart = props.groupPart;
			const hasVisible = streaming
				|| data.status === 'interrupted'
				|| blocks.some((block) => block !== undefined && block.kind !== 'tool-call');
			if (!hasVisible) return null;
			const rendered = [];
			let i = 0;
			while (i < blocks.length) {
				const block = blocks[i];
				if (block === undefined) {
					i += 1;
					continue;
				}
				if (groupPart === 'reasoning' && block.kind !== 'reasoning') {
					i += 1;
					continue;
				}
				if (groupPart === 'response' && block.kind === 'reasoning') {
					i += 1;
					continue;
				}
				switch (block.kind) {
					case 'text':
						rendered.push(matchesResultXml(block.text)
							? h(ResultCard, { key: i, text: block.text, streaming })
							: h(MarkdownText, { key: i, text: block.text, streaming }));
						break;
					case 'reasoning':
						if (String(block.text ?? '').trim() !== '') {
							rendered.push(h('details', { key: i, className: 'dsh-rr-reasoning' },
								h('summary', null, 'Размышления'),
								h('pre', { className: 'dsh-rr-raw' }, block.text),
							));
						}
						break;
					case 'image': {
						const start = i;
						const group = [block];
						while (i + 1 < blocks.length) {
							const next = blocks[i + 1];
							if (next === undefined || next.kind !== 'image') break;
							group.push(next);
							i += 1;
						}
						rendered.push(h('div', { key: start, className: 'dsh-rr-images' },
							group.map((image, index) => h(CardImage, {
								key: index, attachment: image.attachment, loadImage: props.loadImage,
							})),
						));
						break;
					}
					// Grouped into tool rows by the chat view's grouping pass.
					case 'tool-call':
						break;
					default:
						rendered.push(h(JsonBlock, {
							key: i,
							label: 'Неизвестный блок',
							payload: block.block,
							truncatedLabel: (total) => `обрезано: ${total}`,
						}));
				}
				i += 1;
			}
			const interrupted = data.status === 'interrupted';
			const showStopped = interrupted
				&& (groupPart === undefined || groupPart === 'response'
					|| !blocks.some((block) => block !== undefined && block.kind !== 'reasoning' && block.kind !== 'tool-call'));
			return h('div', { className: 'dsh-rr-root', 'data-streaming': streaming || undefined },
				h('div', { className: 'dsh-rr-body' },
					rendered,
					showStopped ? h('span', { className: 'dsh-rr-stopped' }, 'остановлено') : null,
				),
			);
		}
		//#endregion

		//#region mode toggle
		function ModeToggle() {
			const [mode, setMode] = React.useState(readMode);
			React.useEffect(() => {
				const sync = () => setMode(readMode());
				const onStorage = (event) => {
					if (event.key === MODE_KEY) sync();
				};
				window.addEventListener(MODE_EVENT, sync);
				window.addEventListener('storage', onStorage);
				return () => {
					window.removeEventListener(MODE_EVENT, sync);
					window.removeEventListener('storage', onStorage);
				};
			}, []);
			function onClick() {
				const next = NEXT_MODE[readMode()] ?? DEFAULT_MODE;
				writeMode(next);
				// Synchronous notify: apply-level effects and other toggles
				// switch immediately; this fiber's setState follows.
				window.dispatchEvent(new CustomEvent(MODE_EVENT, { detail: next }));
				setMode(next);
			}
			const label = MODE_LABELS[mode] ?? MODE_LABELS[DEFAULT_MODE];
			return h('button', {
				type: 'button',
				className: 'dsh-rr-toggle',
				'data-mode': mode,
				title: label,
				'aria-label': label,
				onClick,
			}, label);
		}
		//#endregion

		function apply(ctx) {
			ensureStyle();

			// Mode effects applied immediately on every change (toggle click in
			// this tab, or another tab's localStorage write), no page reload.
			const applyModeEffects = () => {
				if (readMode() === 'wrap') startWrap();
				else stopWrap();
				syncCardEntry(ctx);
			};
			applyModeEffects();

			const onModeChanged = () => applyModeEffects();
			const onStorage = (event) => {
				if (event.key === MODE_KEY) applyModeEffects();
			};
			window.addEventListener(MODE_EVENT, onModeChanged);
			window.addEventListener('storage', onStorage);

			ctx.slots.inject('conversation.input.left', () =>
				ctx.slots.register(
					{ name: 'conversation.input.left', id: PLUGIN_ID, order: 30, label: MODE_LABELS[DEFAULT_MODE] },
					ModeToggle,
				),
			);

			// Wait for the conversation.chat.node declaration (the chat package
			// owns it), then keep the card shadow entry in sync with the mode.
			// The callback re-runs on every declaration lifetime (collapse →
			// re-declaration), so hot-swap and view switches re-arm cleanly.
			ctx.slots.inject('conversation.chat.node', () => {
				chatNodeDeclared = true;
				syncCardEntry(ctx);
				return () => {
					chatNodeDeclared = false;
					releaseCardEntry();
				};
			});

			// Fiber teardown (hot-swap reload / unload): detach every listener,
			// stop the observer, drop the shadow registration and remove the
			// style tag this fiber created. dsh-client-hmr additionally runs
			// removeOwnedStyles(id) (data-plugin=PLUGIN_ID) around reload, so a
			// style already reclaimed here is simply skipped.
			ctx.effect(() => () => {
				window.removeEventListener(MODE_EVENT, onModeChanged);
				window.removeEventListener('storage', onStorage);
				stopWrap();
				releaseCardEntry();
				disposeStyle();
			});
		}

		module.exports = {
			name: PLUGIN_ID,
			inject: ['slots'],
			apply,
		};
		return module.exports;
	},
});
