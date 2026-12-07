import { createSignal, type JSX } from "solid-js"
import { DialogLabRuntime, LAB_DIRECTORY } from "@/lab/dialog-runtime"
import { QuietNotice, QuietNoticeScreen } from "./notice/notice"
import { QuietFirstRunView, type FirstRunModel } from "./firstrun/first-run"
import { INITIAL_FIRST_RUN, type FirstRunState } from "./firstrun/machine"
import { crashReport } from "./notice/report"
import { HomeLab } from "./shell.lab"
import { homeNav } from "./fixture/mockup"
import { Bare, Frame } from "./fixture/frame"
import { LocationProvider } from "@/workspaces/location"
import { useLanguage } from "@/runtime/i18n/language"
import { PlatformProvider, usePlatform } from "@/runtime/platform/platform"
import { SettingsAbout } from "@/settings/about/about"
import "@/settings/settings.css"

// The states a user can land in that no mockup draws: crashes, an unreachable server, an empty first start, nothing
// connected, narrow windows. Same Quiet tokens and components as the screens, on fixtures; `?globals=theme:dark|light`
// picks the scheme. The fidelity suite renders these at 1440 and at 420 wide (quiet-fidelity/notices.mjs).

export default {
  title: "Quiet/Notices",
  id: "quiet-notices",
  parameters: { layout: "fullscreen" },
}

// A report as the app builds it: the sample error carries a token, an e-mail and a home folder, which are removed.
const sampleError = [
  "TypeError: Cannot read properties of undefined (reading 'id')",
  "    at SessionRoute (/Users/alina/dev/molly/packages/app/src/session/route.tsx:88:21)",
  "    at fetch (https://alina:s3cret@sync.example.com/v1?token=Zk39sj2Hs8dLq1)",
  "Authorization: Bearer abcDEF123456789xyz for alina@example.com",
].join("\n")

const report = crashReport({
  error: sampleError,
  version: "0.4.0",
  platform: "desktop",
  os: "macos",
  address: "app://molly/server/sidecar/session/ses_1?code=123456",
})

function Crash(props: { startup?: boolean; status?: number }) {
  const language = useLanguage()
  const [copied, setCopied] = createSignal(false)

  return (
    <Bare>
      <QuietNoticeScreen>
        <QuietNotice
          state={props.startup ? "startup" : "crash"}
          title={language.t(props.startup ? "quiet.error.startup.title" : "quiet.error.title")}
          body={
            props.startup
              ? language.t("quiet.error.startup.body")
              : props.status
                ? language.t("quiet.error.status.body", { status: props.status })
                : language.t("quiet.error.body")
          }
          actions={[
            { label: language.t("quiet.error.restart"), kind: "primary", onSelect() {} },
            {
              label: language.t(copied() ? "quiet.error.copied" : "quiet.error.copy"),
              onSelect: () => setCopied(true),
            },
            { label: language.t("quiet.error.exportLogs"), kind: "text", onSelect() {} },
          ]}
          footnote={language.t("quiet.error.version", { version: "0.4.0" })}
          details={{
            label: language.t("quiet.error.details"),
            note: language.t("quiet.error.redacted"),
            text: report,
          }}
        />
      </QuietNoticeScreen>
    </Bare>
  )
}

function InShell(props: { children: JSX.Element }) {
  return (
    <DialogLabRuntime>
      <Frame screen="home" topbar={{ type: "label", text: "molly" }} nav={homeNav}>
        {props.children}
      </Frame>
    </DialogLabRuntime>
  )
}

export const CrashPage = { render: () => <Crash /> }

export const CrashStatus = { render: () => <Crash status={502} /> }

export const StartupFailed = { render: () => <Crash startup /> }

type Key = Parameters<ReturnType<typeof useLanguage>["t"]>[0]

// A notice on its dictionary keys, so the Lab shows the words the app does.
function Notice(props: {
  state: string
  title: Key
  body: Key
  params?: Record<string, string | number>
  actions: Array<[Key, "primary" | "secondary" | "text"]>
}) {
  const language = useLanguage()

  return (
    <InShell>
      <QuietNotice
        state={props.state}
        title={language.t(props.title)}
        body={language.t(props.body, props.params)}
        actions={props.actions.map(([key, kind]) => ({ label: language.t(key), kind, onSelect() {} }))}
      />
    </InShell>
  )
}

