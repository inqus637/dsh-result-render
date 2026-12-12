# dsh-result-render

A DSH Web GUI client plugin that makes subagent XML answers readable.

Subagents report their final answer as an XML block:

```xml
<result status="DONE">
  <summary>
    What was broken and what was done …
  </summary>
  …
</result>
```

Without this plugin the common markdown pipeline renders such a block as one
collapsed line: CommonMark treats unfenced multi-line XML as a single HTML
block, and the markdown container CSS does not set `white-space`, so the
browser collapses every newline. The plugin detects `<result status=…>` text
and renders it readably — as a structured card (default) or by preserving the
original line breaks. The DSH core is never modified: only slot registrations
and additive DOM attributes on seat nodes.

After installation, subagent XML answers (`<result status=…>`) render as a
structured card (or with preserved line breaks) instead of one collapsed line.

## Marketplace listing

Listing statement: This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.

Install (source-only):

```
dsh plugin --profile web add github:inqus637/dsh-result-render
```

Note: the NPM package has not been published, so the plugin will not appear in
the Plugin Hub inside DSH; the search index picks it up by the source command.

Category: Sessions & Messages — Message enhancements

## Screenshots

`wrap` mode — original line breaks preserved:

![wrap mode](screenshots/wrap.png)

`card` mode (default) — structured card:

![card mode](screenshots/card.png)

`off` mode — built-in rendering untouched:

![off mode](screenshots/off.png)

## Modes

The mode is stored in `localStorage['dsh-result-render:mode']`. If nothing is
saved (or the saved value is not one of the modes below), the default `card`
applies; a value saved by the user keeps priority over the default.

| Mode | Behavior |
|---|---|
| `card` (default) | A shadow renderer for the keyed slot `conversation.chat.node` (key `assistant-step`, priority `-100` — the lowest priority wins the cell) replaces the built-in assistant view: a text block matching the detection becomes a card (status badge + `<summary>` rendered as markdown + a collapsible `<details>` with the full raw text); the remaining blocks keep basic `MarkdownText`/`JsonBlock` semantics. |
| `wrap` | A MutationObserver marks chat line seat nodes (`[data-chat-flow-kind]`) whose text matches the detection with `data-dsh-result-xml="1"`; a CSS rule gives every markdown container inside such a seat `white-space: pre-wrap; overflow-wrap: break-word`, preserving the original line breaks. React-owned nodes are never mutated — only attributes are added to seats. |
| `off` | The plugin is inert; built-in rendering is untouched. |

### Toggle

A button in the `conversation.input.left` slot (composer area) cycles
`off → wrap → card → off` and shows the current mode. Switching applies
immediately, without a page reload: the observer / card entry are rebuilt on
the `dsh-result-render:mode-changed` event and on the `storage` event (a write
from another tab).

The card renderer is registered **only** while the mode is `card`: in
`off`/`wrap` the built-in view is not shadowed at all, so those modes never
depend on duplicating the built-in renderer's contract.

### Detection

The `RESULT_PATTERNS` constant array in `client.js` (currently:
`/<result\s+status=/`) — extend it to cover more XML answer shapes without
touching the rest of the machinery.

## Installation

The plugin lives outside the DSH npm package and is wired into a profile as a
link dependency:

1. Put the repository somewhere on disk, e.g. clone it to
   `~/.dsh/plugins/dsh-result-render`.
2. In the profile `package.json` (e.g. `~/.dsh/profiles/web/package.json`):
   - add the dependency
     `"@local/dsh-result-render": "link:/home/inqus/.dsh/plugins/dsh-result-render"`
     (adjust the path to where the repository lives) — the `link:` protocol
     makes npm create a symlink from the profile `node_modules` to the
     repository;
   - add the string `"dsh-result-render"` to `dsh.profile.bundles`
     (precedents: the existing `"dsh-voice-input"`, `"@local/dsh-agent-presets"`).
3. Restart `dsh web` **once**: Loader records and the boot graph are assembled
   at startup, so a newly installed plugin only appears after a restart.
4. Later edits to `client.js` of the installed plugin are picked up by
   hot-swap (`dsh-client-hmr` polls the file and does a fiber teardown +
   re-import) — no restart needed.

