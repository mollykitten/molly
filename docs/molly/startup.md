# Startup time

How long Molly takes from launch to a home screen you can use, where that time goes, how to measure it, and what was found when the 0.3.0 check pass reported "8 s in 0.2.0, 15 s in 0.3.0".

"Ready" here means: the home content is mounted (`.q-home`, or the composer of a first launch's draft session) **and** the startup splash and its overlay are gone. The shell frame appearing earlier does not count.

## Measure it

```bash
bun script/molly-startup-bench.ts --app "$HOME/dev/molly-dist/<v>-beta/Molly Beta.app" --label <name> --runs 5 --mode first,cold,warm
```

Everything goes through `script/molly-smoke-launch.sh` (fake home, mock keychain, the app and its service are stopped when the launch ends), so a run never touches the real account. The bench also gives each fake home a service port of its own (`~/.config/molly/service.json`, which the app only creates when missing): the default `47474` is held by a Molly that is running on the machine, and without this the second service fails with "port already in use". Results go to `~/dev/molly-smoke/startup/<label>/` (one JSON per run and `summary.md`); `--out` moves them.

| mode | what it is |
| --- | --- |
| `cold` | A new fake home for every run: no profile, no GPU or code caches, no CLI staged, no service. Onboarding is marked done. |
| `first` | As `cold`, but onboarding runs: the first launch of a new install, which opens a draft session. |
| `warm` | One home, launched once and thrown away, then measured. The profile and caches are there; the launcher stopped the service of the discarded launch, so the app starts it again. |
| `heavy` | As `warm`, with `--sessions` (default 3000) sessions in `--projects` projects written into the database. |
| `upgrade` | A new home in which an older Molly's service (`--from <older app>`) is already running, as after an update. |

The home screen is found over DevTools (polled every 50 ms), which only a debug-channel build opens: `Molly Beta.app` or a dev build. `--logs 1` is for a release build, which opens no port; it takes the time of the `home` mark from `renderer.log` (see below) and so says when the home content mounted, not when the splash left.

The stages it prints are in ms after the launch began: `main.*` (the marks `src/main/lifecycle/marks.ts` has always written), `service.*` (lines of `main.log`), `renderer.origin`, `fcp`, `splash`, `splash.gone`, `home.mounted`, `home`, and the `mark.*` rows below. The parsing lives in `packages/desktop/perf/startup-log.ts` and is tested in `startup-log.test.ts`.

Upstream's own bench for the installed app, `packages/desktop/perf/startup.bench.ts` (strobe), is still there. It launches the executable itself, which for Molly would skip the mock keychain, so use `script/molly-startup-bench.ts` for Molly builds.

## Timing marks: `MOLLY_STARTUP_TRACE=1`

Start the app with `MOLLY_STARTUP_TRACE=1` (the bench does) and the logs name each point of the start. Nothing is sent anywhere; the lines stay in the app's log files, under `~/Library/Application Support/ai.molly.desktop[.beta]/logs/<launch>/` and the server's `~/.local/share/molly/log/opencode.log`.

| where | what |
| --- | --- |
| `main.log` | Always, as before: `app starting` and `layers ready` print the epoch marks `entry`, `ready`, `window`, `served`, `bundle`, `onboarding`, `logging`, `storage`, `init`, `layers`; `main window visible` has `shownAt`; the service lines have their own time. |
| `renderer.log` | With the flag: one `[startup] <mark> <epoch ms>` line per renderer mark: `renderer.entry`, `renderer.rendered`, `splash`, `plugin-servers.ready`, `plugin.<id>` as each window plugin settles (one per built-in, so each is timed separately), `home`. The epoch is the clock of the `main.log` marks, so the two line up. |
| `opencode.log` | With the flag: `plugin setup` with `plugin.id` and `ms` for every server plugin, in boot order. |

The renderer marks themselves are always recorded: `startupMark(name)` (`packages/app/src/runtime/startup-mark.ts`) is a `performance.mark("molly.<name>")`, a few microseconds, and the first mark of a name wins. The flag only decides whether they are written to `renderer.log` (`packages/desktop/src/renderer/startup/trace.ts`, switched on through the window bootstrap). A service that is already running keeps the environment it was started with, so the server lines need a fresh service.

## What was found

**The regression was not reproduced.** Five runs of each mode on Beta builds of 0.2.0, 0.3.0, 0.4.0 and this branch (0.4.1), same Mac, same fake home setup, medians with [min–max], ms after launch, "ready" as defined above. The Mac was shared with other sessions, so read differences under about 100 ms as noise.

| mode | 0.2.0 | 0.3.0 | 0.4.0 | branch |
| --- | --- | --- | --- | --- |
| `first` | 2854 [2585–2920] | 2959 [2718–3160] | 2916 [2773–3218] | 2763 [2663–3173] |
| `cold` | 2544 [2531–2759] | 2614 [2569–2823] | 2651 [2550–2727] | 2618 [2502–2695] |
| `warm` | 978 [962–981] | 994 [987–1001] | 977 [933–1067] | 941 [934–973] |

By stage (medians):

| stage | 0.2.0 | 0.3.0 | 0.4.0 | branch |
| --- | --- | --- | --- | --- |
| cold: `service.ready` | 2137 | 2198 | 2262 | 2215 |
| cold: `home.mounted` | 2279 | 2398 | 2441 | 2408 |
| cold: `home` (splash gone) | 2544 | 2614 | 2651 | 2618 |
| warm: `service.ready` | 563 | 575 | 558 | 533 |
| warm: `home.mounted` | 703 | 725 | 705 | 675 |
| warm: `home` (splash gone) | 978 | 994 | 977 | 941 |

- `main.layers` is 380–430 ms in every build. On a warm start the window plugins all settle within about 25 ms of each other, at roughly 400 ms; the server's 129 `plugin setup` lines add up to about 165 ms in total (largest: `opencode.config.compatibility` 44 ms, `provider.azure` 28 ms, `models.dev` 23 ms).
- Scale does not matter: with 3000 sessions in 30 projects (`heavy`) a warm start is 965 ms against 961 ms without them.
- The diff 0.2.0 → 0.3.0 is 10 PRs and about 19k lines, but nothing on the start path moved by more than the noise above.

### Where a cold start goes

About 0.13 s until the Electron entry, 0.39 s until the layers are ready, 0.3 s staging the CLI copy under `userData/cli/<ver>-arm64/`, **about 1.5 s for the first execution of that staged CLI** (macOS checks a binary on its first run from a new path; 1.3–2.4 s measured, 0.03 s on every later run), the server is up about 90 ms after that, then the renderer mounts and the splash fades (about 300 ms). The same first-exec cost shows up for a freshly unpacked app bundle (`main.entry` at 2552 ms in the first launch against 131 ms in the next). It is paid once per install and once per update, not on every start.

### What this means for the report

The "8 s / 15 s" figures came from single samples taken under load, with screen capture that lagged; the logs of the same run show the renderer already working at about +3 s. They describe an install or an update (first run of the staged CLI, first run of a fresh bundle on a busy Mac), not a returning start. In the lab, 0.3.0 and later start as fast as 0.2.0 and are inside the 4 s cold target.

### Not done, on purpose

- Starting the service earlier in the main process would save an estimated 0.2–0.25 s of a cold start. The data does not call for it and it touches launch order, so it was left alone.
- The first-exec cost of the staged CLI is the operating system's; avoiding it would mean a different install layout, which is not a startup-time fix.
- `upgrade` with an older service already running: the 0.3.0 app reached home in 940 ms (it reused the old service), this branch in 1204 ms (`service.ready` 789 ms against 547 ms). Not investigated; the version-mismatch path of the service handshake did not trigger for 0.3.0 against a 0.2.0 service, which may be worth a look on its own.

### Release channel

The release app (`Molly.app`, this branch) opens no DevTools port, so it was measured with `--logs 1`: ready is the `home` mark (home content mounted, splash not yet gone), which is comparable to the `home.mounted` rows above and not to `home`.

| mode | `home` mark, median [min–max] |
| --- | --- |
| `cold` | 2436 [2369–4907] |
| `warm` | 675 [665–694] |

The one slow cold run (4907 ms) is the first launch of the freshly unpacked bundle, which pays the operating system's first-exec check on the app itself (`main.entry` at 2442 ms instead of 146 ms); the other four cold runs are 2369–2480 ms. A warm start is 0.68 s to a mounted home.

## Reading a slow report

A single sample of a start is mostly the machine. Before believing a number:

- say which launch it was: first after an install, after an update, or a returning start;
- name what else ran (other Electron apps, builds, a Claude session): the numbers above were taken with one real Molly and some other work on the same Mac, and a loaded Mac moves a cold start by seconds;
- measure it with the bench, five of each, and compare medians, not the one run that was slow.
