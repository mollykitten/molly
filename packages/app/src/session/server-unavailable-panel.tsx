import { useDialog } from "@opencode/ui/context/dialog"
import { useLanguage } from "@/runtime/i18n/language"
import { useServer } from "@/runtime/server/current"
import { selectServerVersion } from "@/runtime/server/health-machine"
import { type ServerConnection, useServers } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { useSettingsSurface } from "@/settings/surface"
import { QuietNotice, type QuietNoticeAction } from "@/quiet/notice/notice"

/** The server cannot be used: it does not answer, or it speaks a version this Molly cannot. */
export function ServerUnavailablePanel(props: { reason: "incompatible" | "unreachable"; onClose?: () => void }) {
  const language = useLanguage()
  const server = useServer()
  const servers = useServers()
  const global = useGlobal()
  const settings = useSettingsSurface()

  const actions = (): QuietNoticeAction[] => [
    { label: language.t("quiet.server.retry"), kind: "primary", onSelect: () => void global.servers.retry() },
    { label: language.t("quiet.server.settings"), onSelect: () => settings.openServers(server.key) },
    ...(props.onClose
      ? [{ label: language.t("quiet.server.closeTab"), kind: "text" as const, onSelect: () => props.onClose?.() }]
      : []),
  ]

  return (
    <QuietNotice
      state={props.reason}
      title={language.t(
        props.reason === "incompatible" ? "quiet.server.incompatible.title" : "quiet.server.unreachable.title",
      )}
      body={
        props.reason === "incompatible"
          ? language.t("quiet.server.incompatible.body", {
              server: servers.label(server.conn),
              version: selectServerVersion(server.health) ?? "1",
            })
          : language.t("quiet.server.unreachable.body", { server: servers.label(server.conn) })
      }
      actions={actions()}
    />
  )
}

/**
 * Shown instead of a session or draft while its server rejects our credentials. Signing in again goes through the same
 * flows as Home: the edit dialog for an HTTP server, the plugin's connect for a contributed one.
 */
export function ServerSignedOutPanel(props: { conn: ServerConnection.Any }) {
  const language = useLanguage()
  const servers = useServers()
  const dialog = useDialog()

  const signIn = () => {
    const conn = props.conn

    if (conn.type === "plugin") {
      void conn.connect?.()

      return
    }

    if (conn.type !== "http") return
    void import("@/servers/connect/dialog").then(({ DialogServer }) =>
      dialog.show(() => <DialogServer mode="edit" server={conn} />),
    )
  }

  const canSignIn = () => props.conn.type === "http" || (props.conn.type === "plugin" && !!props.conn.connect)

  return (
    <QuietNotice
      state="signed-out"
      title={language.t("quiet.server.signedOut.title")}
      body={language.t("quiet.server.signedOut.body", { server: servers.label(props.conn) })}
      actions={canSignIn() ? [{ label: language.t("quiet.server.signIn"), kind: "primary", onSelect: signIn }] : []}
    />
  )
}
