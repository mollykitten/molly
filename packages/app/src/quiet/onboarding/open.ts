import { createSignal } from "solid-js"

/**
 * "Run setup again" in Settings, About asks the setup to open. The server also tells every window when the setup was
 * reset (`molly.onboarding` `changed`), so this is the same wish from the window that asked: it works where the event
 * does not reach.
 */
const [requests, setRequests] = createSignal(0)

/** Counts up with every request; the host looks again at the server when it changes. */
export const onboardingRequests = requests

export const requestOnboarding = () => setRequests((count) => count + 1)
