import { QuietHome } from "@/new-session/quiet/home"
import { useLanguage } from "@/runtime/i18n/language"
import { serversNav } from "./fixture/extensions"
import { Frame } from "./fixture/frame"
import { homeNav } from "./fixture/mockup"
import { SandboxConsentNotice, type SandboxConsentNoticeProps } from "./sandbox-consent/notice"
import { QuietSandboxSection, type SandboxServerRow } from "./sandbox-consent/section"
import { HostServerRow, QuietServers } from "./settings/servers"

// Running commands on a server with no sandbox: the question above the composer and the block on Settings → Servers, on
// sample machines (no server). `?globals=theme:dark|light;locale:ru`.

export default {
  title: "Quiet/Sandbox consent",
  id: "quiet-sandbox-consent",
  parameters: { layout: "fullscreen" },
}

// On the start screen, where the question takes the composer's column. The composer is not this story's subject.
const notice = (over: Partial<SandboxConsentNoticeProps> = {}) => (
  <Frame screen="home" topbar={{ type: "label", text: "molly" }} nav={homeNav}>
    <QuietHome
      notice={<SandboxConsentNotice name="build-host" busy={false} onAllow={() => {}} onDismiss={() => {}} {...over} />}
      composer={<div />}
      quickActions={[]}
      status={[]}
    />
  </Frame>
)

export const Notice = { render: () => notice() }

export const NoticeSaving = { render: () => notice({ busy: true }) }

export const NoticeRefused = { render: () => notice({ error: "config.json is not valid JSON. Fix or remove it." }) }

const row = (
  over: Partial<SandboxServerRow> & Pick<SandboxServerRow, "key" | "name" | "consent">,
): SandboxServerRow => ({
  busy: false,
  allow: () => {},
  withdraw: () => {},
  ...over,
})

function Servers(props: { rows: readonly SandboxServerRow[] }) {
  const t = useLanguage().t

  return (
    <Frame
      screen="settings"
      page="servers"
      topbar={{ type: "title", text: t("quiet.settings.title"), suffix: t("quiet.settings.nav.servers") }}
      nav={serversNav}
    >
      <QuietServers add={[]} alone={false} sandbox={<QuietSandboxSection servers={props.rows} />}>
        <HostServerRow
          name="build-host"
          label="SSH"
          status={{ state: "connected", version: "0.4.0" }}
          actions={["remove"]}
          onAction={() => {}}
        />
      </QuietServers>
    </Frame>
  )
}

export const Blocked = {
  render: () => <Servers rows={[row({ key: "ssh:build", name: "build-host", consent: "ask" })]} />,
}

export const AllowedAndRefused = {
  render: () => (
    <Servers
      rows={[
        row({ key: "ssh:build", name: "build-host", consent: "allowed" }),
        row({
          key: "http:gpu",
          name: "a-machine-with-a-very-long-name-that-has-to-wrap.internal.example.com",
          consent: "ask",
          error: "config.json is not valid JSON. Fix or remove it.",
        }),
      ]}
    />
  ),
}
