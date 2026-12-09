<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/logo-dark.webp">
  <img alt="Иконка Molly: мятная кошка на чёрном квадрате" src=".github/readme/logo-light.webp" width="128">
</picture>

<h1>Molly</h1>

<p><b>Десктопное приложение для кодовых агентов под macOS.</b><br>
Агенты работают в ваших проектах. Что им можно делать, решаете вы.</p>

<p>
  <img alt="macOS на Apple silicon" src="https://img.shields.io/badge/macOS-Apple%20silicon-1e1c19?logo=apple&logoColor=white">
  <a href="LICENSE"><img alt="Лицензия MIT" src="https://img.shields.io/badge/license-MIT-247c50"></a>
  <a href="https://github.com/mollykitten/molly/releases/latest"><img alt="Последний релиз" src="https://img.shields.io/github/v/release/mollykitten/molly?display_name=release&label=release&color=247c50"></a>
  <a href="https://molly.kitten.software/ru/"><img alt="Сайт: molly.kitten.software" src="https://img.shields.io/badge/website-molly.kitten.software-1e1c19"></a>
</p>

<p>
  <a href="https://molly.kitten.software/ru/">Сайт</a> ·
  <a href="https://molly.kitten.software/docs/ru/">Документация</a> ·
  <a href="https://molly.kitten.software/docs/en/">Docs in English</a> ·
  <a href="https://github.com/mollykitten/molly/releases">Релизы</a>
</p>

<p><a href="README.md">English</a> · <b>Русский</b></p>

<p><a href="https://github.com/mollykitten/molly/releases/latest"><img alt="Скачать для macOS (Apple silicon)" src="https://img.shields.io/badge/%D0%A1%D0%BA%D0%B0%D1%87%D0%B0%D1%82%D1%8C_%D0%B4%D0%BB%D1%8F_macOS-Apple_silicon-247c50?style=for-the-badge&logo=apple&logoColor=white"></a></p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.webp">
  <img alt="Сессия Molly в демо-проекте: агент добавляет ограничение частоты запросов к маршруту входа, правит три файла и запускает тесты" src=".github/readme/hero-light.webp" width="100%">
</picture>

</div>

## Что умеет Molly

<table>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/diff-dark.webp">
        <img alt="Правка, открытая как дифф прямо в переписке" src=".github/readme/diff-light.webp">
      </picture>
      <p><b>Каждая правка на месте</b><br>Любое изменение агента открывается как дифф прямо в переписке.</p>
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/team-dark.webp">
        <img alt="Сессия запустила две вложенные сессии, они видны под ней в боковой панели" src=".github/readme/team-light.webp">
      </picture>
      <p><b>Вложенные сессии</b><br>Независимую работу brain отдаёт отдельным сессиям со своими worktree и читает их отчёты.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/modes-dark.webp">
        <img alt="Меню режимов разрешений: Manual, Accept edits, Plan, Auto и Bypass permissions" src=".github/readme/modes-light.webp">
      </picture>
      <p><b>Пять режимов разрешений</b><br>Режим выбирается для каждой сессии: от вопроса перед каждым действием до модели-ревьюера, которая одобряет рутину.</p>
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/safety-dark.webp">
        <img alt="Настройки, раздел Safety: песочница, переключатели сети и связки ключей, папки для записи и закрытые папки" src=".github/readme/safety-light.webp">
      </picture>
      <p><b>Песочница в любом режиме</b><br>Команды пишут только в папки сессии и не открывают файлы с учётными данными, например SSH-ключи. При обходе разрешений песочница остаётся, но команда может выйти из неё без вопроса.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/models-dark.webp">
        <img alt="Настройки, раздел Models: роли brain, scout, researcher, implementer, verifier и code-reviewer" src=".github/readme/models-light.webp">
      </picture>
      <p><b>Команда на любой модели</b><br>Дайте brain, scout, verifier и другим ролям любую подключённую модель, а за вторым мнением зовите advisor.</p>
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/usage-dark.webp">
        <img alt="Настройки, раздел Usage: расходы за сегодня и за месяц, по дням и по сессиям" src=".github/readme/usage-light.webp">
      </picture>
      <p><b>Расходы и лимиты</b><br>Видно, во сколько обошлась каждая сессия и сколько осталось от окна подписки. Можно задать жёсткий лимит.</p>
    </td>
  </tr>
