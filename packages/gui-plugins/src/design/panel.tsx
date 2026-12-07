import { createSignal, onCleanup, Show, type Accessor } from "solid-js"
import { Design } from "@molly/plugin-design/rpc"
import { createKeyed, createLatest, usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import { command, parseState, type StageCommand, type StageState } from "./bridge"
import { DesignExport } from "./contract"
import { designModel, exportBoards, exportModel, stageBoard, type ExportChoice } from "./map"
import { QuietDesignPanel } from "./quiet"
import type definition from "./index"

const POLL = 1500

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
        {(current) => <QuietBody session={props.session} url={current().viewerUrl} demo={current().demo} />}
      </Show>
    </div>
  )
}

function Frame(props: { url: string; title: string; ref?: (element: HTMLIFrameElement) => void }) {
  return (
    <iframe
      ref={props.ref}
      class="block min-h-0 w-full flex-1 border-0"
      title={props.title}
      src={props.url}
      // The viewer is another origin (loopback, its own port): it reaches nothing of the app. It keeps its own
      // origin, not an opaque one, because its page calls the viewer server with a same-origin header check.
      sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-modals"
      referrerPolicy="no-referrer"
    />
  )
}

/** Screen 11: the panel's own header, Tweaks and comments around the viewer, which keeps only the stage. */
function QuietBody(props: { session: MountedSession; url: string; demo: boolean }) {
  const ctx = usePlugin<typeof definition>()
  const [stage, setStage] = createSignal<StageState>()
  const [tick, setTick] = createSignal(0)
  let frame: HTMLIFrameElement | undefined

  // The viewer's address with the host switch and the first theme; later theme changes are sent, so the page is not reloaded.
  const address = () => {
    const url = new URL(props.url)
    url.searchParams.set("host", "molly")
    url.searchParams.set("theme", ctx.appearance.mode())

    return url.toString()
  }

  const initial = address()
  const origin = new URL(props.url).origin

  const post = (message: StageCommand) => frame?.contentWindow?.postMessage(command(message), origin)

  const onMessage = (event: MessageEvent) => {
    // Only the viewer in this panel's frame, from the origin of its own server.
    if (!frame || event.source !== frame.contentWindow || event.origin !== origin) return
    const parsed = parseState(event.data)

    if (parsed) setStage(parsed)
  }

  window.addEventListener("message", onMessage)
  onCleanup(() => window.removeEventListener("message", onMessage))

  createKeyed(ctx.appearance.mode, (mode) => post({ type: "theme", mode }))

  const timer = setInterval(() => {
    if (document.visibilityState !== "hidden") setTick((count) => count + 1)
  }, POLL)

  onCleanup(() => clearInterval(timer))

  const none: readonly Design.Thread[] = []

  const threads = createLatest(
    () => ({ server: props.session.server, directory: props.session.directory, tick: tick(), demo: props.demo }),
    (key, signal) =>
      key.demo
        ? Promise.resolve({ items: none })
        : key.server.client.rpc(Design.Definition).comments({}, { location: { directory: key.directory }, signal }),
  )

  const refresh = () => setTick((count) => count + 1)
  const rpc = () => props.session.server.client.rpc(Design.Definition)
  const location = () => ({ location: { directory: props.session.directory } })

  // Export: the server gives the artboards' documents, main renders them and asks where to save.
  const exporter = ctx.use(DesignExport)
  const [choice, setChoice] = createSignal<ExportChoice>({ format: "png", scope: "current", scale: "2", transparent: false })
  const [busy, setBusy] = createSignal(false)

  const failed = (description: string) => ctx.toast.show({ title: ctx.t("export.failed"), description, variant: "error" })

  const run = async () => {
    const live = exporter()

    if (live.status !== "active" || busy()) return
    const current = choice()
    setBusy(true)

    try {
      const plan = await rpc().export(
        {
          boards: exportBoards(current, stageBoard(stage())?.key),
          html: current.format === "html" || current.format === "zip",
        },
        location(),
      )

      if (plan.issues.length > 0) return void failed(plan.issues.slice(0, 3).join(" "))

      const saved = await live.value.save({
        kind: current.format,
        title: plan.title,
        boards: plan.boards,
        viewer: plan.viewer,
        scale: Number(current.scale),
        transparent: current.transparent,
      })

      if (!saved) return
      const desktop = ctx.desktop
      const name = saved.path.split(/[\\/]/).pop() ?? saved.path
      ctx.toast.show({
        title: ctx.t("export.saved"),
        description: saved.errors.length > 0 ? ctx.t("export.errors", { message: saved.errors[0]! }) : name,
        variant: "success",
        actions: desktop
          ? [
              {
                label: desktop.os === "macos" ? ctx.t("export.reveal.finder") : ctx.t("export.reveal"),
                run: () => void desktop.reveal(saved.path),
              },
            ]
          : undefined,
      })
    } catch (error) {
      failed(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const exporting = () =>
    props.demo
      ? { unavailable: ctx.t("share.demo") }
      : exporter().status !== "active"
        ? { unavailable: ctx.t("share.desktop") }
        : exportModel({
            t: ctx.t,
            choice: choice(),
            set: (change) => setChoice((value) => ({ ...value, ...change })),
            busy: busy(),
            run: () => void run(),
          })

  const model = () =>
    designModel({
      t: ctx.t,
      stage: stage(),
      threads: threads.latest?.items ?? [],
      post,
      send: (id) => void rpc().send({ ids: [id] }, location()).then(refresh, refresh),
      remove: (id) => void rpc().remove({ id }, location()).then(refresh, refresh),
      exporting: exporting(),
    })

  return (
    <QuietDesignPanel
      model={model()}
      stage={
        <>
          <Show when={props.demo}>
            <p class="shrink-0 px-3 py-2 text-[12px] font-[440] text-v2-text-text-muted">{ctx.t("demo.notice")}</p>
          </Show>
          <Frame ref={(element) => (frame = element)} url={initial} title={ctx.t("viewer.title")} />
        </>
      }
    />
  )
}
