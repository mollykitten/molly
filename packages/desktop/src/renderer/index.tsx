// @refresh reload

import "./diagnostics"
import "./styles.css"
import { startupMark } from "@opencode/app/desktop"
import { render } from "solid-js/web"
import { api } from "./api"
import { DesktopApp } from "./desktop-app"
import { startDesktopMenu } from "./platform/menu"
import { requireRendererRoot } from "./startup/root"
import { desktopVersion, initializeSentry } from "./startup/sentry"
import { startStartupTrace } from "./startup/trace"

startupMark("renderer.entry")

startStartupTrace(api.getWindowBootstrap().startupTrace)

const root = requireRendererRoot()

const version = desktopVersion()

startDesktopMenu(api)

render(() => <DesktopApp api={api} version={version} />, root)

startupMark("renderer.rendered")

void initializeSentry(version)
