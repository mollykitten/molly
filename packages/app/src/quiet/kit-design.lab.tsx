import { Button, CommentItem, Inline, LinkButton, Pin, Section, SettingsPage, Stack, Text, Workbench } from "@molly/quiet-kit"
import { Frame } from "./fixture/frame"
import { sessionNav } from "./fixture/mockup"

// The pieces of the Design panel: the workbench (a header, a stage, a column of sections), the pin, and a comment in its three
// states. `?globals=theme:dark|light`. The panel itself, on the mockup's content, is `quiet-shell--design`.

export default {
  title: "Quiet/Kit/Design",
  id: "quiet-kit-design",
  parameters: { layout: "fullscreen" },
}

export const Pieces = {
  render: () => (
    <Frame screen="focus" topbar={{ type: "title", text: "Kit design" }} nav={sessionNav}>
      <SettingsPage page="kit-design" title="Kit design" description="A comment on the canvas, in the three states it goes through.">
        <Section title="Pin">
          <Inline gap={3}>
            <Pin>1</Pin>
            <Pin>12</Pin>
          </Inline>
        </Section>
        <Section title="Comment" gap={3}>
          <Stack gap={4}>
            <CommentItem
              pin={1}
              meta="You, 12:04"
              status="open"
              statusLabel="Not sent"
              actions={
                <>
                  <Button variant="primary">Send to agent</Button>
                  <LinkButton plain tone="muted">
                    Delete
                  </LinkButton>
                </>
              }
            >
              Make the headline smaller on mobile.
            </CommentItem>
            <CommentItem pin={2} meta="You, 11:58" status="sent" statusLabel="Sent">
              Move the second button under the first one.
            </CommentItem>
            <CommentItem pin={3} meta="You, 11:52" status="resolved" statusLabel="Resolved" reply="Agent: raised the contrast to 4.6:1.">
              Second button is too faint.
            </CommentItem>
          </Stack>
        </Section>
      </SettingsPage>
    </Frame>
  ),
}

export const Bench = {
  render: () => (
    <Frame
      screen="focus"
      topbar={{ type: "title", text: "Kit design" }}
      nav={sessionNav}
      aside={
        <Workbench
          card
          padded
          label="Kit workbench"
          quiet="workbench"
          head={<Text size="small" tone="strong">Workbench</Text>}
          actions={<Button variant="ghost">Share</Button>}
          stage={
            <Text size="small" tone="muted">
              The stage: the work is drawn here.
            </Text>
          }
          side={
            <Section title="Column" gap={3}>
              <Text as="p" size="small" tone="muted">
                A column of sections; it keeps its width and scrolls inside.
              </Text>
            </Section>
          }
        />
      }
    >
      <SettingsPage page="kit-design-bench" title="Kit workbench" description="The workbench in a split, beside the conversation." />
    </Frame>
  ),
}
