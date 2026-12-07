# Molly Design

Molly Design is a live canvas of artboards next to the chat. The agent draws on it, you look at the result in the **Design** panel and leave comments on elements, and those comments go back to the agent through the composer.

![The Design tab with an artboard](../images/design-light.webp){ .shot .only-light }
![The Design tab with an artboard](../images/design-dark.webp){ .shot .only-dark }

## What it is

The canvas lives in `.molly/design/` of the session's folder: the canvas file, the artboards (`*.dc.html`), assets, and a hidden `.state/` folder with comments and render reports that stays out of Git. The panel shows it from a local viewer on your computer.

The agent works with its usual file tools and with `design_*` tools made for the canvas.

## Turn it on

There is no setting. Choose the agent **Design** in the agent picker of the composer, and the **Design** tab opens by itself, once per session in a run. If you close it, it stays closed. The agent **Design** can read, load its design skill and use the `design_*` tools. It writes only inside `.molly/design/` and `design/`, and it has no shell.

You can also open the panel from the session's panel menu (**Design**, "Artboards the agent draws, live") or with the command **Open Design**. It is not available in a narrow window or without a current session.

With no canvas yet, the panel shows a demo board: **Demo board. Ask the agent to design something and it appears here.**

## The panel

- **Artboard** picks the artboard to look at.
- **Play** runs an interactive artboard.
- **Tweaks** shows the artboard's parameters, such as accent swatches and sliders.
- **Comments** lists the threads on the canvas with the statuses **Not sent**, **Sent** and **Resolved**.

If the viewer does not answer, the panel says **Design is unavailable**. Press **Try again**.

## Comments go to the composer

1. Click an element on an artboard and write a comment.
2. Press **Send to agent**. Molly does not call a model here. The comment becomes a note in the composer, a chip with the subtitle **Design comment**.
3. Send the message yourself. The agent replies on the thread, and its answer shows after **Agent:**.

One comment is one chip, and sending again replaces the chip. While the panel is open, the composer asks **Reply or ask for a change…**.

The command **Send Design comments to the agent automatically** switches automatic sending on, and **Stop sending Design comments automatically** switches it off. It is off by default: a comment waits in the message until you press send.

!!! soon "Coming soon"
    Versions of a design, and **Share**, which is a placeholder in the panel for now (**Sharing is not available yet.**).