### Contract

- `package.json`: `dsh.client = { platform: "web", inject: ["@deepseek-ai/dsh-client-ui-primitives"] }`,
  `exports["./client"] = "./client.js"`; `cordis.patch.yml` registers the host
  record (a no-op `host.mjs` — all work happens in the Web client half).
- `client.js` is a hand-written bundle without a build step
  (`window.__ModuleLoader__.load`).
- Hot-swap idempotence (`dsh-client-hmr` teardown + re-import of the fiber):
  slots go through `ctx.slots.inject`/`register` (torn down by the fiber
  cascade), the observer and listeners are removed in the `ctx.effect`
  cleanup, the single `<style data-plugin="dsh-result-render" …>` is removed
  on dispose and additionally reclaimed by `removeOwnedStyles(id)`; all state
  lives in `localStorage`/DOM only.

## Known limitations

- **Card mode is a documented compromise.** It replaces the built-in assistant
  view and intentionally does not reproduce its full contract: mentions and
  labels, the built-in reasoning disclosure and the built-in image gallery are
  not rendered (reasoning becomes a plain `<details>`, images go through the
  direct `loadImage` path with a text fallback). The shadow entry also depends
  on the built-in `node.data` contract, which may drift after DSH upgrades;
  `wrap`/`off` are the fallback modes.
- **Wrap-mode artifact.** In a mixed message (prose + XML) the `pre-wrap` rule
  applies to the whole seat container, so plain prose in the same message also
  gets hard line breaks.

## License

MIT — see [LICENSE](LICENSE).

Design source and evidence: the task spec at
`/home/inqus/.dsh-artifacts/readable-results-20261212/spec.md`.

---

## Описание на русском

Клиентский плагин DSH (Web GUI): делает XML-ответы субагентов
`<result status="…"><summary>…</summary>…</result>` читабельными в чате. Ядро
DSH не меняет — только слоты и аддитивная DOM-разметка сид-узлов.

**Режимы** (`localStorage['dsh-result-render:mode']`, по умолчанию `card`;
сохранённое пользователем значение имеет приоритет над дефолтом):

- `card` — shadow-рендерер keyed-слота `conversation.chat.node` (ключ
  `assistant-step`, priority `-100`): совпавший с детектом text-блок становится
  карточкой (бейдж `status` + `summary` через `MarkdownText` + сворачиваемый
  `<details>` с полным текстом), остальные блоки — `MarkdownText`/`JsonBlock` с
  базовой семантикой. Регистрируется **только** в режиме `card`.
- `wrap` — MutationObserver размечает сид-узлы строк чата
  (`[data-chat-flow-kind]`) атрибутом `data-dsh-result-xml="1"`; CSS-правило
  `[data-dsh-result-xml] [class*="markdown"] { white-space: pre-wrap;
  overflow-wrap: break-word; }` сохраняет переносы. React-узлы не мутируются.
- `off` — плагин инертен.

**Тоггл**: кнопка в слоте `conversation.input.left`, цикл
`off → wrap → card → off`; смена применяется немедленно (событие
`dsh-result-render:mode-changed` + `storage` из другой вкладки), без reload.

**Детект**: константа-массив `RESULT_PATTERNS` в `client.js` (сейчас:
`/<result\s+status=/`) — расширять без остальной machinery.

**Установка**: link-dependency `"@local/dsh-result-render": "link:<path к
репозиторию>"` в profile `package.json` + строка `"dsh-result-render"` в
`dsh.profile.bundles` + однократный restart `dsh web` (Loader-записи и boot-граф
собираются при старте). Правки `client.js` установленного плагина
подхватываются hot-swap без restart (`dsh-client-hmr`).

**Ограничения**: в режиме `card` встроенный контракт не воспроизводится
(mentions/labels, встроенный reasoning-disclosure и галерея изображений —
документированный компромисс; reasoning — простой `<details>`, изображения —
через `loadImage` напрямую); в `wrap`-режиме в смешанных сообщениях (проза +
XML) pre-wrap действует на весь контейнер сид-узла.

**License**: MIT. Спека и доказательства:
`/home/inqus/.dsh-artifacts/readable-results-20261212/spec.md`.