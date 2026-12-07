# Memory

Molly learns from your sessions. It proposes skills and short facts, you decide what to keep, and the **Memory** screen shows everything it learned.

## The Memory screen

Open **Memory** in the left rail. The screen is titled **What Molly learned** and shows when the last review ran. It has two tabs, **Skills** and **Facts**, with counts such as new skills this week.

**Waiting for you** collects proposals from all sessions: **Remember a skill**, **Update a skill**, **Remember a fact**. Each card names the session it came from (**From: …**). You can edit the text before you decide. **Remember** keeps it, **Forget** drops it. Nothing is written until you press **Remember**.

On **Skills** you can filter (**All**, **New**, **Pinned**, **Rarely used**) and edit, open, pin, lock, restore, roll back or delete a skill. **Facts** are stored for you (**user**), for the **environment** and per project. The history lists every change, and **Roll back** undoes a single entry. **Restore a snapshot** brings back a skill snapshot (skills only, not facts).

Settings on the screen: **Review model**, **Daily cap**, **Never learn in** (folders), **Review sessions automatically** and **Learning is on**.

## The Learned card

A **Learned** card in the session inspector shows what a review of this session proposed, with **Remember**, **Forget** and **Undo**.

## Learn from a session

Type `/learn` to review the current session once. Subcommands include `list`, `show`, `approve`, `reject`, `forget <skill>`, `history` and `restore`. `approve all` takes only proposals without risk flags (a URL, a shell or destructive command, an encoded payload, a path to credentials). Facts are approved one by one.

## Background review

Review runs by itself by default. It starts after every ten of your turns (facts) and after every ten finished tool calls (skills), works in a separate worker on the review model, and only queues proposals. A new prompt of yours cancels it. A daily token cap limits it, and `0` turns it off.

It skips sub-sessions, automations, archived sessions and the folders listed under **Never learn in**.

## When facts start to work

A fact is one short line, backed by words you typed yourself. Facts reach the agent as an instruction at the first prompt of a session, so a new fact applies from the next session, not the one running. An approved skill joins the skill list the same way.

The only path with no click is an explicit "remember …" or "forget …" from you, checked by strict rules. If a check fails, the proposal waits in the queue.

## Keep it under control

- Edit or delete a fact or a skill on the Memory screen. Every change goes into the history and can be rolled back. The model cannot forget a fact itself.
- Pin a skill so it is not forgotten, or lock it.
- Switch off **Review sessions automatically**, or add a folder to **Never learn in**.
- Proposals older than 30 days expire.

Learned data lives in Molly's own folder, not in your other tools' configuration.
