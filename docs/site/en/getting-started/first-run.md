# First run

The first time you open Molly, a setup dialog walks you through six steps. This page lists them, shows what you can skip and tells you where to find the dialog again.

## The six steps

The dialog opens over the app. **Escape** does not close it. A counter shows **Step 1 of 6**, and the dots let you go back to steps you have seen.

| Step | Title | Can you skip it? |
| --- | --- | --- |
| 1 | **Molly** | No. Click **Get started**, or **Skip setup** to leave the whole dialog. |
| 2 | **Connect your models** | Yes |
| 3 | **Project folders** | Yes |
| 4 | **Permissions** | Yes |
| 5 | **Theme** | Yes |
| 6 | **Bring your setup from Claude Code** | Yes. **Skip** here reads **Finish**. |

![The welcome step of the setup dialog](../images/onboarding-welcome-light.webp){ .shot .only-light }
![The welcome step of the setup dialog](../images/onboarding-welcome-dark.webp){ .shot .only-dark }

**Back** returns to the previous step. **Skip** leaves the current step as it is. **Skip setup** closes the dialog, and Molly does not ask again.

### Connect your models

Paste an OpenRouter key into the first block. One key covers the brain, the team and the advisor, and you create it at openrouter.ai/keys. Below it, **Other providers** takes keys for OpenAI, Google and others. The last block, **If you have a Claude subscription**, is for people who already pay for Claude. [Connect a model](models.md) explains each option.

![The model step with the OpenRouter key field](../images/onboarding-model-light.webp){ .shot .only-light }
![The model step with the OpenRouter key field](../images/onboarding-model-dark.webp){ .shot .only-dark }

### Project folders

Molly works inside folders. Click **Add folder…** for the ones you use most. Each folder becomes a project, and adding it does not start a session. You can add folders later from the home screen.

### Permissions

This step lists the five permission modes: **Manual**, **Accept edits**, **Plan**, **Auto** and **Bypass permissions**. The setup dialog does not save your choice yet. Set the mode new sessions start in at **Settings → Safety → Default mode**. [Permission modes](../concepts/permission-modes.md) explains what each one does.

### Theme

Pick **System**, **Light** or **Dark**. The choice applies at once. **System** follows your computer.

### Bring your setup from Claude Code

Copy your `CLAUDE.md`, agents, skills and MCP servers from Claude Code. Nothing is read until you open this step, and nothing is ticked for you. See [Import from Claude Code](../guides/claude-import.md).

## After setup

If you have no projects yet, Molly shows **Pick a project to start** with two buttons, **Open a folder** and **Clone a repo**.

If no model is connected, a session shows the card **No model is connected**. Its **Connect a model** button takes you to the connection screen.

## Run the setup again

Open **Settings → About** and click **Run setup again**. The dialog starts over from step 1.

If Molly already has sessions or projects, it skips the dialog. It shows one card, **Bring your setup from Claude Code**, with **Import…** and **Not now**.

!!! tip "Everything here is also in Settings"
    Models, providers, safety and theme all live in [Settings](../settings.md), so skipping a step costs nothing.
