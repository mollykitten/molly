---
title: Документация Molly
hide:
  - navigation
  - toc
---

<div class="m-hero" markdown>
<div markdown>

# Документация Molly

В Molly кодовые агенты работают над вашими проектами, а вы решаете, что им можно делать.

<p class="m-actions" markdown>[Установить Molly](getting-started/install.md){ .md-button .md-button--primary } [Подключить модель](getting-started/models.md){ .md-button }</p>

</div>
<div class="m-cat-wrap"><pre class="m-cat" aria-hidden="true">
   9            i
   Uzu        Gug
   b2o8o     lbai
   xNCqvQsaWILVHrm
  lQ5Bd1CbFUryJ18M
  Wr8a oG2zNT Dqqxy
  8RcL  WwvjX  zzEZ
  QSwmT5k··zcup7bs
    xcMND8ymBb11
     IhM5l0ypzJ
   hf3TqK6mlNhg6Mb
 JzhzhYW667GzFUgKt2     O9
ToyOaGe4WztHY8wYfURT    3gL
5hd1jANTNUbGwOPGUfh08   Hc3
iN9I54CC2HxofkP0vbygq   mN8
Sr8Dl57doJlB5gNxZhmWb   NO
pYO0emMchidzwJc69KIt   S9p
 gQX1IkQ7m TPjUk8lCCqOC0Fc
  6iCqwKMB txrRwyK54vsZ
    S1H0tC 3acQYTS</pre></div>
</div>

## Как устроена Molly

Вы открываете папку как проект и начинаете в ней сессию. В сессии работает главный агент, brain. Он читает код, составляет план, правит файлы и запускает команды, а части работы отдаёт ролям-помощникам: scout, researcher, implementer, verifier и code-reviewer. Для второго мнения есть advisor на другой модели.

За вами остаются две вещи. [Режим разрешений](concepts/permission-modes.md) решает, какие действия ждут вашего ответа. [Песочница](concepts/sandbox.md) ограничивает, куда может дотянуться любая команда, в любом режиме.

## С чего начать

<ul class="m-start">
<li><a href="getting-started/first-run/"><strong>Первый запуск</strong><span>Шесть шагов настройки и как пройти их заново.</span></a></li>
<li><a href="getting-started/models/"><strong>Подключение модели</strong><span>Один ключ OpenRouter, другие провайдеры или подписка Claude.</span></a></li>
<li><a href="concepts/sessions/"><strong>Сессии</strong><span>Где работает сессия, под-сессии, план и сайдбар.</span></a></li>
<li><a href="concepts/permission-modes/"><strong>Режимы разрешений</strong><span>Вручную, Принимать правки, План, Авто и Обход разрешений.</span></a></li>
<li><a href="guides/git/"><strong>Git и pull requests</strong><span>Ветка, pull request и проверки CI прямо из сессии.</span></a></li>
<li><a href="guides/claude-import/"><strong>Импорт из Claude Code</strong><span>Перенос CLAUDE.md, агентов, навыков и MCP-серверов.</span></a></li>
</ul>