const unavailable: Array<[Key, "primary" | "secondary" | "text"]> = [
  ["quiet.server.retry", "primary"],
  ["quiet.server.settings", "secondary"],
  ["quiet.server.closeTab", "text"],
]

export const ServerUnreachable = {
  render: () => (
    <Notice
      state="unreachable"
      title="quiet.server.unreachable.title"
      body="quiet.server.unreachable.body"
      params={{ server: "devbox" }}
      actions={unavailable}
    />
  ),
}

export const ServerIncompatible = {
  render: () => (
    <Notice
      state="incompatible"
      title="quiet.server.incompatible.title"
      body="quiet.server.incompatible.body"
      params={{ server: "devbox", version: "0.3.1" }}
      actions={unavailable}
    />
  ),
}

export const SignedOut = {
  render: () => (
    <Notice
      state="signed-out"
      title="quiet.server.signedOut.title"
      body="quiet.server.signedOut.body"
      params={{ server: "devbox" }}
      actions={[["quiet.server.signIn", "primary"]]}
    />
  ),
}

export const SessionNotFound = {
  render: () => (
    <Notice
      state="session-not-found"
      title="quiet.session.notFound.title"
      body="quiet.session.notFound.body"
      params={{ id: "ses_01HZX", server: "devbox" }}
      actions={[["quiet.server.closeTab", "primary"]]}
    />
  ),
}

export const RouteNotFound = {
  render: () => (
    <Notice
      state="not-found"
      title="quiet.route.notFound.title"
      body="quiet.route.notFound.body"
      actions={[["quiet.route.home", "primary"]]}
    />
  ),
}

function firstRunModel(state: FirstRunState, door: FirstRunModel["door"] = "ready"): FirstRunModel {
  return {
    state,
    door,
    canClone: true,
    open() {},
    openClone() {},
    closeClone() {},
    setUrl() {},
    chooseParent() {},
    submit() {},
  }
}

function FirstRun(props: { state: FirstRunState; door?: FirstRunModel["door"] }) {
  return (
    <InShell>
      <QuietFirstRunView model={firstRunModel(props.state, props.door)} />
    </InShell>
  )
}

export const FirstRunChoice = { render: () => <FirstRun state={INITIAL_FIRST_RUN} /> }

export const FirstRunCloneForm = {
  render: () => (
    <FirstRun state={{ status: "form", url: "https://github.com/mollykitten/molly.git", parent: "~/dev" }} />
  ),
}

export const FirstRunCloneFailed = {
  render: () => (
    <FirstRun
      state={{
        status: "form",
        url: "https://github.com/mollykitten/nope.git",
        parent: "~/dev",
        error: "Git couldn't clone it: repository not found.",
      }}
    />
  ),
}

export const NoModel = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="home"
          topbar={{ type: "label", text: "molly" }}
          nav={{ type: "groups", groups: [{ key: "website", name: "website", kind: "project", sessions: [] }] }}
        >
          <HomeLab noModel directory="/Users/alex/work/website" status={["Molly 0.4.0", "0 models"]} />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// The same Quiet home as it is at 420px: open the navigation with its button in the top bar.
export const NarrowHome = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame screen="home" topbar={{ type: "label", text: "molly" }} nav={homeNav}>
          <HomeLab />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// Settings → About: Molly's name, the version, and the one line that credits OpenCode and opens its license. The packaged
// app passes its own version (`OPENCODE_VERSION`, else the package's); "development" is only for a build with none.
function AboutWithVersion() {
  const platform = usePlatform()

  return (
    <PlatformProvider value={{ ...platform, version: "0.4.0" }}>
      <QuietNoticeScreen>
        <div class="settings-about" style={{ display: "flex", "flex-direction": "column", flex: "1", "min-height": "0", "overflow-y": "auto" }}>
          <SettingsAbout active />
        </div>
      </QuietNoticeScreen>
    </PlatformProvider>
  )
}

export const About = {
  render: () => (
    <DialogLabRuntime>
      <Bare>
        <AboutWithVersion />
      </Bare>
    </DialogLabRuntime>
  ),
}
