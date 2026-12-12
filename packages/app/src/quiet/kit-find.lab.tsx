import { createSignal, type JSX } from "solid-js"
import { FindBar, Section, SettingsPage } from "@molly/quiet-kit"
import { Frame } from "./fixture/frame"
import { safetyNav } from "./fixture/settings"

// The find bar over the conversation (`FindBar` of the kit), in each state it has: a count, no match, the history still loading, the
// history that failed, and a narrow column. Each bar floats at the top end of its own box, as it floats over the page of a session.
// `?globals=theme:dark|light` picks the scheme.

export default {
  title: "Quiet/Kit find",
  id: "quiet-kit-find",
  parameters: { layout: "fullscreen" },
}

type Note = Parameters<typeof FindBar>[0]["note"]

/** A box that stands for the page: the bar is positioned against it. */
function Page(props: { width?: string; children: JSX.Element }) {
  return (
    <div
      data-quiet="findPage"
      style={{ position: "relative", "min-height": "112px", width: props.width ?? "100%", border: "1px dashed var(--dash)", "border-radius": "10px" }}
    >
      {props.children}
    </div>
  )
}

function Bar(props: { text?: string; status: string; unsure?: boolean; stepsOff?: boolean; note?: Note }) {
  const [value, setValue] = createSignal(props.text ?? "")

  return (
    <FindBar
      quiet="findBar"
      label="Find in session"
      placeholder="Find"
      value={value()}
      onInput={setValue}
      status={props.status}
      unsure={props.unsure}
      stepsOff={props.stepsOff}
      previousLabel="Previous match"
      nextLabel="Next match"
      closeLabel="Close find"
      onPrevious={() => {}}
      onNext={() => {}}
      onClose={() => {}}
      note={props.note}
    />
  )
}

function Everything() {
  return (
    <SettingsPage page="appearance" title="Find bar">
      <Section title="Count" description="A query with matches: the current one and how many there are.">
        <Page>
          <Bar text="tunnel" status="3 of 12" />
        </Page>
      </Section>

      <Section title="Empty" description="Nothing typed yet: no count, and the arrows are off.">
        <Page>
          <Bar status="" stepsOff />
        </Page>
      </Section>

      <Section title="No matches" description="The text is not in what is on screen.">
        <Page>
          <Bar text="zebra" status="No matches" stepsOff />
        </Page>
      </Section>

      <Section title="Loading history" description="The first query loads the earlier messages: what is loaded is searched, and the count may still grow.">
        <Page>
          <Bar text="tunnel" status="3 of 12+" unsure note={{ kind: "loading", text: "Loading earlier messages…" }} />
        </Page>
      </Section>

      <Section title="History failed" description="The load failed: what was found stays, and the person may try again.">
        <Page>
          <Bar
            text="tunnel"
            status="3 of 12+"
            unsure
            note={{ kind: "error", text: "Couldn't load earlier messages", retryLabel: "Try again", onRetry: () => {} }}
          />
        </Page>
      </Section>

      <Section title="Narrow column" description="Beside a wide panel the column is narrow: the bar takes the room there is.">
        <Page width="320px">
          <Bar text="tunnel" status="3 of 12" />
        </Page>
      </Section>
    </SettingsPage>
  )
}

export const Find = {
  render: () => (
    <Frame screen="settings" page="appearance" topbar={{ type: "title", text: "Settings", suffix: "Find bar" }} nav={safetyNav}>
      <Everything />
    </Frame>
  ),
}
