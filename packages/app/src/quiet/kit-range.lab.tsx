import { createSignal, For } from "solid-js"
import { Frame } from "./fixture/frame"
import { safetyNav } from "./fixture/settings"
import { ColorField, Inline, Mono, Row, Section, SettingsPage, Slider, Stack, Swatch, Text } from "@opencode/quiet-kit"

// The slider, the color field and the swatch of the Quiet kit: the native range and color picker in the kit's look.
// `?globals=theme:dark|light`.

export default {
  title: "Quiet/Kit/Range",
  id: "quiet-kit-range",
  parameters: { layout: "fullscreen" },
}

const presets = [
  { name: "Mint", color: "#9FE3C1" },
  { name: "Peach", color: "#F2B6A0" },
  { name: "Periwinkle", color: "#B7B9F5" },
  { name: "Butter", color: "#F5D98B" },
]

function Everything() {
  const [level, setLevel] = createSignal(0.45)
  const [density, setDensity] = createSignal(12)
  const [accent, setAccent] = createSignal("#9FE3C1")
  const preset = () => presets.find((item) => item.color.toLowerCase() === accent().toLowerCase())

  return (
    <SettingsPage page="kit-range" title="Kit range" description="A slider, a color field and the swatches a color is chosen among.">
      <Section title="Slider" description="The native range, filled with the accent up to the thumb. Arrow keys, Home and End move it.">
        <Stack gap={3}>
          <Stack gap={1}>
            <Inline justify="between" align="baseline" gap={3}>
              <label for="lab-level">
                <Text>Density</Text>
              </label>
              <Mono tone="muted">{`${Math.round(level() * 100)}%`}</Mono>
            </Inline>
            <Slider id="lab-level" label="Density" max={1} step={0.05} value={level()} valueText={`${Math.round(level() * 100)}%`} onInput={setLevel} />
          </Stack>
          <Stack gap={1}>
            <Inline justify="between" align="baseline" gap={3}>
              <Text>Steps (0 to 40)</Text>
              <Mono tone="muted">{density()}</Mono>
            </Inline>
            <Slider label="Steps" max={40} step={1} value={density()} onInput={setDensity} />
          </Stack>
          <Stack gap={1}>
            <Text tone="muted">Disabled</Text>
            <Slider label="Disabled" max={1} step={0.05} value={0.3} disabled onInput={() => {}} />
          </Stack>
        </Stack>
      </Section>

      <Section title="Swatches and color field" description="The ring marks the color in use: a preset, or the one the picker made.">
        <Row title="Accent" description="Four presets and a custom color.">
          <Inline gap={1} role="group" aria-label="Accent">
            <For each={presets}>{(item) => <Swatch color={item.color} label={item.name} pressed={preset()?.name === item.name} onClick={() => setAccent(item.color)} />}</For>
            <ColorField label="Custom color" selected={!preset()} value={accent().toLowerCase()} onInput={(value) => setAccent(value.toUpperCase())} />
            <Mono tone="muted">{accent()}</Mono>
          </Inline>
        </Row>
        <Row title="Disabled" description="Neither answers.">
          <Inline gap={1}>
            <Swatch color="#9FE3C1" label="Mint" disabled />
            <ColorField label="Custom color" value="#9fe3c1" disabled onInput={() => {}} />
          </Inline>
        </Row>
      </Section>
    </SettingsPage>
  )
}

export const Range = {
  render: () => (
    <Frame screen="settings" page="appearance" topbar={{ type: "title", text: "Settings", suffix: "Range" }} nav={safetyNav}>
      <Everything />
    </Frame>
  ),
}
