import { AsidePanel, Badge, Button, Card, CardGrid, FootLine, Inline, LinkButton, RecordRow, Section, SettingsPage, Stack, Text, TextArea, TimelineRow } from "@molly/quiet-kit"
import { Frame } from "./fixture/frame"
import { safetyNav } from "./fixture/settings"

// The record row, the timeline row and the card grid of the Quiet kit: what the Memory screen's skills, facts, history and
// proposals are made of. `?globals=theme:dark|light`.

export default {
  title: "Quiet/Kit/Records",
  id: "quiet-kit-records",
  parameters: { layout: "fullscreen" },
}

function Everything() {
  return (
    <SettingsPage page="kit-records" title="Kit records" description="Rows that are read and edited in place, a timeline, and cards that flow into columns.">
      <Section title="Record row" description="A name over a line of text, the usage after it, the actions at the end; an editor opens under it.">
        <RecordRow
          title={
            <>
              <Text mono tone="strong">
                flutter-test-first
              </Text>
              <Badge tone="accent">New</Badge>
            </>
          }
          description="Run the failing test before the fix, then the whole file."
          meta="sota-client · used 14 times"
          actions={
            <>
              <LinkButton>Edit</LinkButton>
              <LinkButton>Pin</LinkButton>
            </>
          }
        />
        <RecordRow
          dim
          title={
            <Text mono tone="muted">
              android-netswitch-race
            </Text>
          }
          description="Rolled back: it stopped matching how the tunnel reconnects."
          meta="used 3 times"
          actions={<LinkButton>Restore</LinkButton>}
        />
        <RecordRow
          title={
            <Text mono tone="strong">
              sing-box-migration
            </Text>
          }
          description="An editor opens under the row, across its full width."
          actions={<LinkButton>Close</LinkButton>}
        >
          <Stack gap={2}>
            <TextArea mono label="Text of the skill" rows={4} value={"---\nname: sing-box-migration\n---\nMove the config in two steps."} onInput={() => {}} />
            <Inline gap={2}>
              <Button variant="primary">Save</Button>
              <Button>Cancel</Button>
            </Inline>
          </Stack>
        </RecordRow>
      </Section>

      <Section title="Rows with their own padding" description="Section gap 1: a list of records sits 4 apart, each row carrying its own 12 above and below." gap={1}>
        <RecordRow title={<Text mono tone="strong">read-tests-before-edit</Text>} description="Read the tests of a file before editing it." meta="sota-client · used 6 times" />
        <RecordRow title={<Text mono tone="strong">dart-format-on-save</Text>} description="Format only the files the change touches." meta="sota-client · used 2 times" />
      </Section>

      <Section title="Foot line" description="The quiet line that closes a block: a summary and its link, a little apart from what it closes.">
        <FootLine>
          <Text size="small">Review model</Text>
          <Text size="small" tone="muted">Haiku 5.5</Text>
          <LinkButton>Change</LinkButton>
        </FootLine>
        <FootLine justify="between">
          <Text size="small" tone="muted">3 snapshots kept, newest before the last bulk approve</Text>
          <LinkButton>Restore a snapshot</LinkButton>
        </FootLine>
      </Section>

      <Section title="Timeline row" description="The time in its own column; a muted line is a reaction; an action sits at the end.">
        <Stack gap={3}>
          <TimelineRow time="12:04">Remembered the skill flutter-test-first</TimelineRow>
          <TimelineRow time="11:58" action={<LinkButton>Undo</LinkButton>}>
            Added a fact to the store sota-client
          </TimelineRow>
          <TimelineRow time="Tue" dim>
            Rolled back android-netswitch-race
          </TimelineRow>
          <TimelineRow action={<LinkButton>Restore</LinkButton>}>Snapshot before the weekly review</TimelineRow>
        </Stack>
      </Section>

      <Section title="Card grid" description="Two cards side by side while each keeps its width; one column when the room is narrow.">
        <CardGrid>
          <Card tone="ask" edge="ring" radius="xl" padding="md">
            <Text tone="strong">Remember a skill</Text>
            <Text as="div" size="small">
              Check the route before restarting the tunnel.
            </Text>
          </Card>
          <Card tone="ask" edge="ring" radius="xl" padding="md">
            <Text tone="strong">Remember a fact</Text>
            <Text as="div" size="small">
              Builds go through fvm.
            </Text>
          </Card>
        </CardGrid>
      </Section>

      <Section title="Aside panel" description="The panel at the right of a page: about 360px, as tall as the page, scrolling inside itself.">
        <Inline>
          <AsidePanel label="History" quiet="labAside">
            <Section title="History" description="From the ledger.">
              <TimelineRow time="12:04">Added skill android-netswitch-race</TimelineRow>
            </Section>
          </AsidePanel>
        </Inline>
      </Section>
    </SettingsPage>
  )
}

export const Records = {
  render: () => (
    <Frame screen="settings" page="appearance" topbar={{ type: "title", text: "Settings", suffix: "Records" }} nav={safetyNav}>
      <Everything />
    </Frame>
  ),
}
