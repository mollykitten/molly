import { For } from "solid-js"
import { ApprovalRequestCard, type ApprovalRequest } from "./approval-card"

const docs = `### Overview
The one card for every decision: permissions, the sandbox, the classifier, learning, the judge and the brain's own
questions (screen 12 of the Quiet design). Same anatomy and the same button order everywhere; a card that waits has a
thin ring in the accent color. A risky action puts Deny first.

### API
Pass an ApprovalRequest; the card picks the kind line, subject, reason and actions, and reports the decision id.`

const requests: readonly { label: string; request: ApprovalRequest }[] = [
  {
    label: "permission · shell",
    request: {
      type: "command",
      command: "flutter test test/vpn/",
      scope: "flutter test",
      source: "build · sandbox on",
      sandbox: true,
    },
  },
  {
    label: "sandbox · escape",
    request: {
      type: "sandbox-escape",
      command: "git push -u origin fix/tunnel-netswitch",
      agentReason: "git config is write-protected inside the sandbox.",
      source: "build · sandbox_escape",
    },
  },
  {
    label: "classifier · ask",
    request: {
      type: "risky",
      command: "git push --force origin fix/tunnel-netswitch",
      reason: "Force-push rewrites history on a branch others may use.",
      source: "build · classifier",
    },
  },
  {
    label: "learn · candidate",
    request: {
      type: "learn",
      name: "android-netswitch-race",
      summary: "On a network change, wait for the old core to close first, then start the new one.",
      from: "Tunnel drops on network switch",
      editable: true,
    },
  },
  {
    label: "judge · needs the user",
    request: {
      type: "judge",
      reason: "Only the repository checks ran. Not independently verified.",
      checks: [
        { name: "types", state: "done", text: "passed" },
        { name: "flutter test", state: "done", text: "46 passed" },
        { name: "No reviewer model answered.", state: "warning" },
      ],
    },
  },
  {
    label: "routing · escalate",
    request: {
      type: "escalate",
      model: "anthropic/claude-opus-5-5",
      from: "openrouter/google/gemini-flash",
      reason: "The checks sent this work back 2 times in a row. It costs more per turn.",
      source: "routing",
    },
  },
  {
    label: "routing · spend cap",
    request: {
      type: "spend-cap",
      scope: "session",
      text: "$2.03 of $2 this session",
      reason: "New model calls in this session stop until you raise the cap. Background work stays stopped.",
      source: "routing · session",
    },
  },
  {
    label: "brain · cannot decide",
    request: {
      type: "brain",
      question: "Drop the old config format now, or keep it for one more release?",
      context: "The advisor said keep it. The tests say it is safe to drop. I cannot decide between them.",
      source: "build · Opus 5.5",
      answers: ["Keep the old format", "Drop it now"],
    },
  },
]

export default {
  title: "UI/ApprovalCard",
  id: "ui-approval-card",
  component: ApprovalRequestCard,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: docs } } },
  render: () => (
    <div style={{ display: "grid", "grid-template-columns": "repeat(auto-fit, minmax(340px, 1fr))", gap: "28px 24px", padding: "24px", zoom: "var(--lab-zoom, 1)" }}>
      <For each={requests}>
        {(item) => (
          <div>
            <div
              style={{
                "font-family": "var(--font-family-mono)",
                "font-size": "11.5px",
                color: "var(--v2-text-text-muted)",
                padding: "0 2px 8px",
              }}
            >
              {item.label}
            </div>
            <ApprovalRequestCard request={item.request} onDecide={() => undefined} />
          </div>
        )}
      </For>
    </div>
  ),
}
