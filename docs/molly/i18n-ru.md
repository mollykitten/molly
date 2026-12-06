# Russian locale (ru): rules and glossary

The Russian UI is part of the product, not a courtesy. Every string that exists in English exists in Russian, and
`packages/app/src/runtime/i18n/parity.test.ts` fails the build when the two drift apart. Add a key to `en.ts` and the
same key to `ru.ts` in the same change, at the same position.

Other locales (de, fr, ja and the rest) come from upstream and fall back to English for Molly's own keys. They are not
covered by these rules.

## Voice

- **Formal "вы"**, written lowercase in the middle of a sentence (the upstream `ru.ts` already does this). Prefer
  constructions that do not address the reader at all ("Ключ не найден"); when a command is needed, use the plural
  imperative ("Выберите папку"). Never "ты".
- **Short and calm.** Product copy, not a translation: re-order the sentence if Russian reads better that way. No
  exclamation marks, no "пожалуйста", no jokes that only work in English.
- **Only the first word of a phrase is capitalized** ("Личный кабинет", never "Личный Кабинет"). This applies to
  titles, buttons, menu items, tab names and column headers. Proper names stay as they are (Molly, Claude, GitHub).
- Buttons and menu items: the infinitive ("Сохранить", "Открыть папку"). Hints and descriptions: full sentences with a
  final period when English has one.
- `ё` is written where it belongs ("всё", "ещё").
- Quotes in running text are «ёлочки»; a quote inside a quote is „лапки“. Dash between words is a long dash with
  spaces (" — "); keep English `·` separators and `…` as they are.
- Keep every `{{placeholder}}` exactly as in English. A placeholder is never translated or renamed.
- Plurals: the i18n system uses `Intl.PluralRules`, so Russian needs `.one`, `.few`, `.many` and `.other` for each plural
  base that English gives as `.one` / `.other`. `.one` = 1, 21, 31 (1 сессия); `.few` = 2–4, 22–24 (2 сессии); `.many` =
  0, 5–20, 25–30 (5 сессий); `.other` = fractions (1,5 сессии). `{{count}}` goes in every form.
- Numbers, units and dates come from the app's formatters, never from the string.

## Do not translate

- Product and company names: Molly, kitten.software, Claude, Claude Agent, Claude Code, OpenCode (only where the
  product really is upstream's OpenCode, for example "OpenCode Zen" or "OpenCode Go"; where the product is Molly, the
  string says Molly).
- Provider and model names: Anthropic, OpenAI, OpenRouter, Kimi, GPT, Sonnet, Opus, Haiku and so on.
- Code, paths, commands, file names, flags, environment variable names, keyboard keys and shortcuts as typed
  (`git`, `~/.claude/`, `ANTHROPIC_API_KEY`, `Ctrl`, `Cmd`).
- Role identifiers: `brain`, `scout`, `researcher`, `implementer`, `verifier`, `code-reviewer`, `advisor`. They are
  names in config files and stay Latin, in running text and in labels alike. The word "role" itself is "роль".
- Slot ids: `fast`, `standard`, `strong` (the ids are config values; the word "slot" is "слот").
- Standard abbreviations: PR, CI, MCP, API, URL, SSH, CLI, ID, JSON, Git.

## Glossary

One Russian form per term. When English has two words for one thing, Russian still has one.

### Core

| English | Russian | Note |
| --- | --- | --- |
| Molly | Molly | the app; never declined in a way that changes the name ("в Molly", "для Molly") |
| session | сессия | |
| sub-session | вложенная сессия | |
| agent | агент | |
| subagent | субагент | the upstream term, kept where it is the tool's own word |
| background task | фоновая задача | |
| project | проект | |
| workspace (billing / team) | рабочее пространство | the account-level container, as upstream |
| worktree | worktree | stays Latin; plural "worktree" does not decline ("два worktree") |
| environment (Molly: where a session starts) | среда | "Среды" in titles |
| environment variables | переменные окружения | |
| folder / directory | папка | |
| file | файл | |
| message | сообщение | |
| prompt | промпт | |
| context | контекст | |
| tool | инструмент | |
| plan | план | |
| question | вопрос | |
| queue | очередь | |
| inbox | входящие | |
| board | доска | the Board screen |
| bench | Bench | the feature's name, kept |
| memory | память | |
| automation | автоматизация | |
| notification | уведомление | |
| default | по умолчанию | |
| enabled / disabled | включено / выключено | |
| on / off | вкл. / выкл. | only in tight controls |

### Models, providers, money

| English | Russian | Note |
| --- | --- | --- |
| model | модель | |
| provider | провайдер | |
| role | роль | role names themselves stay Latin |
| slot | слот | |
| routing | маршрутизация | |
| profile | профиль | a model profile |
| spend cap | лимит расходов | |
| budget | бюджет | |
| cost | стоимость | |
| usage | использование | |
| token | токен | |
| API key | API-ключ | |
| connect (a provider) | подключить | |
| sign in / sign out | войти / выйти | |

### Git

| English | Russian | Note |
| --- | --- | --- |
| git | Git | |
| repository | репозиторий | |
| branch | ветка | |
| commit (noun, verb) | коммит, закоммитить | UI buttons say "Коммит" |
| push | отправить (push) | button "Отправить"; the command name `git push` stays |
| pull request | pull request | stays Latin and does not decline in titles; abbreviation PR in tight spots |
| draft (PR) | черновик | |
| merge (verb) | слить | state "Слит" |
| rebase | rebase | |
| conflict | конфликт | |
| diff | изменения | the view is "Изменения"; the word "diff" is not used |
| clone | клонировать | |
| CI | CI | |
| checks | проверки | |

### Permissions and safety

| English | Russian | Note |
| --- | --- | --- |
| permission | разрешение | |
| permission mode | режим разрешений | |
| Manual | Вручную | mode |
| Accept edits | Принимать правки | mode |
| Plan | План | mode |
| Auto | Авто | mode |
| Bypass permissions | Обход разрешений | mode; its hint says what it means |
| sandbox | песочница | |
| hard rules | жёсткие правила | |
| approve / deny | одобрить / отклонить | |
| allow / deny (a permission rule) | разрешить / запретить | |

### Settings and extensions

| English | Russian | Note |
| --- | --- | --- |
| Settings | Настройки | |
| Appearance | Оформление | |
| Interface | Интерфейс | |
| Language | Язык | |
| System (language, theme) | Системный | |
| Shortcuts | Сочетания клавиш | |
| Developer | Для разработчиков | |
| About | О программе | |
| extension | расширение | |
| plugin | плагин | |
| skill | навык | |
| hook | хук | |
| MCP server | MCP-сервер | |
| connector | коннектор | |
| import (from Claude) | импорт | "Импортировать из Claude" |
