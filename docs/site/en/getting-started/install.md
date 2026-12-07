# Install

Molly is a desktop app for macOS on Apple Silicon. This page covers installing it, updating it, opening it when macOS blocks it, and where it keeps its data.

## Requirements

- A Mac with Apple Silicon (M1 or newer). Intel Macs are not supported.

## Install

1. Open the DMG you received.
2. Drag **Molly** into the **Applications** folder.
3. Start Molly from Applications.

Molly does not touch an OpenCode installation on the same Mac. It has its own app identifier, its own link scheme (`molly://`) and its own folders, so both apps can run side by side.

## Update

Molly does not update itself. To update, download the new DMG and drag the new **Molly** into **Applications**, replacing the old one.

Earlier builds used the app identifier `ai.molly.desktop`; current ones use `software.kitten.molly`. On its first start a current build copies your app data from `~/Library/Application Support/ai.molly.desktop` and leaves the old folder in place, so you can delete it yourself later. Your sessions and settings in `~/.local/share/molly` and `~/.molly` stay where they are. After this update macOS asks again for the permissions Molly uses (Screen Recording, Accessibility, Notifications), and may ask once for access to "Molly Safe Storage" in the Keychain: choose **Always Allow** to keep your browser sign-ins.

If a turn is still running when the new version starts, Molly shows **Waiting for a running turn to finish**. The previous version keeps working and restarts when the turn ends, so nothing is lost. **Interrupt and restart** stops the turn and restarts at once.

## If macOS does not open the app

Builds are not signed yet, so macOS can refuse to open Molly the first time. Pick one of these:

- Open **System Settings → Privacy & Security**, find the message about Molly and click **Open Anyway**.
- Run this in a terminal, then start Molly again:

  ```sh
  xattr -dr com.apple.quarantine /Applications/Molly.app
  ```

## Where Molly keeps its data

| What | Where |
| --- | --- |
| App data | `~/Library/Application Support/software.kitten.molly` |
| Sessions and saved keys | `~/.local/share/molly` |
| Config | `~/.config/molly` |
| Cache | `~/.cache/molly` |
| Service state | `~/.local/state/molly` |
| Your own setup: instructions, agents, skills, MCP servers | `~/.molly` |

If you set `XDG_*` variables, the server folders follow them. `MOLLY_HOME` moves `~/.molly`.

## The background service

Molly runs its server as a background service on `127.0.0.1`, port `47474`. Closing the window does not stop it, so sessions that are still working keep going. The next start of the app reconnects to the same service.

!!! note "Next step"
    Open Molly and go through [First run](first-run.md).
