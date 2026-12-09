# Sessions

A session is one conversation between you and Molly's agents about one task in one project. This page covers where a session runs, who works inside it, how you follow progress and how you keep a long list of sessions in order.

![A session with the sidebar](../images/session-light.webp){ .shot .only-light }
![A session with the sidebar](../images/session-dark.webp){ .shot .only-dark }

## Start a session

Press **New session** in the rail. The start screen has a field with the hint **Describe a task, or drop a file or screenshot…**. Type the task, attach a file with **Attach a file** and press **Send**. Images you attach stay visible in the chat history, in your message bubble.

The composer below the field holds the choices for the session:

- The agent. A new session starts with the brain (see [The team](#the-team)).
- The model, and the effort level for models that have one. Press `Cmd+'` to pick a model, ++cmd+shift+d++ to cycle the effort level. See [Connect a model](../getting-started/models.md).
- The permission mode. See [Permission modes](permission-modes.md).

## Where a session runs

The start screen has one chip, **Where the session runs**. It names the project and opens **Where to work**. A project is a repository, so clones and worktrees of one repository are one project, and a folder without git is a project of its own. The session lands in its project's group in the sidebar.

**Where to work** has one list, **Projects**: your recent projects, a search field and **Choose folder…** for any folder on disk. Under the chosen project:

| Choice | What it does |
| --- | --- |
| Worktree | Yes or no for this session. **Yes**: Molly makes a git branch and a folder for the session. The field **Branch** stays empty to name the branch after your task, or you type a name. The project's settings decide what is chosen at first. |
| **+N folders** | The project's extra folders. You can leave one out for this session. Add folders only in the project's settings. |
| **Project settings…** | Opens the project's settings. |

A worktree lives in Molly's data folder, not next to your repository. The branch name is checked against git's rules before the session starts.

A project's settings hold its extra folders (each with its own worktree and branch), whether new sessions get a worktree of the main folder, the branch it starts from, and the model and effort a new draft starts with when you have not picked your own. Edit them under **Settings → Projects** or with **Project settings** in the menu of the project's group in the sidebar (see [Settings](../settings.md)). Extra folders are writable for the agent, so add only folders you want it to change.

**New session** and the home screen open the next draft in the last project you worked in, or in **Default Project**, as **Where to start a new session** in **Settings → Projects** says.
A session can also read other repositories you link to the project, with the commands `/link` and `/unlink` or the **Link a repo** button in the Inspector. Agents read and search linked repositories and ask you before any edit there.

## The team

A new session starts with the agent `molly`, called the brain. It plans, hands work to roles and checks what comes back. You talk to the brain only.

| Role | What it does |
| --- | --- |
| `scout` | Finds things in the code. Reads, never changes. |
| `researcher` | Reads docs and the web. Reads, never changes. |
| `implementer` | Edits files and runs commands. |
| `verifier` | Runs checks and tests. It has no edit tools. |
| `code-reviewer` | Reviews a change. It has no edit tools. |
| `advisor` | Gives the brain a second opinion. |

Roles work inside the brain's turn and report back with a verdict: **done**, **partial** or **needs an answer**. The `advisor` answers the brain only. No card or command lets you talk to it. If no model fits the advisor, its call is refused and the Team panel shows **Unavailable: no model**.

Change the model of a role or a slot in **Settings → Models**. A role asks for a slot (fast, standard, advisor), not for a model, so changing a slot moves every role of that kind. Open the **Team** tab to see which role is **Running**, **Done** or **Failed**, and which model each one uses. A role at rest shows **Ready**, and one that has not been called shows **Not called**. On a subscription the spend shows tokens marked **subscription** instead of $0.00.

## Sub-sessions

For long independent work the brain can start a sub-session: a full session of its own, with its own result such as a branch or a pull request. Only the brain starts one, and a sub-session cannot start another.

Who decides to start it changes what you see:

- You ask for a separate session in words. It starts right away if your request is explicit. Otherwise a card appears.
- The brain thinks a session is worth it. A card **Start a session of its own?** offers **New session** or **Do it here**.
- The brain suggests one on its own. Nothing starts. A card **Proposed session** under the last reply offers **Start it** or **Not now**, and the proposal stays for a week.

Sub-sessions sit under their parent in the sidebar with a status dot: **Working**, **Idle**, **Waiting for you** or **Failed**. Open, stop and archive them like any session. The Inspector block **Linked sessions** lists them with their branch and pull request, and a sub-session shows **Started by** its parent.

A sub-session can run on a cheaper model than its parent: the brain may name one when it starts the session. When the parent runs on Opus through a Claude subscription, the sub-session can use Sonnet or Haiku of the same plan. It cannot run on a dearer model, on one whose price is unknown, or on one that charges per token when the parent runs on a plan. Without a choice it uses the parent's model.

A sub-session inherits the parent's folders. By default it gets its own worktree of the parent's main folder and of every extra folder the parent has. Uncommitted edits of the parent are not copied, and a folder that is not a git repository is not copied either. The Inspector says so. A sub-session started for reading only shares the parent's folder and starts in Plan mode.

A sub-session never writes into the parent's folders, extra folders or linked repositories, in any permission mode. Its mode is the narrower of its own and its parent's. Its report returns to the parent, which wakes only when no sibling sub-session is still working.

## Plan and turn summary

When the agent breaks a task into steps, the block **Plan** appears under the last message. It folds to one line: the current step and a counter like **3 of 6**. Steps are **To do**, **In progress**, **Done** or **Skipped**. When a sub-session does a step, its live status shows there.

![A plan with three of six steps done](../images/plan-light.webp){ .shot .only-light }
![A plan with three of six steps done](../images/plan-dark.webp){ .shot .only-dark }

The sidebar row of a session with an open plan shows the progress, and **the plan was left open** when the session stopped before it finished.

At the end of a turn the agent can add a **Next step** box. It holds a short summary and up to two buttons such as **Commit**, **Create PR** or **Fix CI**. The first button is the agent's recommendation. See [Git and pull requests](../guides/git.md).

To go back to an earlier message, see [Rewind](../guides/rewind.md).

## The sidebar

One list shows all sessions. Groups come in this order: **Pinned**, your own sections, then one group per project. A session appears once.

- A group shows eight sessions, then **Show N more** and **Show fewer**. The open session and sessions waiting for you stay visible, and pinned ones always show in full.
- A status dot says **Waiting for you**, **Working**, **Failed** or **Finished**. A bold title and a dot at the end mean **Unread**: the agent finished while you were away, or you marked it yourself.
- The row menu **Session actions** has **Pin**, **Unpin**, **Mark as unread**, **Mark as read**, **Move to** a section, **Remove from section** and **Archive**.
- Each row has a second line with the session's branch and the progress of its plan. A long title takes the whole first line.
- The menu of a project's group has **Project settings…** and **New session here**.
- **New section** makes your own group. Sections collapse, and they belong to one server.
- **Search sessions** looks through titles and messages of every project on the server, archived sessions included. Type words separated by spaces. A result opens the session at the message. Tool output is not indexed. While the history is still indexing, the field shows the progress.

**Kanban** is an item of the sidebar. It opens the board of all sessions; there is no Chat/Kanban switch any more. Drag the sidebar's right edge to set its width between 200 and 400 px, double-click the edge to reset it, or use the arrow keys when the edge has focus. **Archive** is a section of the sidebar too: it lists archived sessions, and **Unarchive** brings one back.

To act on many sessions, open **List options** and choose **Select sessions**. Each row gets a checkbox, and a bar offers **Pin**, **Unpin**, **Move**, **Archive** and **Done**. Archiving a session takes its sub-sessions along. ++escape++ leaves select mode.

## Archive and notifications

Archive a session with ++cmd+shift+s++ or **Archive** in the row menu. The same key brings it back from the archive.

If the session made a worktree for itself, Molly asks **Remove this session's worktree?**. Only worktrees the session created are offered. If a worktree holds ignored files or commits that exist nowhere else, the card **This session's worktree stays** says why, and the branch always stays. Sub-session worktrees go through their own question.

Notifications appear when the window is out of focus or the session is not open: **Session finished**, **Needs your approval**, **Needs your answer** and **Session failed**. A notification carries only the session name, never the request or a command. A click opens the session, and the Dock badge counts sessions waiting for you. Switch each kind on or off under **Settings → Appearance → Notifications**.

## Checks by a reviewer

When a session goes idle, a separate reviewer model from another model family can check the work. It sees the goal, a summary of the changes, the check results and the agent's last message. The summary goes to the reviewer's provider, which by default is the provider of the working model.

By default Molly checks sessions that another session started, such as sub-sessions. The session you talk to is not checked unless you ask for it. Open **Settings → Safety → Checks** to set **Who is checked**: **Executors**, **Always** or **Off**. There you also see the **Reviewer models** and **Rounds before asking you**: the work goes back to the agent that many times, then the question comes to you. A session the reviewer holds back shows **needs you** on the **Kanban** board.

!!! note "Project checks"
    A project can list commands in `.molly/verify.json`. A command marked as required blocks "done" until it passes. Molly runs the file only after you trust that exact file, and any later edit asks again.
