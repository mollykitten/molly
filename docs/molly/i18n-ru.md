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

## Tone

The text should read like a person wrote it for a person, not like a translation or a form. Every Russian string went
through a stop-slop pass with these rules; examples are real strings from `ru.ts` (before → after).

1. **A verb, not a chain of nouns.** Say what happens instead of naming the process. "Выполнение проверки" is
   "Проверка" or "Проверить". "Делегирование работы" → "Делегирует работу". "Не удалось выполнить компактизацию
   сессии" → "Не удалось сжать сессию".
2. **No officialese.** "осуществляется", "производится", "является", "данный" (for "this"), "в случае если", "при
   помощи", "в рамках". "Файл не является корректным документом Office" → "Файл не соответствует формату Office".
   "Данные подключения" and "учётные данные" are about data and stay.
3. **One plain sentence per hint, nothing before the point.** No "обратите внимание", no "пожалуйста", no "стоит
   отметить". "…Обратите внимание: Molly пока не поддерживает MCP-авторизацию." → "Molly пока не поддерживает
   MCP-авторизацию."
4. **An error says what happened and what to do, without apologies.** "Не удалось …", never "Произошла ошибка при …".
   "Произошла ошибка при загрузке приложения" → "Не удалось загрузить приложение". Add the next step only when there
   is one: "Не удалось прочитать файл проектов. Изменить здесь ничего нельзя, пока вы не исправите его вручную".
5. **Active voice, shorter first.** Drop "будет", "был", "осуществлён" when the verb can carry it on its own.
   "Вход будет удалён" → "Вход удалится". "Скопировано!" → "Скопировано". No success adverbs ("успешно") and no
   intensifiers ("полностью", "просто").
6. **«Ваш» only when it separates one owner from another.** "Ждёт вашего решения" → "Ждёт решения", "Ваши профили
   лежат в" → "Профили лежат в". Keep it where it contrasts with the project ("Навыки проекта приоритетнее ваших").
7. **No rhythm tricks.** No "не X, а Y" for effect, no lists of three for balance, no dash in every sentence. A long
   explanation becomes two short sentences: "Повторно открыть закрытую вкладку" → "Вернуть закрытую вкладку";
   "Выполнится один раз, за пределами песочницы, в течение 10 минут. Правила продолжают действовать." → "Выполнится
   один раз вне песочницы, в течение 10 минут. Правила действуют."

The same rules apply to English `quiet.*` strings, which are the source: say it directly, one sentence per hint.

## Glossary

One Russian form per term. When English has two words for one thing, Russian still has one.

### Core

| English | Russian | Note |
| --- | --- | --- |
| Molly | Molly | the app; never declined in a way that changes the name ("в Molly", "для Molly") |
| session | сессия | |
| sub-session | вложенная сессия | |
| agent | агент | |
| harness (Molly itself) | среда для агентов; «настройки самой Molly» | the word "harness" does not appear in Russian text |
| pair (a device) | сопрячь, сопряжение | one term for the feature: «Сопрячь устройство», «код сопряжения» |
| subagent | субагент | the upstream term, kept where it is the tool's own word |
| background task | фоновая задача | |
| project | проект | |
| workspace (billing / team) | рабочее пространство | the account-level container, as upstream |
| worktree | worktree | stays Latin; plural "worktree" does not decline ("два worktree") |
| project settings | настройки проекта | "Проекты" in Settings; the old "environment" (среда) is gone |
| environment variables | переменные окружения | |
| folder / directory | папка | |
| file | файл | |
| message | сообщение | |
| find in session (the ⌘F bar over a conversation) | поиск по сессии | "Find" is «Найти» in the field's placeholder; "No matches" is «Ничего не найдено»; the count is «3 из 12» and «3 из 12+» while the history is still loading |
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
| merge request (GitLab) | merge request | stays Latin like pull request; abbreviation MR, number `!212` |
| pipeline | пайплайн | GitLab's name for the run of CI; it replaces "проверки" in GitLab's popover |
| job (CI) | джоба | one job of a pipeline; plural джобы |
| discussion (GitLab) | обсуждение | a resolvable thread of comments |
| merge (verb) | слить | state "Слит" |
| rebase | rebase | |
| conflict | конфликт | |
| diff | изменения | the view is "Изменения"; the word "diff" is not used |
| clone | клонировать | |
| CI | CI | |
| checks | проверки | |
| review (the background review of a pull request) | проверка | the Settings section is "Проверка pull request"; the word "ревью" is not used |
| finding, note (of that review) | замечание | plural замечания |
| reviewing model | проверяющая модель | not "модель-ревьюер" |
| forge (GitHub, GitLab) | хостинг Git | the Settings page is "Хостинги Git"; `merge request` stays Latin like `pull request` |
| host (a forge's server) | хост | "Хосты", "Добавить хост" |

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
| digest (a content check) | отпечаток | "Отпечаток a1b2c3d4e5f6" |
| connector | коннектор | |
| import (from Claude) | импорт | "Импортировать из Claude" |
