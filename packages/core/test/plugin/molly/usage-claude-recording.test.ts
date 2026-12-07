import { describe, expect, test } from "bun:test"
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider"
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk"
import { ConvertClaudeStream } from "@opencode/core/plugin/provider/claude-agent/language-model/convert-claude-stream"
import { UsageClaude } from "@molly/plugin-team/usage"
import { Recorder } from "../provider/claude-agent/lib/recorder"
import { TestTools } from "../provider/claude-agent/lib/tools"

// The Claude numbers come from the SDK's own `rate_limit_event`. These tests run real recorded sessions (the ones the
// provider's own tests replay) through the provider's stream converter, then give the step's finish metadata to the
// adapter, so the whole chain from the stream to a meter is checked on what Claude Code really sent, without a live call.

const finishOf = (recording: string): LanguageModelV3StreamPart | undefined => {
  const convert = ConvertClaudeStream.make(TestTools.tools)
  const parts: LanguageModelV3StreamPart[] = []

  for (const line of Recorder.load(recording)) {
    if (line.from !== "claude" || line.message.type === "control_response") continue
    parts.push(...convert(line.message as SDKMessage))
    if (line.message.type === "stream_event" && line.message.event.type === "message_stop") break
  }

  return parts.findLast((part) => part.type === "finish")
}

const recordedRateLimit = (recording: string) => {
  const finish = finishOf(recording)
  const metadata = finish?.type === "finish" ? finish.providerMetadata : undefined

  // The session runner keeps `providerMetadata[<provider id>]` as the step's native data, which is what the plugin reads.
  return (metadata?.["claude-agent"] as { rateLimit?: UsageClaude.SdkRateLimitInfo } | undefined)?.rateLimit
}

describe("a recorded Claude session, from the stream to a meter", () => {
  for (const [recording, resets] of [["tools", 1_792_213_800]] as const) {
    test(`${recording}: the step's finish carries the event, and the adapter reads a five-hour window from it`, () => {
      const info = recordedRateLimit(recording)

      expect(info?.rateLimitType).toBe("five_hour")

      const limits = new UsageClaude.Limits()
      // Three hours before the window starts over.
      const now = (resets - 3 * 3600) * 1000

      expect(limits.update(info!, now)).toBe(true)

      const row = limits.row(now)

      expect(row.state).toBe("ready")
      expect(row.windows).toHaveLength(1)
      expect(row.windows[0]).toMatchObject({ provider: "claude-agent", window: "five_hour", unit: "fraction", used: 0, status: "ok", source: "sdk-stream" })
      expect(row.windows[0]?.resetsAt).toBe(resets * 1000)
    })
  }

  test("controls: an event with a share (5%) becomes a meter", () => {
    const line = Recorder.load("controls").find((item) => item.from === "claude" && item.message.type === "rate_limit_event")

    if (line?.from !== "claude") throw new Error("Expected a recorded rate limit event")

    const limits = new UsageClaude.Limits()

    limits.update(line.message.rate_limit_info, 1_792_820_000_000)
    expect(limits.row(1_792_820_000_000).windows[0]).toMatchObject({ window: "five_hour", used: 0.05, resetsAt: 1_792_833_000_000 })
  })

  test("every recorded rate limit event in the repository is read as a window of the plan", () => {
    const names = new Set<string>()

    for (const recording of ["tools", "controls", "text", "sync", "utility", "websearch", "max-steps"]) {
      for (const line of Recorder.load(recording)) {
        if (line.from !== "claude" || line.message.type !== "rate_limit_event") continue
        const windows = UsageClaude.windowsFromEvent(line.message.rate_limit_info, 1_792_000_000_000)

        expect(windows.length).toBeGreaterThan(0)
        for (const window of windows) {
          names.add(window.window)
          expect(window.used).toBeGreaterThanOrEqual(0)
          expect(window.used).toBeLessThanOrEqual(1)
          expect(window.resetsAt).toBeGreaterThan(1_700_000_000_000)
        }
      }
    }

    expect([...names]).toContain("five_hour")
  })
})
