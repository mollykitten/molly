# Startup time

How long Molly takes from launch to a home screen you can use, where that time goes, how to measure it, and what was found when the 0.3.0 check pass reported "8 s in 0.2.0, 15 s in 0.3.0".

"Ready" here means: the home content is mounted (`.q-home`, or the composer of a first launch's draft session) **and** the startup splash and its overlay are gone. The shell frame appearing earlier does not count.

## Measure it

```bash
bun script/molly-startup-bench.ts --app "$HOME/dev/molly-dist/<v>-beta/Molly Beta.app" --label <name> --runs 5 --mode first,cold,warm
```

Everything goes through `script/molly-smoke-launch.sh` (fake home, mock keychain, the app and its service are stopped when the launch ends), so a run never touches the real account. The bench also gives each fake home a service port of its own (`~/.config/molly/service.json`, which the app only creates when missing): the default `47474` is held by a Molly that is running on the machine, and without this the second service fails with "port already in use". Results go to `~/dev/molly-smoke/startup/<label>/` (one JSON per run and `summary.md`); `--out` moves them.

| mode      | what it is                                                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cold`    | A new fake home for every run: no profile, no GPU or code caches, no CLI staged, no service. Onboarding is marked done.                                                         |
| `first`   | As `cold`, but onboarding runs: the first launch of a new install, which opens a draft session.                                                                                 |
| `warm`    | One home, launched once and thrown away, then measured. The profile and caches are there; the launcher stopped the service of the discarded launch, so the app starts it again. |
| `heavy`   | As `warm`, with `--sessions` (default 3000) sessions in `--projects` projects written into the database.                                                                        |
| `upgrade` | A new home in which an older Molly's service (`--from <older app>`) is already running, as after an update. Use a release build (see below): a Beta adopts that service.          |

The home screen is found over DevTools (polled every 50 ms), which only a debug-channel build opens: `Molly Beta.app` or a dev build. `--logs 1` is for a release build, which opens no port; it takes the time of the `home` mark from `renderer.log` (see below) and so says when the home content mounted, not when the splash left.

The stages it prints are in ms after the launch began: `main.*` (the marks `src/main/lifecycle/marks.ts` has always written), `service.*` (lines of `main.log`), `renderer.origin`, `fcp`, `splash`, `splash.gone`, `home.mounted`, `home`, and the `mark.*` rows below. The parsing lives in `packages/desktop/perf/startup-log.ts` and is tested in `startup-log.test.ts`.

Upstream's own bench for the installed app, `packages/desktop/perf/startup.bench.ts` (strobe), is still there. It launches the executable itself, which for Molly would skip the mock keychain, so use `script/molly-startup-bench.ts` for Molly builds.

## Timing marks: `MOLLY_STARTUP_TRACE=1`

Start the app with `MOLLY_STARTUP_TRACE=1` (the bench does) and the logs name each point of the start. Nothing is sent anywhere; the lines stay in the app's log files, under `~/Library/Application Support/software.kitten.molly[.beta]/logs/<launch>/` and the server's `~/.local/share/molly/log/opencode.log`.

| where          | what                                                                                                                                                                                                                                                                                                                       |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.log`     | Always, as before: `app starting` and `layers ready` print the epoch marks `entry`, `ready`, `window`, `served`, `bundle`, `onboarding`, `logging`, `storage`, `init`, `layers`; `main window visible` has `shownAt`; the service lines have their own time.                                                               |
| `renderer.log` | With the flag: one `[startup] <mark> <epoch ms>` line per renderer mark: `renderer.entry`, `renderer.rendered`, `splash`, `plugin-servers.ready`, `plugin.<id>` as each window plugin settles (one per built-in, so each is timed separately), `home`. The epoch is the clock of the `main.log` marks, so the two line up. |
| `opencode.log` | With the flag: `plugin setup` with `plugin.id` and `ms` for every server plugin, in boot order.                                                                                                                                                                                                                            |

The renderer marks themselves are always recorded: `startupMark(name)` (`packages/app/src/runtime/startup-mark.ts`) is a `performance.mark("molly.<name>")`, a few microseconds, and the first mark of a name wins. The flag only decides whether they are written to `renderer.log` (`packages/desktop/src/renderer/startup/trace.ts`, switched on through the window bootstrap). A service that is already running keeps the environment it was started with, so the server lines need a fresh service.

## What was found

**The regression was not reproduced.** Five runs of each mode on Beta builds of 0.2.0, 0.3.0, 0.4.0 and this branch (0.4.1), same Mac, same fake home setup, medians with [min–max], ms after launch, "ready" as defined above. The Mac was shared with other sessions, so read differences under about 100 ms as noise.

| mode    | 0.2.0            | 0.3.0            | 0.4.0            | branch           |
| ------- | ---------------- | ---------------- | ---------------- | ---------------- |
| `first` | 2854 [2585–2920] | 2959 [2718–3160] | 2916 [2773–3218] | 2763 [2663–3173] |
| `cold`  | 2544 [2531–2759] | 2614 [2569–2823] | 2651 [2550–2727] | 2618 [2502–2695] |
| `warm`  | 978 [962–981]    | 994 [987–1001]   | 977 [933–1067]   | 941 [934–973]    |

By stage (medians):

| stage                      | 0.2.0 | 0.3.0 | 0.4.0 | branch |
| -------------------------- | ----- | ----- | ----- | ------ |
| cold: `service.ready`      | 2137  | 2198  | 2262  | 2215   |
| cold: `home.mounted`       | 2279  | 2398  | 2441  | 2408   |
| cold: `home` (splash gone) | 2544  | 2614  | 2651  | 2618   |
| warm: `service.ready`      | 563   | 575   | 558   | 533    |
| warm: `home.mounted`       | 703   | 725   | 705   | 675    |
| warm: `home` (splash gone) | 978   | 994   | 977   | 941    |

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
- Nothing else: the one open item of the first version of this page, the slower `upgrade` run, is explained below.

### Upgrading over a running older service

An update leaves the previous version's background service running (it outlives the app on purpose). `serviceRequirement` in `cli-version.ts` says what the new app needs; the probe at boot, `Service.ensure` and the look at the running service (`takeover.ts`) all ask the same `meetsRequirement`, so they cannot disagree.

| channel or mode                     | the registered service must have                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------ |
| release (`Molly`), first connect    | the bundled CLI's version and the privacy-settings fingerprint (`0.4.1+brand-molly.disable-free-models-1`) |
| Beta (shares the release's registration), and every reconnect | any CLI version, but the same fingerprint                                            |
| a reused development server         | nothing: it belongs to whoever started it                                            |

The fingerprint is what a service started without Molly's privacy settings (no free models, Molly's request identity) lacks. Services of 0.4.0 and later register it; an older one registers its bare version, so a Beta or a reconnect no longer adopts it. A Beta that required the exact CLI version would stop the release app's service on every launch (they share the directory name `molly`, so one registration file), which is why a Beta accepts any version with the right settings. The consequence, stated plainly: a Beta attaches to a release service of another CLI version as long as its settings match.

What was wrong: replacing the old service stopped it with SIGTERM (SIGKILL after about 5 s) without asking whether a turn was running in it. Measured before the fix with a stand-in older service that reports one running session: SIGTERM 0.5 s after launch. Now every connect (first or reconnect) goes through `ensureService` (`ensure-service.ts`), which reads the registration and asks the registered service for `/api/info` (it must be the registered pid) and `/api/session/active`:

| the registered service is                                                                                                                                                          | the app                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| absent, unreadable, its process gone, or another process on its port                                                                                                               | goes on: `Service.ensure` starts one or clears the dead registration, as before                        |
| meets the requirement                                                                                                                                                              | adopts it                                                                                              |
| does not meet it (another CLI, or this CLI with other privacy settings; no version counts), no sessions running                                                                    | replaces it                                                                                            |
| does not meet it, sessions running                                                                                                                                                 | **holds**: shows the notice, looks again every 2 s, replaces it once it is idle                        |
| does not meet it, cannot say: the process is alive but did not answer in 3 s, answered `/api/info` with an error, answered `/api/session/active` in a way that is not understood, or its registration points off this machine | holds the same way, with the "isn't answering" wording, until it answers and is idle, or the user restarts it |

A look that fails while the service was busy never releases it: silence from a live process is "cannot say", and only a dead process lets the app go on.

**Two looks guard the stop.** The first waits and shows the hold. The second (`beforeReplace`, a hook of the Promise client's `ensure`) runs right before the client stops the service, so what happens between the first look and the stop (the client's own probe and polling) is not a window for a turn to start; if the service is busy by then, nothing is stopped and the app returns to waiting. A turn that starts in the milliseconds between that second look and the signal is still lost: the service cannot be asked to stop taking turns, and 0.2 to 0.4 services have no endpoint for it. A drain endpoint in a later service would close this.

**Quit and supersede.** From before the first look until the service is known to be idle or gone, a quit leaves the old service alone (with "keep the service running" off, quitting would otherwise stop it), and the wait gives up without replacing anything. Each attempt of the connection machine has its own `AbortSignal`: a window that asks to reconnect aborts the verification of the probed service that is still waiting, so the old attempt cannot stop the service under the new one, and disposing the machine aborts whatever is in flight.

**What the notice says.** It is the kit's `EmptyState` and `Button`, in Russian and English. The title and the text depend on why it waits: the service reported running sessions (with their number) or did not answer at all, and whether its CLI is older, only its privacy settings differ, or it meets the requirement but the client is replacing it anyway after a failed start (then the text does not say the app was updated). The button says "Interrupt and restart", and the line above it says that the running turn will be interrupted. It shows over the splash at start and, since a reconnect can wait too, over a window that is already open (the same component, `surface="app"`). Over the splash its four hex colours in `service-hold.css` follow the splash's own scheme, which is the system's (a dark set, and a light set under `prefers-color-scheme: light`): the splash paints before the shell's tokens are loaded, and the discipline guard does not measure colours. Over an open window the shell's tokens apply and `mode` is the app's resolved theme. Screenshots of both surfaces in both themes: `~/dev/molly-smoke/startup/after`.

**The secret.** While held, the app talks to the old service only for `/api/info` and `/api/session/active`, with the password the old service itself registered (the same file the app has always read), only if the registered address is on this machine (`127.0.0.1`, `localhost`, `[::1]`, and the isolated server's `0.0.0.0`), without following redirects. A registration that points elsewhere is never asked and counts as "cannot say". The old endpoint is never handed to a window, so the new UI never runs against an old API, and a new version never gets access to an old server with different rules: it replaces it, or waits for it.

Limits: the race above; and a hung process that never answers keeps the app on the splash until the user presses the button (before, `Service.ensure` stopped such a service after a few timeouts).

**Recovery of an unresponsive service.** The client stops a registered service that did not answer three requests in a row (a few seconds) and starts another. For the first connect that is unchanged: the service can be busy, but one that cannot answer for that long is treated as hung, and the guard does not apply to it because it cannot answer. A **reconnect** now passes `recoverUnresponsive: false` (a new option of the Promise client's `ensure`): a window reconnects because its connection broke, which is also what a busy service that is slow to answer looks like, and killing it then would end its turn. With the option off the client keeps waiting for the service, still starts a contender that cannot take over while the old process holds the service's lock and port, and rejects when its time runs out; the window can try again. A genuinely hung service is then replaced by the next app start or by the user's restart.

Measured with the stand-in service that reports one running session for 12 s, release build: before the fix `SIGTERM` at 0.5 s after launch; after it, `/api/session/active` every 2 s, the notice shown, `SIGTERM` at 10 s, when the stand-in turned idle, and the new service ready 1.6 s later. With an idle older service (a real 0.4.0 service, 3 runs each) the fix changes nothing measurable: home at 2564 ms before, 2454 ms after (noise). `script/molly-takeover-smoke.ts` runs this against a release build (`--mode busy|idle`; `--same-cli` registers the stand-in with the app's own CLI version and no fingerprint, the same CLI started without the privacy settings).

**Run `upgrade` on a release build.** The bench's `upgrade` mode starts the older app's own CLI with the privacy settings, so on a Beta it measures *adopting* that service (the fingerprint matches), not replacing it. To measure a replacement use a release build (`Molly.app`, `--logs 1`, `--from` an older app). The slower Beta `upgrade` run of the first version of this page (1204 ms against 940 ms) was not real: with 5 runs each, Beta over an older 0.2.0 service reaches home at 1110 ms (0.3.0), 1101 ms (0.4.0) and 1098 ms (this branch), `service.ready` at 701, 695 and 702 ms. A release upgrade is slower by design, about 2.5 s: the old service is stopped, the new one started and the new CLI is executed for the first time.

### Release channel

The release app (`Molly.app`, this branch) opens no DevTools port, so it was measured with `--logs 1`: ready is the `home` mark (home content mounted, splash not yet gone), which is comparable to the `home.mounted` rows above and not to `home`.

| mode   | `home` mark, median [min–max] |
| ------ | ----------------------------- |
| `cold` | 2436 [2369–4907]              |
| `warm` | 675 [665–694]                 |

The one slow cold run (4907 ms) is the first launch of the freshly unpacked bundle, which pays the operating system's first-exec check on the app itself (`main.entry` at 2442 ms instead of 146 ms); the other four cold runs are 2369–2480 ms. A warm start is 0.68 s to a mounted home.

## Reading a slow report

A single sample of a start is mostly the machine. Before believing a number:

- say which launch it was: first after an install, after an update, or a returning start;
- name what else ran (other Electron apps, builds, a Claude session): the numbers above were taken with one real Molly and some other work on the same Mac, and a loaded Mac moves a cold start by seconds;
- measure it with the bench, five of each, and compare medians, not the one run that was slow.
