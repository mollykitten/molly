import { createSignal, Show, type Accessor } from "solid-js"
import { Design } from "@opencode/plugin-design/rpc"
import { createLatest, usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import type definition from "./index"

/** The viewer of the canvas the agent draws on, framed from the server plugin's loopback page. */
export default function DesignView(props: { session: MountedSession; version: Accessor<number> }) {
  const ctx = usePlugin<typeof definition>()
  const [retries, setRetries] = createSignal(0)

  // Asks the server where the viewer is: again for another session, after the agent started a canvas, or on retry.
  const state = createLatest(
    () => ({ server: props.session.server, directory: props.session.directory, version: props.version(), retries: retries() }),
    (key, signal) =>
      key.server.client.rpc(Design.Definition).state({}, { location: { directory: key.directory }, signal }),
  )

  return (
    <div class="flex h-full min-h-0 flex-col bg-v2-background-bg-base" data-component="design-panel">
      <Show
        when={state.latest}
        fallback={
          <div class="flex size-full flex-col items-center justify-center gap-2 p-6 text-center">
            <Show
              when={state.error}
              fallback={
                <p class="text-[13px] font-[440] text-v2-text-text-muted">{ctx.t("loading.title")}</p>
              }
            >
              <h2 class="text-[13px] font-[530] text-v2-text-text-base">{ctx.t("error.title")}</h2>
              <p class="max-w-[360px] text-[13px] font-[440] text-v2-text-text-muted">{ctx.t("error.description")}</p>
              <Button size="small" variant="neutral" class="mt-3" onClick={() => setRetries((count) => count + 1)}>
                {ctx.t("error.retry")}
              </Button>
            </Show>
          </div>
        }
      >
        {(current) => (
          <>
            <Show when={current().demo}>
              <p class="shrink-0 px-3 py-2 text-[12px] font-[440] text-v2-text-text-muted">{ctx.t("demo.notice")}</p>
            </Show>
            <iframe
              class="block min-h-0 w-full flex-1 border-0"
              title={ctx.t("viewer.title")}
              src={current().viewerUrl}
              // The viewer is another origin (loopback, its own port): it reaches nothing of the app. It keeps its own
              // origin, not an opaque one, because its page calls the viewer server with a same-origin header check.
              sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-modals"
              referrerPolicy="no-referrer"
            />
          </>
        )}
      </Show>
    </div>
  )
}
