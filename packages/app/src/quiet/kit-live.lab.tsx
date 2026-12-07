import { createSignal, onCleanup, onMount } from "solid-js"
import { Markdown } from "@opencode/session-ui/markdown"
import {
  Button,
  ComposerFrame,
  createSmoothText,
  Elapsed,
  IconButton,
  Inline,
  LiveLine,
  ProgressHairline,
  Prose,
  Section,
  SettingsPage,
  Shimmer,
  Spinner,
  Stack,
  StepRow,
  Steps,
  TailBox,
  TurnStatus,
  watchIconSwap,
} from "@molly/quiet-kit"
import { ArrowUpIcon, CirclePauseIcon } from "@molly/quiet-kit/icons"
import { Frame } from "./fixture/frame"
import { safetyNav } from "./fixture/settings"

export default {
  title: "Quiet/Kit live turn",
  id: "quiet-kit-live",
  parameters: { layout: "fullscreen" },
}

const column = { "max-width": "var(--qk-transcript)", width: "100%" } as const

// Upstream's composer card as the session dresses it: the frame breathes on its edge.
const card = { border: "1px solid var(--line)", "border-radius": "18px", background: "var(--panel)", padding: "12px" } as const

const field = { width: "100%", border: "0", outline: "0", resize: "none", background: "transparent", color: "var(--text)" } as const

const box = { position: "relative", height: "48px", border: "1px solid var(--line)", "border-radius": "18px" } as const

const lines = [
  { text: "tunnel_controller > restarts the core once", mark: "pass" as const },
  { text: "tunnel_controller > survives 20 network switches", mark: "fail" as const },
]

const started = Date.now()

/** Send that turns into Stop and back on a click: the kit plays the swap of its icon. */
function Swap() {
  const [stopping, setStopping] = createSignal(false)
  let root!: HTMLDivElement

  onMount(() => onCleanup(watchIconSwap(root, '[data-quiet="swapDemo"]')))

  return (
    <div ref={root}>
      <IconButton quiet="swapDemo" label={stopping() ? "Stop" : "Send"} onClick={() => setStopping(!stopping())}>
        {stopping() ? <CirclePauseIcon /> : <ArrowUpIcon />}
      </IconButton>
    </div>
  )
}

const reply = [
  "The crash comes 200 ms after the network changes, while the old core is still closing. ",
  "The controller starts the new one without waiting, and both hold the same socket for a moment.\n\n",
  "```dart\nawait core?.close();\ncore = await Core.start(config);\n```\n\n",
  "| file | change |\n|---|---|\n| lib/vpn/tunnel_controller.dart | waits for close() |\n",
  "| test/vpn/tunnel_test.dart | 20 switches in a row |\n\n",
  "Now the old core is gone before the new one binds, and the twenty switches pass. ",
  "A link that runs long stays readable as it comes: https://example.com/a/very/long/path/that/goes/on/and/on/for/a/while.",
]

/** A reply that streams in bursts, as a provider sends it; the kit reveals it at a reader's pace. Again replays it, Stop ends it. */
function Stream() {
  const [received, setReceived] = createSignal("")
  const [live, setLive] = createSignal(false)
  const shown = createSmoothText(received, live)
  let timer: ReturnType<typeof setInterval> | undefined

  const stop = () => {
    clearInterval(timer)
    setLive(false)
  }

  const start = () => {
    stop()
    setReceived("")
    setLive(true)

    let index = 0

    timer = setInterval(() => {
      if (index >= reply.length) return stop()

      setReceived(received() + reply[index++])
    }, 450)
  }

  onCleanup(stop)

  return (
    <Stack gap={3}>
      <Inline gap={2}>
        <Button quiet="streamAgain" variant="primary" onClick={start}>
          Again
        </Button>
        <Button quiet="streamStop" onClick={stop}>
          Stop
        </Button>
      </Inline>
      <Prose quiet="streamDemo">
        <Markdown text={shown()} cacheKey="lab-stream" streaming={live()} deferUntilReady />
      </Prose>
    </Stack>
  )
}

