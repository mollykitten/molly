import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import { ServiceHoldFields } from "./events"

const ServerReadyData = Schema.Struct({
  url: Schema.String,
})

export const AppAwaitInitialization = Rpc.make("AppAwaitInitialization", { success: ServerReadyData })

export const AppReconnectService = Rpc.make("AppReconnectService", { success: ServerReadyData })

// Whether the app is holding back from replacing an older background service (see the `ServiceHold` event), for a
// window that opens while it does.
export const AppServiceHold = Rpc.make("AppServiceHold", {
  success: Schema.Struct(ServiceHoldFields),
})

// The user chose to stop the older background service now, ending a turn that is running in it.
export const AppRestartService = Rpc.make("AppRestartService")

// The waiting deep links, if this renderer is the first to take them. Renderers take once on startup and again on each
// DeepLinkReceived.
export const AppTakeDeepLinks = Rpc.make("AppTakeDeepLinks", { success: Schema.Array(Schema.String) })

export const AppIsFirstLaunchOnboardingPending = Rpc.make("AppIsFirstLaunchOnboardingPending", {
  success: Schema.Boolean,
})

export const AppFinishFirstLaunchOnboarding = Rpc.make("AppFinishFirstLaunchOnboarding", {
  payload: { createDefaultProject: Schema.Boolean },
  success: Schema.NullOr(Schema.String),
})

// The first launch's default project folder, when it exists; null otherwise.
export const AppDefaultProjectDirectory = Rpc.make("AppDefaultProjectDirectory", {
  success: Schema.NullOr(Schema.String),
})

export const AppCheckAppExists = Rpc.make("AppCheckAppExists", {
  payload: { appName: Schema.String },
  success: Schema.Boolean,
})

export const AppResolveAppPath = Rpc.make("AppResolveAppPath", {
  payload: { appName: Schema.String },
  success: Schema.NullOr(Schema.String),
})

export const AppSetBackgroundColor = Rpc.make("AppSetBackgroundColor", {
  payload: { color: Schema.String },
})

export const AppExportDebugLogs = Rpc.make("AppExportDebugLogs", { success: Schema.String })

// Main fails with a code the renderer maps to its own copy; `message` is the English fallback. `folder` names the
// existing folder for `exists`, and `detail` is git's own last line for `failed`.
export const CloneFailure = Schema.Struct({
  code: Schema.Literals(["invalid-url", "invalid-parent", "exists", "git-missing", "timeout", "failed"]),
  message: Schema.String,
  folder: Schema.optionalKey(Schema.String),
  detail: Schema.optionalKey(Schema.String),
})

export type CloneFailure = typeof CloneFailure.Type

// Clones `url` into a new folder under `parent` and answers with that folder's absolute path.
export const AppCloneRepository = Rpc.make("AppCloneRepository", {
  payload: { url: Schema.String, parent: Schema.String },
  success: Schema.String,
  error: CloneFailure,
})

export const AppSetForceFocus = Rpc.make("AppSetForceFocus", {
  payload: { enabled: Schema.Boolean },
})

export const AppRecordFatalRendererError = Rpc.make("AppRecordFatalRendererError", {
  payload: {
    error: Schema.Struct({
      error: Schema.String,
      url: Schema.String,
      version: Schema.optionalKey(Schema.String),
      platform: Schema.String,
      os: Schema.optionalKey(Schema.String),
    }),
  },
})

export const AppGetSpellcheckEnabled = Rpc.make("AppGetSpellcheckEnabled", { success: Schema.Boolean })

export const AppSetSpellcheckEnabled = Rpc.make("AppSetSpellcheckEnabled", {
  payload: { enabled: Schema.Boolean },
})

export const AppGetSmoothScrollingEnabled = Rpc.make("AppGetSmoothScrollingEnabled", { success: Schema.Boolean })

export const AppSetSmoothScrollingEnabled = Rpc.make("AppSetSmoothScrollingEnabled", {
  payload: { enabled: Schema.Boolean },
})

export const AppGetKeepServiceRunning = Rpc.make("AppGetKeepServiceRunning", { success: Schema.Boolean })

export const AppSetKeepServiceRunning = Rpc.make("AppSetKeepServiceRunning", {
  payload: { enabled: Schema.Boolean },
})

export const AppSetNativeTranslations = Rpc.make("AppSetNativeTranslations", {
  payload: { value: Schema.Unknown },
})

export const AppRelaunch = Rpc.make("AppRelaunch")

export const AppRpcs = RpcGroup.make(
  AppAwaitInitialization,
  AppReconnectService,
  AppServiceHold,
  AppRestartService,
  AppTakeDeepLinks,
  AppIsFirstLaunchOnboardingPending,
  AppFinishFirstLaunchOnboarding,
  AppDefaultProjectDirectory,
  AppCheckAppExists,
  AppResolveAppPath,
  AppSetBackgroundColor,
  AppExportDebugLogs,
  AppCloneRepository,
  AppSetForceFocus,
  AppGetSpellcheckEnabled,
  AppSetSpellcheckEnabled,
  AppGetSmoothScrollingEnabled,
  AppSetSmoothScrollingEnabled,
  AppGetKeepServiceRunning,
  AppSetKeepServiceRunning,
  AppRecordFatalRendererError,
  AppSetNativeTranslations,
  AppRelaunch,
)
