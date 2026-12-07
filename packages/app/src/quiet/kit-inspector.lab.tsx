import { Frame } from "./fixture/frame"
import { InspectorPanel, Meter, RowButton, Section, SettingsPage, Stack, StatusDot, Text } from "@opencode/quiet-kit"

// The pieces of the session inspector that no other screen has: the panel (340 wide, a column of sections), the meter, and a
// row that is one button. `?globals=theme:dark|light`.

export default {
  title: "Quiet/Kit/Inspector",
  id: "quiet-kit-inspector",
  parameters: { layout: "fullscreen" },
}

const row = (name: string, state: string, tone: "active" | "waiting" | "failed" | "muted", meta?: string) => (
  <RowButton
    marked
    title={
      <>
        <StatusDot tone={tone} />
        <Text tone="strong" clip>
          {name}
        </Text>
      </>
    }
    end={<Text tone="muted">{state}</Text>}
    meta={
      meta ? (
        <Text mono tone="muted">
          {meta}
        </Text>
      ) : undefined
    }
  />
)

export const Panel = {
  render: () => (
    <Frame
      screen="focus"
      topbar={{ type: "title", text: "Kit inspector" }}
      nav={{ type: "rail" }}
      aside={
        <InspectorPanel label="Kit inspector" quiet="inspector">
          <Section
            title="Row buttons"
            aside={
              <Text mono tone="muted">
                4
              </Text>
            }
          >
            <Stack gap={3}>
              {row("android-checks", "Working", "active", "molly/android-checks")}
              {row("release-notes", "Waiting for you", "waiting")}
              {row("migrate-core", "Failed", "failed", "molly/migrate-core")}
              <RowButton
                disabled
                title={<Text tone="strong">Nothing to open</Text>}
                end={<Text tone="muted">Idle</Text>}
              />
            </Stack>
          </Section>
          <Meter quiet="meter" percent={32} left="64k of 200k" right="$0.47" />
        </InspectorPanel>
      }
    >
      <SettingsPage
        page="kit-inspector"
        title="Kit inspector"
        description="The panel keeps its width and scrolls inside; its meter sits at its foot."
      >
        <Section title="Meter">
          <Stack gap={3}>
            <Meter percent={0} left="Empty" right="0%" />
            <Meter percent={45} left="64k of 200k" right="$0.47" />
            <Meter percent={100} left="Full" right="100%" />
          </Stack>
        </Section>
      </SettingsPage>
    </Frame>
  ),
}
