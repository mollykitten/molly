import type { JSX } from "solid-js"
import { SettingsHeadControl } from "@molly/quiet-kit"
import { useLanguage } from "@/runtime/i18n/language"
import { serversNav } from "./fixture/extensions"
import { Frame } from "./fixture/frame"
import { ServerSelect, ServerUnavailable } from "./settings/per-server-view"
import { HostServerRow, QuietServers } from "./settings/servers"

// Settings → Servers on sample machines (no server): every state a row can be in, the empty page, and the server choice the
// per-server pages get. The rows an SSH plugin draws are in App/Dialogs/SSH. `?globals=theme:dark|light;locale:ru`.

export default {
  title: "Quiet/Settings Servers",
  id: "quiet-settings-servers",
  parameters: { layout: "fullscreen" },
}

const add = [{ id: "add", title: "Add SSH server", run: () => {} }]

const servers = [
  { key: "local", name: "This computer" },
  { key: "ssh:build", name: "build-host" },
  { key: "http:gpu", name: "gpu.example.com" },
]

function Page(props: { children: JSX.Element }) {
  const t = useLanguage().t

  return (
    <Frame screen="settings" page="servers" topbar={{ type: "title", text: t("quiet.settings.title"), suffix: t("quiet.settings.nav.servers") }} nav={serversNav}>
      {props.children}
    </Frame>
  )
}

function Local() {
  const t = useLanguage().t

  return (
    <HostServerRow
      name={t("server.thisComputer")}
      status={{ state: "connected", version: "0.4.0" }}
      actions={[]}
      onAction={() => {}}
    />
  )
}

/** Only this computer, on a desktop build that can add a machine. */
export const Empty = {
  render: () => (
    <Page>
      <QuietServers add={add} alone>
        <Local />
      </QuietServers>
    </Page>
  ),
}

export const Connected = {
  render: () => (
    <Page>
      <QuietServers add={add} alone={false}>
        <Local />
        <HostServerRow
          name="build-host"
          label="SSH"
          address="ssh deploy@build.example.com"
          status={{ state: "connected", version: "0.4.0" }}
          actions={["remove"]}
          onAction={() => {}}
        />
        <HostServerRow
          name="gpu.example.com"
          address="https://gpu.example.com:4096"
          status={{ state: "connecting" }}
          actions={["remove"]}
          onAction={() => {}}
        />
      </QuietServers>
    </Page>
  ),
}

export const NeedsSignIn = {
  render: () => (
    <Page>
      <QuietServers add={add} alone={false}>
        <Local />
        <HostServerRow
          name="gpu.example.com"
          address="https://gpu.example.com:4096"
          status={{ state: "signIn" }}
          actions={["signIn", "remove"]}
          onAction={() => {}}
        />
      </QuietServers>
    </Page>
  ),
}

export const Failed = {
  render: () => (
    <Page>
      <QuietServers add={add} alone={false}>
        <Local />
        <HostServerRow
          name="a-machine-with-a-very-long-name-that-has-to-wrap.internal.example.com"
          address="https://a-machine-with-a-very-long-name-that-has-to-wrap.internal.example.com:4096/base/path"
          status={{ state: "failed" }}
          actions={["retry", "remove"]}
          onAction={() => {}}
        />
        <HostServerRow
          name="nas"
          address="http://nas.local:4096"
          status={{ state: "disconnected" }}
          actions={["retry", "remove"]}
          onAction={() => {}}
        />
      </QuietServers>
    </Page>
  ),
}

export const Incompatible = {
  render: () => (
    <Page>
      <QuietServers add={add} alone={false}>
        <Local />
        <HostServerRow
          name="old-build"
          address="http://old-build.local:4096"
          status={{ state: "incompatible" }}
          actions={["retry", "remove"]}
          onAction={() => {}}
        />
      </QuietServers>
    </Page>
  ),
}

/** A web build: nothing contributes "add", so there is no button and no empty state to promise one. */
export const Web = {
  render: () => (
    <Page>
      <QuietServers add={[]} alone>
        <Local />
      </QuietServers>
    </Page>
  ),
}

function Chosen(props: { state: "failed" | "signIn" | "connecting"; open?: boolean }) {
  const t = useLanguage().t

  return (
    <Frame screen="settings" page="providers" topbar={{ type: "title", text: t("quiet.settings.title"), suffix: t("quiet.settings.nav.providers") }} nav={serversNav}>
      <SettingsHeadControl
        control={() => <ServerSelect servers={servers} value="ssh:build" onChange={() => {}} defaultOpen={props.open} />}
      >
        <ServerUnavailable
          title={t("quiet.settings.nav.providers")}
          name="build-host"
          state={props.state}
          signIn={props.state === "signIn"}
          busy={props.state === "connecting"}
          onReconnect={() => {}}
          onOpenServers={() => {}}
        />
      </SettingsHeadControl>
    </Frame>
  )
}

/** A per-server page with its server choice, on a server that cannot be reached. */
export const Unavailable = { render: () => <Chosen state="failed" /> }

export const ServerChoice = { render: () => <Chosen state="signIn" open /> }
