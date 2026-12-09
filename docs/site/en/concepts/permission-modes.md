# Permission modes

A permission mode decides which agent actions go through without a question to you. You pick a mode per session, and every mode runs inside the [sandbox](sandbox.md).

![The permission mode menu in the composer](../images/perm-modes-light.webp){ .shot .shot--compact .only-light }
![The permission mode menu in the composer](../images/perm-modes-dark.webp){ .shot .shot--compact .only-dark }

## The five modes

| Mode | Goes through without a question | Choose it when |
| --- | --- | --- |
| **Manual** | Nothing is answered for you. Every question comes to you. | You want to see each step. This is the default. |
| **Accept edits** | Edits to ordinary files in the session's folders, and simple file commands there: `mkdir`, `touch`, `mv`, `cp`, `rm` without recursion. | You trust the task and want to review the result, not each edit. |
| **Plan** | Reading only. The agent plans and you approve the plan. | You want a plan before anything changes. |
| **Auto** | A reviewer model answers the questions. Risky or out-of-scope actions are refused. | You want fewer prompts and still want a check on each action. |
| **Bypass permissions** | Everything the hard boundaries allow. | The work is easy to undo and you want no questions. |

Accept edits still asks about the git internals (`.git`, hooks), files such as `.envrc` and `.vscode` tasks, project config like `opencode.json`, symlinks that point outside the folders, and any command it cannot read with certainty.

## Choose a mode

The composer has a **Permission mode** menu next to the model. Pick a mode there, or press ++shift+tab++ in the message field to step through **Manual → Accept edits → Plan → Auto**. **Bypass permissions** joins that cycle only after you chose it from the menu once in the current window. From Bypass the cycle goes to Manual. The command **Cycle permission mode** does the same from the command palette.

New sessions start in the mode set under **Settings → Safety → Default mode**. The same mode applies to sessions without a mode of their own, such as automations and sessions you start from the CLI. A session without a mode takes its parent's, then the default.

An agent cannot change its own mode.

## Plan

In Plan the agent reads files and searches, but it cannot edit, run unknown commands, use the browser or leave the sandbox. Shell commands that do run (`ls`, `cat`, `rg`, `git status`, `git diff` and similar) run without write access and without network. A role started by a Plan session follows Plan too.

When the plan is ready, a card **Plan** shows it. Nothing in the app answers it for you, no rule and no other mode. You choose one of three answers:

- **Approve and accept edits** switches the session to Accept edits and lets it go.
- **Approve (manual)** switches the session to Manual.
- **Keep planning** sends your comment back to the agent. Type what should change in the optional field and press **Send to the agent**.

If Molly cannot change the mode, it says so and the plan stays unapproved. Press the answer again.

## Auto

A reviewer model answers the questions that would otherwise go to you. It decides to allow, to refuse or to ask you. It sees the text of your own messages, the task and the action. It does not see tool output, error text or the agent's own words.

Every decision shows in the transcript as **Auto allowed** or **Auto declined** with the reason, and in the log of decisions on the Safety page. The reviewer asks you when it is unsure, and also for anything touching Molly's settings or dotfiles, a search through folders with credentials, a leave from the sandbox, a web request that sends data, or an action that is too long to judge. After three refusals in a row in one turn, the question comes to you.

When a role such as the scout or the implementer asks, the card names the role, in Auto and in Bypass alike. Roles that only read may chain reading commands and redirect output quietly. An allow the reviewer gives holds for the whole tree of the session, its sub-sessions included, so the same request does not go to the reviewer again. Only allows are kept: a refusal or a question comes back, and changing the mode forgets them all. A read in a temporary folder is not asked about, unless it touches credentials.

If the reviewer fails, times out or has no model, the question comes to you. Pick its model in **Settings → Models** under **Auto reviewer**. It follows the fast slot until you choose one.

## Bypass permissions

Bypass asks nothing and lets a command leave the sandbox without a card. The first time you choose it in a window, Molly asks you to confirm with **Allow Bypass**. Choosing it as the default mode asks again with **Make it the default**.

The sandbox stays on, and the hard rules hold in every mode:

- Molly's own settings, the server's API, credentials and dotfiles stay off limits.
- Commands that start a process outside the sandbox profile are refused, for example `open -a`, `osascript`, `launchctl`, `crontab` and `sudo`.
- Hook and task files of your tools, such as `.husky` and `.vscode`, stay protected.

A command that leaves the sandbox under Bypass still runs under a separate profile that blocks writes to your home dotfiles, `~/Library` and Molly's data, and does not read `~/.ssh`. For that reason `git push` over SSH fails from an automatic leave. Approve that command yourself in Manual mode.

See [Sandbox](sandbox.md) for the full list of what holds in every mode.
