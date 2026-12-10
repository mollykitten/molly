# Install

Molly is a desktop app for macOS on Apple Silicon. This page covers downloading and installing it, checking the download, updating it, and where it keeps its data.

## Requirements

- A Mac with Apple Silicon (M1 or newer). Intel Macs are not supported.

## Install

1. Open the [latest release](https://github.com/mollykitten/molly/releases/latest) on GitHub and download `Molly-<version>-arm64.dmg`.
2. Open the DMG and drag **Molly** into the **Applications** folder.
3. Start Molly from Applications. macOS asks once whether to open an app downloaded from the internet: choose **Open**.

Molly is signed with a Developer ID and notarized by Apple. That confirmation is the only prompt: macOS shows no warning about an unidentified developer.

Molly does not touch an OpenCode installation on the same Mac. It has its own app identifier, its own link scheme (`molly://`) and its own folders, so both apps can run side by side.

## Check the download

Each release has a `.sha256` file next to the DMG, and its release notes show the same SHA-256. Download both into one folder and run this there:

```sh
shasum -a 256 -c Molly-<version>-arm64.dmg.sha256
```

It prints the file name and `OK` when the DMG is intact.

## Update

Molly updates itself. It checks [GitHub Releases](https://github.com/mollykitten/molly/releases/latest) at start and every six hours, downloads a new version in the background and shows **Update Ready** with **Restart** and **Later**. A later update downloads only the parts that changed, but the first one after a manual install is downloaded whole. Switch the check off, or run it now, in **Settings → About → Updates**. [Release notes](../release-notes.md) list what changed in each version.

Versions 0.3.x cannot update themselves to 0.4.0. Install 0.4.0 once by hand: download the new DMG from the [latest release](https://github.com/mollykitten/molly/releases/latest) and drag the new **Molly** into **Applications**, replacing the old one. From then on updates arrive on their own.

Earlier builds used the app identifier `ai.molly.desktop`; current ones use `software.kitten.molly`. On its first start a current build copies your app data from `~/Library/Application Support/ai.molly.desktop` and leaves the old folder in place, so you can delete it yourself later. Your sessions and settings in `~/.local/share/molly` and `~/.molly` stay where they are. After this update macOS asks again for the permissions Molly uses (Screen Recording, Accessibility, Notifications), and may ask once for access to "Molly Safe Storage" in the Keychain: choose **Always Allow** to keep your browser sign-ins.

If a turn is still running when the new version starts, Molly shows **Waiting for a running turn to finish**. The previous version keeps working and restarts when the turn ends, so nothing is lost. **Interrupt and restart** stops the turn and restarts at once.

## If macOS does not open the app

A release passes Gatekeeper. If macOS still refuses to open Molly, your copy did not come from GitHub Releases or changed after the download. Delete it, download the DMG again from the [latest release](https://github.com/mollykitten/molly/releases/latest) and [check it](#check-the-download).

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
