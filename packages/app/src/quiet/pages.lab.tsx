import { Frame } from "./fixture/frame"
import { providersView } from "./onboarding/fixture"
import { QuietProviders } from "./settings/providers"
import type { ProviderSignInState } from "./settings/providers-sign-in"
import { safetyNav } from "./fixture/settings"

// Settings → Providers on sample content (no server): the page the first-run setup also embeds. `?globals=theme:dark|light`.

export default {
  title: "Quiet/Settings Providers",
  id: "quiet-settings-providers",
  parameters: { layout: "fullscreen" },
}

const actions = {
  connectKey: async () => true,
  connectExternal: async () => true,
  disconnect: async () => {},
  startSignIn: () => true,
  signInInput: () => {},
  cancelSignIn: () => {},
  closeWelcome: () => {},
  openLink: () => {},
  copy: async () => true,
}

export const Providers = {
  render: () => (
    <Frame screen="settings" page="providers" topbar={{ type: "title", text: "Settings", suffix: "Providers" }} nav={safetyNav}>
      <QuietProviders view={providersView(true)} busy={undefined} error={undefined} actions={actions} />
    </Frame>
  ),
}

// The browser and device sign-ins, one story per step the server can put the page in.
const waiting = {
  status: "waiting" as const,
  screen: "browser" as const,
  integration: undefined,
  methods: [],
  methodIndex: 0,
  method: { id: "chatgpt-token-sharing", type: "oauth" as const, label: "Sign in with ChatGPT" },
  authorization: {
    attemptID: "att_lab",
    url: "https://auth.example/authorize",
    instructions: "Complete authorization in your browser.",
    mode: "auto" as const,
    time: { created: 0, expires: 0 },
  },
  browserFailed: false,
  commandOutput: "",
  form: undefined,
  entryError: undefined,
  paste: { value: "", error: undefined, locked: false, open: undefined, submitting: false },
  submitting: false,
  error: undefined,
  authorizing: true,
}

const signInStory = (view: ProviderSignInState["view"], remote = false) => ({
  render: () => (
    <Frame screen="settings" page="providers" topbar={{ type: "title", text: "Settings", suffix: "Providers" }} nav={safetyNav}>
      <QuietProviders
        view={providersView(true)}
        busy={undefined}
        error={undefined}
        actions={actions}
        signIn={{ id: "openai", view }}
        remote={remote}
      />
    </Frame>
  ),
})

export const SignInWaiting = signInStory(waiting)

export const SignInPasteRedirect = signInStory({ ...waiting, browserFailed: true }, true)

export const SignInDeviceCode = signInStory({
  ...waiting,
  paste: undefined,
  authorization: { ...waiting.authorization, instructions: "Enter code: ABCD-1234" },
})

export const SignInTypedCode = signInStory({
  ...waiting,
  status: "entering",
  screen: "code",
  paste: undefined,
  entryError: { type: "rejected", message: "Invalid authorization code" },
})

export const SignInExpired = signInStory({
  ...waiting,
  status: "failed",
  screen: "failed",
  paste: undefined,
  error: "Authorization expired",
})

export const ChatGPTConnected = {
  render: () => (
    <Frame screen="settings" page="providers" topbar={{ type: "title", text: "Settings", suffix: "Providers" }} nav={safetyNav}>
      <QuietProviders view={providersView(true)} busy={undefined} error={undefined} actions={actions} welcome />
    </Frame>
  ),
}
