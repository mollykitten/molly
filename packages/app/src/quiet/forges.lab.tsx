import { Frame } from "./fixture/frame"
import { forgesNav } from "./fixture/extensions"
import { QuietForges, type ForgesActions } from "./settings/forges"
import { checkKey, forgeLines, type Check } from "./settings/forges-view"

// Settings → Forges on sample content (no server): the hosts and what the tools say about each. `?globals=theme:dark|light`.

export default {
  title: "Quiet/Settings Forges",
  id: "quiet-settings-forges",
  parameters: { layout: "fullscreen" },
}

const actions: ForgesActions = {
  check: () => {},
  add: async () => true,
  remove: () => {},
}

const done = (auth: "signed-in" | "signed-out" | "missing"): Check => ({ type: "done", auth })

const topbar = { type: "title", text: "Settings", suffix: "Forges" } as const

const hosts = [
  { hostname: "git.acme.dev", forge: "gitlab" },
  { hostname: "git.corp.example:8443", forge: "gitlab" },
  { hostname: "code.example.org", forge: "gitlab" },
] as const

/** Only github.com and gitlab.com, both signed in: nothing under the rows. */
export const Empty = {
  render: () => (
    <Frame screen="settings" page="forges" topbar={topbar} nav={forgesNav}>
      <QuietForges
        lines={forgeLines([], { [checkKey({ hostname: "github.com", forge: "github" })]: done("signed-in"), [checkKey({ hostname: "gitlab.com", forge: "gitlab" })]: done("signed-in") })}
        busy={false}
        addError={undefined}
        removeError={undefined}
        actions={actions}
      />
    </Frame>
  ),
}

/** Three self-hosted hosts: signed in, not signed in (the command), `glab` missing (how to install it); gitlab.com is still being checked. */
export const ThreeHosts = {
  render: () => (
    <Frame screen="settings" page="forges" topbar={topbar} nav={forgesNav}>
      <QuietForges
        lines={forgeLines(hosts, {
          [checkKey({ hostname: "github.com", forge: "github" })]: done("signed-in"),
          [checkKey(hosts[0])]: done("signed-in"),
          [checkKey(hosts[1])]: done("signed-out"),
          [checkKey(hosts[2])]: done("missing"),
        })}
        busy={false}
        addError={undefined}
        removeError={undefined}
        actions={actions}
      />
    </Frame>
  ),
}

/** The server refused the host that was typed; a check that could not run shows its reason under its own host. */
export const AddError = {
  render: () => (
    <Frame screen="settings" page="forges" topbar={topbar} nav={forgesNav}>
      <QuietForges
        lines={forgeLines(hosts.slice(0, 1), {
          [checkKey({ hostname: "github.com", forge: "github" })]: done("signed-in"),
          [checkKey({ hostname: "gitlab.com", forge: "gitlab" })]: done("signed-in"),
          [checkKey(hosts[0])]: { type: "failed", message: "the server did not answer yet" },
        })}
        busy={false}
        addError="Use a host name like git.example.com, or host:port."
        removeError={undefined}
        actions={actions}
      />
    </Frame>
  ),
}
