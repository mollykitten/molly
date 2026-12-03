import { createMemo, Show } from "solid-js"
import { ErrorPage } from "@/shell/errors/error"
import { QuietNotice } from "@/quiet/notice/notice"
import { useLanguage } from "@/runtime/i18n/language"
import { useServer } from "@/runtime/server/current"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { isServerIncompatible } from "@/runtime/server/health-machine"
import { useTabs } from "@/shell/tabs/tabs"
import { isSessionNotFoundError } from "@/runtime/server/errors"
import { ServerUnavailablePanel } from "./server-unavailable-panel"

export function SessionErrorFallback(props: { error: unknown; sessionID?: string; serverKey?: ServerConnection.Key }) {
  const activeServer = useServer()
  const tabs = useTabs()

  const closeSession = () => {
    if (!props.sessionID) return
    tabs.removeSessionTab({ server: activeServer.key, sessionId: props.sessionID })
  }

  return (
    <Show
      when={!isServerIncompatible(activeServer.health)}
      fallback={<ServerUnavailablePanel reason="incompatible" onClose={props.sessionID ? closeSession : undefined} />}
    >
      <Show
        when={props.sessionID && isSessionNotFoundError(props.error, props.sessionID) ? props.sessionID : undefined}
        fallback={<ErrorPage error={props.error} inline />}
      >
        {(sessionID) => (
          <SessionNotFoundPanel sessionID={sessionID()} serverKey={props.serverKey ?? activeServer.key} />
        )}
      </Show>
    </Show>
  )
}

export function SessionNotFoundPanel(props: { sessionID: string; serverKey: ServerConnection.Key }) {
  const language = useLanguage()
  const server = useServers()
  const tabs = useTabs()

  const displayServer = createMemo(() => {
    const conn = server.list.find((item) => ServerConnection.key(item) === props.serverKey)

    return conn ? server.label(conn) : props.serverKey
  })

  return (
    <QuietNotice
      state="session-not-found"
      title={language.t("quiet.session.notFound.title")}
      body={language.t("quiet.session.notFound.body", { id: props.sessionID, server: displayServer() })}
      actions={[
        {
          label: language.t("quiet.server.closeTab"),
          kind: "primary",
          onSelect: () => tabs.removeSessionTab({ server: props.serverKey, sessionId: props.sessionID }),
        },
      ]}
    />
  )
}
