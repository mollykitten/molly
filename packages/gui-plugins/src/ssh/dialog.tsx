import { Button, Dialog, Notice, QuietScope, Stack, Text, TextField, Verbatim } from "@molly/quiet-kit"
import { useDialog } from "@opencode/ui/context/dialog"
import { uuid } from "@opencode/util/uuid"
import { createMemo, createSignal, onCleanup, onMount, Show, untrack } from "solid-js"
import { createKeyed, usePlugin } from "@opencode/plugin/gui"
import type { SshConfig } from "./contract"
import {
  createSshDialogState,
  transitionSshDialog,
  viewSshDialog,
  type SshDialogEffect,
  type SshDialogEvent,
  type SshDialogSnapshot,
} from "./dialog-machine"
import { sshName } from "./name"
import type { SshController } from "./state"

export function DialogSsh(props: {
  ssh: SshController
  config?: SshConfig
  connect?: boolean
  promptOnly?: boolean
  /** Runs with the server id once it connects. Only the palette entry point opens a project. */
  onOpenProject?: (id: string) => void
  onConnected?: () => void
}) {
  const dialog = useDialog()
  const plugin = usePlugin()
  const ssh = props.ssh
  // Entry-point behavior is fixed for the lifetime of this dialog.
  const openProject = props.onOpenProject
  const id = props.config?.id ?? uuid()
  let cancelButton: HTMLButtonElement | undefined
  let responseInput: HTMLInputElement | undefined

  // The machine state is immutable; each transition replaces it whole.
  const [dialogState, setDialogState] = createSignal(
    createSshDialogState({ id, config: props.config, promptOnly: props.promptOnly }),
  )

  const snapshot = createMemo(
    (): SshDialogSnapshot => ({
      item: ssh.item(id),
      submitting: ssh.submitting(id),
      error: ssh.error(id),
      answeredPrompt: ssh.answeredPrompt(id),
      activeAttempt: ssh.activeAttempt(id),
    }),
  )

  const view = createMemo(() => viewSshDialog(dialogState(), snapshot()))
  // One key per prompt, so typing a response never remounts and refocuses its field.
  const prompt = createMemo(() => view().prompt, undefined, { equals: (previous, next) => previous?.id === next?.id })

  const dispatch = (event: SshDialogEvent) => {
    const previous = untrack(dialogState)
    const next = transitionSshDialog(previous, event)

    if (next.state !== previous) setDialogState(next.state)
    next.effects.forEach(run)
  }

  const run = (effect: SshDialogEffect) => {
    if (effect.type === "connect") return ssh.connect(effect.config, { dialog: true, replace: effect.replace })

    if (effect.type === "respond") return ssh.respond(id, effect.prompt, effect.value)

    if (effect.type === "cancel") return ssh.cancel(id)
    dialog.close()

    if (openProject) queueMicrotask(() => openProject(id))

    if (props.onConnected) queueMicrotask(props.onConnected)
  }

  const submit = () => dispatch({ type: "submitted", snapshot: untrack(snapshot) })
  const respond = () => dispatch({ type: "responded", snapshot: untrack(snapshot) })

  // Follows the attempt in this window and main's state for the server.
  createKeyed(snapshot, (next) => dispatch({ type: "synced", snapshot: next }))

  // Never let a focused Continue button become Trust between SSH challenges.
  createKeyed(
    () => (prompt()?.confirm ? prompt() : undefined),
    () => queueMicrotask(() => cancelButton?.focus()),
  )
  // The answer field takes the focus once it can: it appears disabled while the attempt is still on its way, and the
  // dialog itself starts on Cancel.
  createKeyed(
    () => (prompt()?.confirm === false && !view().waiting ? prompt() : undefined),
    () => queueMicrotask(() => responseInput?.focus()),
  )
  onMount(() => {
    if (props.connect) submit()
  })
  onCleanup(() => dispatch({ type: "disposed" }))

  const error = () => {
    const found = view().error

    return found && plugin.t(found)
  }

  return (
    <QuietScope>
      <Dialog
        open
        embedded
        quiet="sshDialog"
        title={view().title === "connectTo" ? plugin.t("connectTo", { host: sshName(dialogState()) }) : plugin.t("add")}
        onClose={() => dialog.close()}
        actions={
          <>
            <Button
              data-autofocus
              ref={(element: HTMLButtonElement) => {
                cancelButton = element
              }}
              onClick={() => dialog.close()}
            >
              {plugin.t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              disabled={view().primary.disabled}
              onClick={() => (view().primary.action === "respond" ? respond() : submit())}
            >
              {plugin.t(view().primary.label)}
            </Button>
          </>
        }
      >
        <Stack gap={4}>
          <Show when={view().showForm}>
            <Text as="p" size="small" tone="muted">
              {plugin.t("form.description")}
            </Text>
            <TextField
              id="ssh-target"
              labelled
              label={plugin.t("target")}
              width="fill"
              mono
              dir="ltr"
              value={dialogState().target}
              autofocus
              placeholder={plugin.t("placeholder")}
              disabled={view().inputsDisabled}
              error={error()}
              onInput={(value) => dispatch({ type: "target.changed", value })}
              onSubmit={submit}
            />
            <TextField
              id="ssh-name"
              labelled
              label={plugin.t("form.name")}
              width="fill"
              dir="auto"
              value={dialogState().name}
              placeholder={plugin.t("form.namePlaceholder")}
              disabled={view().inputsDisabled}
              onInput={(value) => dispatch({ type: "name.changed", value })}
              onSubmit={submit}
            />
          </Show>
          <Show when={view().incompatible}>
            <Notice tone="warning" variant="filled" role="status" title={plugin.t("stage.incompatible")}>
              {plugin.t("error.version")}
            </Notice>
          </Show>
          <Show when={prompt()} keyed>
            {(prompt) => (
              <Stack gap={2}>
                <Verbatim id="ssh-prompt">{prompt.text}</Verbatim>
                <Show when={!prompt.confirm}>
                  <TextField
                    id="ssh-response"
                    ref={(element) => {
                      responseInput = element
                    }}
                    label={prompt.text}
                    aria-labelledby="ssh-prompt"
                    type="password"
                    width="fill"
                    autofocus
                    value={view().response}
                    disabled={view().waiting}
                    onInput={(value) => dispatch({ type: "response.changed", prompt: prompt.id, value })}
                    onSubmit={respond}
                  />
                </Show>
              </Stack>
            )}
          </Show>
          <Show when={!view().showForm && error()}>
            {(message) => (
              <Notice tone="danger" variant="filled" role="alert">
                {message()}
              </Notice>
            )}
          </Show>
        </Stack>
      </Dialog>
    </QuietScope>
  )
}