function Everything() {
  const [open, setOpen] = createSignal(true)
  const [reasoning, setReasoning] = createSignal(false)

  return (
    <SettingsPage
      page="kit-live"
      title="Live turn"
      description="What a turn shows while the agent works: the step in progress, the steps done, a command's last lines, the line over the composer and its running edge."
    >
      <Section title="Spinner and shimmer" description="The spinner turns in 0.9 s; the shimmer crosses a verb in 2 s.">
        <Stack gap={3}>
          <Spinner />
          <Spinner size="sm" />
          <Shimmer>Thinking</Shimmer>
          <Shimmer active={false}>Done</Shimmer>
        </Stack>
      </Section>
      <Section title="The live line" description="The verb, then the target in mono. A new step rises in from below.">
        <div style={column}>
          <Stack gap={3}>
            <LiveLine step="s1" verb="Reading" target="lib/vpn/tunnel_controller.dart" />
            <LiveLine step="thinking" verb="Thinking" expand={{ open: reasoning(), onToggle: () => setReasoning(!reasoning()) }}>
              The crash comes 200 ms after the network changes, while the old core is still closing.
            </LiveLine>
          </Stack>
        </div>
      </Section>
      <Section title="Steps" description="The summary opens the list; the step in progress keeps its spinner and its tail.">
        <div style={column}>
          <Steps summary="Read 2 files · 1 search · 1 edit" open={open()} onToggle={() => setOpen(!open())}>
            <StepRow status="done" verb="Reading" target="lib/vpn/tunnel_controller.dart" />
            <StepRow status="done" verb="Searching" target="“onConnectivityChanged” in lib" note="3" />
            <StepRow status="done" verb="Editing" target="lib/vpn/tunnel_controller.dart" note="+4 −2" />
            <StepRow status="failed" verb="Running" target="dart analyze" note="exit 1" noteTone="del" />
            <StepRow status="running" verb="Running" target="bun test test/vpn" note="148/214">
              <TailBox place="list" lines={lines} meter={{ fraction: 148 / 214, label: "148/214" }} />
            </StepRow>
          </Steps>
        </div>
      </Section>
      <Section title="Tail" description="A test run with a total, one without, and any other command with its seconds.">
        <div style={column}>
          <Stack gap={3}>
            <TailBox lines={lines} meter={{ fraction: 148 / 214, label: "148/214" }} />
            <TailBox lines={lines} meter={{ label: "148" }} />
            <TailBox lines={[{ text: "Compiling molly v0.3.0" }, { text: "Linking the binary" }]} time="12 s" />
          </Stack>
        </div>
      </Section>
      <Section
        title="Smooth text"
        description="A reply that arrives in bursts every 0.45 s comes in a few words at a time, about half a second behind; a code fence and a table row come whole. Stop shows the rest at once."
      >
        <div style={column}>
          <Stream />
        </div>
      </Section>
      <Section title="Over the composer" description="Live with the stop key, then done with the turn's numbers; the composer's edge breathing while a turn runs, and idle.">
        <div style={column}>
          <Stack gap={3}>
            <TurnStatus live action="Running bun test" announce="Working" meta={["148/214", "12 s", "↓ 1.4k"]} stop={{ key: "Esc", label: "stop" }} />
            <TurnStatus live={false} action="Done" announce="Done" meta={["41 s", "↓ 1.8k"]} />
            <div style={box}>
              <ProgressHairline active />
            </div>
            <div style={box}>
              <ProgressHairline active inset="card" />
            </div>
            <ComposerFrame live>
              <form data-component="composer" style={card}>
                <textarea aria-label="Message" placeholder="A turn runs: the edge breathes" style={field} />
              </form>
            </ComposerFrame>
            <ComposerFrame live={false}>
              <form data-component="composer" style={card}>
                <textarea aria-label="Message" placeholder="Idle: click in for the focus line" style={field} />
              </form>
            </ComposerFrame>
            <Elapsed from={started} format={(seconds) => `${seconds} s`} />
            <Swap />
          </Stack>
        </div>
      </Section>
    </SettingsPage>
  )
}

export const LiveTurn = {
  render: () => (
    <Frame screen="settings" page="appearance" topbar={{ type: "title", text: "Settings", suffix: "Kit live turn" }} nav={safetyNav}>
      <Everything />
    </Frame>
  ),
}