</table>

Ещё в Molly:

- **Git в шапке сессии**: ветка, pull request (GitHub) или merge request (GitLab) и его CI. Попросите Molly открыть PR, починить CI, ответить на ревью или разрешить конфликты. Сливаете только вы.
- **Откат к сообщению**: верните сессию к одному из своих сообщений, и файлы вернутся вместе с ней.
- **Molly Design**: холст с HTML-артбордами рядом с чатом и комментарии, которые вы закрепляете на элементах.
- **Память**: Molly предлагает навыки и факты из ваших сессий и сохраняет те, что вы одобрили.
- **Ваши настройки Claude Code**: импорт CLAUDE.md, агентов, навыков и MCP-серверов.
- **Интерфейс на русском и английском.**

Каждую возможность описывает [документация](https://molly.kitten.software/docs/ru/). Снимки экрана сделаны в английском интерфейсе.

## Установка

Molly работает на Mac с Apple silicon (M1 и новее). Версий для Intel, Windows и Linux нет: песочница построена на macOS Seatbelt.

1. Скачайте `Molly-<версия>-arm64.dmg` из [последнего релиза](https://github.com/mollykitten/molly/releases/latest).
2. Откройте его и перетащите **Molly** в **Программы**.
3. Запустите Molly и пройдите [первую настройку](https://molly.kitten.software/docs/ru/getting-started/first-run/).
4. [Подключите модель](https://molly.kitten.software/docs/ru/getting-started/models/): ключ OpenRouter, другого провайдера или подписку Claude через установленный Claude Code.

Molly подписана сертификатом Developer ID и нотаризована Apple, поэтому Gatekeeper её открывает. Molly обновляется сама: она проверяет GitHub Releases при запуске и раз в шесть часов и предлагает перезапуститься, когда обновление готово. Сборкам до 0.4.0 нужно одно ручное обновление: один раз скачайте новый DMG. Как проверить загрузку и где Molly хранит данные, описано в [руководстве по установке](https://molly.kitten.software/docs/ru/getting-started/install/).

У Molly свой идентификатор приложения, свои папки и свой порт службы, поэтому она работает рядом с установленным OpenCode и не трогает его.

<details>
<summary><b>Сборка из исходников</b></summary>

<br>

Нужны macOS на Apple silicon, Node и Bun 1.4.4 (версия закреплена в `package.json`).

```bash
bun install --frozen-lockfile
bun run dev:desktop      # Electron-приложение в режиме разработки
```

- [CLAUDE.md](CLAUDE.md): инструменты, запуск в изоляции от установленного OpenCode, тесты и проверка типов по пакетам.
- [docs/molly/release.md](docs/molly/release.md): сборка и упаковка приложения Molly и чем оно отличается от OpenCode.
- [CONTRIBUTING.md](CONTRIBUTING.md): ветки, коммиты и pull request.
- Снимки экрана выше делают `script/molly-readme-demo.ts`, `packages/app/quiet-fidelity/real-readme.mjs` и `script/molly-readme-shots.ts`.

Документация для разработчиков написана на английском.

</details>

## Основано на OpenCode

Molly является форком [OpenCode](https://github.com/anomalyco/opencode), кодового агента с открытым исходным кодом. Форк включает и сервер, и десктопное приложение. Имена пакетов (`@opencode/*`) и бинарник `opencode` внутри приложения пока остаются от upstream: так дешевле вливать обновления OpenCode.

Molly не связана с Anthropic и с другими провайдерами моделей. Claude и Claude Code являются товарными знаками Anthropic.

## Лицензия

[MIT](LICENSE). В файле лицензии сохранено уведомление об авторских правах OpenCode.
