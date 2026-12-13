// dsh-result-render — client half: makes subagent <result status="…"> XML
// answers readable in the DSH Web chat.
//
// Modes (localStorage['dsh-result-render:mode'], default 'card'; a saved
// value keeps priority over the default):
//   'off'  — plugin inert; built-in rendering untouched.
//   'card' — a shadow renderer for the keyed slot 'conversation.chat.node'
//            (key 'assistant-step') replaces the built-in AssistantNodeView:
//            detected text blocks become a structured card (status badge +
//            summary via MarkdownText + collapsible raw body); a prose tail
//            after the closing </result> tag renders as a separate visible
//            MarkdownText block below the card, other blocks keep basic
//            MarkdownText semantics.
// A saved value outside MODES (e.g. the removed 'wrap') falls back to the
// default WITHOUT rewriting storage; the next toggle click overwrites the
// stale value with a valid one.
//
// Card renderer registration strategy (the "reliable" choice, documented):
// the shadow entry is REGISTERED ONLY WHILE mode === 'card'. In 'off' the
// built-in renderer is not shadowed at all, so that mode never depends on
// duplicating its contract (disclosure/reasoning slots/mentions).
// Shadowing mechanics: keyed-slot cells resolve to the LOWEST priority entry
// (SlotCore.entriesOfSlot — "register at a different priority to shadow it
// (lowest renders)"); the built-in assistant-step registers at priority 0, so
// this entry uses SHADOW_PRIORITY < 0. The entry declares NO children (the
// built-in entry already declares conversation.chat.reasoning.body /
// conversation.chat.message.images — re-declaring throws), hence card mode
// renders reasoning as a plain <details> and images via loadImage directly;
// that fidelity loss is card-mode-only and documented in the README.
//
// Declaration-race fix (fiber re-import with the slot ALREADY declared): on
// a hot-swap of client.js (or a server restart + reconnect) this fiber is
// torn down and re-imported while the chat package has already declared
// conversation.chat.node. The slots.inject callback below is kept as the
// declaration-lifetime trigger (collapse → release, re-declaration → sync),
// but registration must NOT wait for it: syncCardEntry also probes the slot
// registry directly (ctx.slots.spec() — undefined while the slot is
// undeclared), so the card registers regardless of load order and regardless
// of whether the inject callback has fired yet.
//
// Hot-swap idempotence (dsh-client-hmr teardown+re-import of the fiber):
// every side effect is installed under the plugin fiber — slots.inject /
// slots.register ride the caller's ctx.effect, the listeners are removed in
// a ctx.effect cleanup, and the single <style> carries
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
		const MODES = ['off', 'card'];
		const DEFAULT_MODE = 'card';
		const NEXT_MODE = { off: 'card', card: 'off' };
		// Icon-only button: the label lives in title/aria-label (and in the
		// slot registration label), never as visible text.
		const MODE_LABELS = {
			off: 'Карточки: выкл',
			card: 'Карточки: вкл',
		};
		// Detection patterns — one regex per answer shape; extend this array to
		// cover more strict XML answer blocks without touching the machinery.
		const RESULT_PATTERNS = [
			/<result\s+status=/,
		];
		const CHAT_NODE_SLOT = 'conversation.chat.node';
		// Keyed-slot cell winner is the LOWEST priority (entriesOfSlot); the
		// built-in assistant-step sits at priority 0, so any negative value
		// shadows it without colliding (same key + same priority would throw).
		const SHADOW_PRIORITY = -100;

		function readMode() {
			try {
				const value = window.localStorage.getItem(MODE_KEY);
				// Values outside MODES (a saved 'wrap' from an older version,
				// any corrupt string) fall back to the default; storage is NOT
				// rewritten here (readMode stays side-effect free), the next
				// toggle click overwrites the stale value.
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
.dsh-rr-toggle{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background-color .12s,color .12s}
.dsh-rr-toggle:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsh-rr-toggle[data-mode="off"]{opacity:.6}
.dsh-rr-toggle>svg{display:block}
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

		//#region card mode: shadow assistant-step renderer
		// The shadow entry exists only while mode === 'card' (see the header
		// note): chatNodeDeclared tracks the conversation.chat.node declaration
		// lifetime (slots.inject callback), cardDispose the active registration.
		// Registration does NOT depend on the inject callback having fired
		// first (re-import race): chatSlotDeclared probes the registry via
		// ctx.slots.spec() as well, so an already-declared slot registers the
		// card on the very first sync of the fresh generation.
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

		function chatSlotDeclared(ctx) {
			if (chatNodeDeclared) return true;
			try {
				// SlotCore.spec: undefined while the slot is undeclared, the
				// dispatch spec object once the chat package declared it.
				return ctx.slots.spec(CHAT_NODE_SLOT) !== undefined;
			} catch {
				return false;
			}
		}

		function syncCardEntry(ctx) {
			const want = readMode() === 'card';
			if (!want) {
				releaseCardEntry();
				return;
			}
			if (cardDispose !== null) return;
			if (!chatSlotDeclared(ctx)) return;
			try {
				cardDispose = ctx.slots.register({
					name: CHAT_NODE_SLOT,
					key: 'assistant-step',
					priority: SHADOW_PRIORITY,
				}, ResultAssistantView);
			} catch (error) {
				console.error('[dsh-result-render] failed to register the assistant-step shadow renderer:', error);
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

		// Splits a detected block at the FIRST closing </result> tag
		// (case-insensitive): xmlPart runs up to and INCLUDING that tag (the
		// card parses status/summary from it alone), rest is the trimmed
		// trailing prose — the closing message's paragraph after the XML,
		// rendered as a visible markdown block below the card instead of
		// hiding inside the collapsed raw body. Without a closing tag (e.g.
		// a still-streaming partial block) rest stays empty and the whole
		// text goes to the card as before.
		function splitResultXml(text) {
			const value = String(text ?? '');
			const closing = /<\/result>/i.exec(value);
			if (closing === null) return { xmlPart: value, rest: '' };
			const end = closing.index + closing[0].length;
			return {
				xmlPart: value.slice(0, end),
				rest: value.slice(end).trim(),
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
					case 'text': {
						if (!matchesResultXml(block.text)) {
							rendered.push(h(MarkdownText, { key: i, text: block.text, streaming }));
							break;
						}
						// Card renders the XML part only; a prose tail after
						// the closing </result> tag becomes a separate visible
						// markdown block below the card (not a hidden <pre>).
						const split = splitResultXml(block.text);
						rendered.push(h(ResultCard, { key: i, text: split.xmlPart, streaming }));
						if (split.rest !== '') {
							rendered.push(h(MarkdownText, { key: `${i}:tail`, text: split.rest, streaming }));
						}
						break;
					}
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
		// Inline SVG "card" glyph (rounded rectangle + text lines) — no
		// external resources, currentColor inherits the button color.
		function CardIcon() {
			return h(
				'svg',
				{
					width: 16,
					height: 16,
					viewBox: '0 0 24 24',
					fill: 'none',
					stroke: 'currentColor',
					strokeWidth: 1.7,
					strokeLinecap: 'round',
					strokeLinejoin: 'round',
					'aria-hidden': 'true',
				},
				h('rect', { x: 3.2, y: 4.7, width: 17.6, height: 14.6, rx: 2.6 }),
				h('path', { d: 'M7 9.6h10M7 13h10M7 16.4h5.6' }),
			);
		}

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
			// Icon-only button: state is carried by data-mode (CSS opacity for
			// 'off') and announced through title/aria-label.
			return h('button', {
				type: 'button',
				className: 'dsh-rr-toggle',
				'data-mode': mode,
				title: label,
				'aria-label': label,
				onClick,
			}, h(CardIcon));
		}
		//#endregion

		function apply(ctx) {
			ensureStyle();

			// Mode effects applied immediately on every change (toggle click in
			// this tab, or another tab's localStorage write), no page reload.
			const applyModeEffects = () => {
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

			// Declaration-lifetime trigger for conversation.chat.node (the chat
			// package owns it): the callback re-runs on every declaration
			// lifetime (collapse → re-declaration), so hot-swap and view
			// switches re-arm cleanly. Registration itself does NOT wait for
			// this callback — syncCardEntry probes the registry directly, which
			// survives a re-import of this fiber while the slot is already
			// declared (the inject callback may not re-fire in that window).
			ctx.slots.inject(CHAT_NODE_SLOT, () => {
				chatNodeDeclared = true;
				syncCardEntry(ctx);
				return () => {
					chatNodeDeclared = false;
					releaseCardEntry();
				};
			});

			// Fiber teardown (hot-swap reload / unload): detach every listener,
			// drop the shadow registration and remove the style tag this fiber
			// created. dsh-client-hmr additionally runs removeOwnedStyles(id)
			// (data-plugin=PLUGIN_ID) around reload, so a style already
			// reclaimed here is simply skipped.
			ctx.effect(() => () => {
				window.removeEventListener(MODE_EVENT, onModeChanged);
				window.removeEventListener('storage', onStorage);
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