# dsh-result-render

Клиентский плагин DSH (Web GUI): делает XML-ответы субагентов
`<result status="…"><summary>…</summary>…</result>` читабельными в чате.
Ядро DSH не меняет — только слоты и аддитивная DOM-разметка сид-узлов.

## Режимы (`localStorage['dsh-result-render:mode']`)

| Режим | Поведение |
|---|---|
| `wrap` | MutationObserver размечает сид-узлы строк чата (`[data-chat-flow-kind]`) атрибутом `data-dsh-result-xml="1"`, если их текст совпадает с паттерном детекта; CSS-правило `[data-dsh-result-xml] [class*="markdown"] { white-space: pre-wrap; overflow-wrap: break-word; }` сохраняет переносы. React-узлы не мутируются — только добавление атрибутов на сиды. Известный артефакт: в смешанных сообщениях (проза + XML) pre-wrap действует на весь контейнер сид-узла. |
| `card` (default) | Shadow-рендерер keyed-слота `conversation.chat.node` (ключ `assistant-step`, priority `-100` — выигрывает ячейку с наименьшим priority): совпавший с детектом text-блок становится карточкой (бейдж `status` + `summary` через `MarkdownText` + сворачиваемый `<details>` с полным текстом), остальные блоки — `MarkdownText`/`JsonBlock` с базовой семантикой. Ограничения режима: reasoning-блоки рендерятся простым `<details>` (встроенный disclosure-слот не дублируется), изображения — через `loadImage` напрямую. |
| `off` | Плагин инертен; встроенный рендеринг не затронут. |

Режим по умолчанию — `card`: если в `localStorage` нет сохранённого значения (или оно не входит в `MODES`), применяется он; сохранённое пользователем значение имеет приоритет над дефолтом.

Карточка-рендерер регистрируется **только** в режиме `card` — в `off`/`wrap`
встроенный `AssistantNodeView` не затеняется вовсе (надёжный вариант: основной
путь не зависит от дублирования контракта встроенного рендерера).

## Тоггл

Кнопка в слоте `conversation.input.left` (область ввода): цикл
`off → wrap → card → off`, подпись — текущий режим. Смена режима применяется
немедленно (без reload): observer/карточка перестраиваются по событию
`dsh-result-render:mode-changed` и `storage` (другая вкладка).

## Детект

Константа-массив `RESULT_PATTERNS` в `client.js` (сейчас:
`/<result\s+status=/`) — расширять без остальной machinery.

## Контракт и hot-swap

- `package.json`: `dsh.client = { platform: "web", inject: ["@deepseek-ai/dsh-client-ui-primitives"] }`, `exports["./client"] = "./client.js"`; `cordis.patch.yml` регистрирует host-запись (no-op `host.mjs`).
- `client.js` — ручной бандл без сборщика (`window.__ModuleLoader__.load`).
- Идемпотентность к hot-swap (`dsh-client-hmr`, teardown+re-import волокна): слоты через `ctx.slots.inject`/`register` (снимаются каскадом волокна), observer/слушатели — в cleanup `ctx.effect`, единственный `<style data-plugin="dsh-result-render" data-plugin-css="dsh-result-render/style">` удаляется при dispose и дополнительно reclaim'ится `removeOwnedStyles(id)`; состояние — только в `localStorage`/DOM.
- Установка НОВОГО плагина требует однократного restart `dsh web` (Loader-записи и boot-граф собираются при старте); правки `client.js` установленного плагина подхватываются hot-swap без restart.

## Ссылки

- Спека и доказательства: `/home/inqus/.dsh-artifacts/readable-results-20261212/spec.md`
- Прецеденты: `~/.dsh/plugins/dsh-voice-input/`, `~/.dsh/profiles/web/node_modules/dsh-chat-message-tools/client.js`
