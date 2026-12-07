import { GlobalRegistrator } from "@happy-dom/global-registrator"

// The kit's own DOM for tests (the pieces that touch `document`); no canvas or app globals.
GlobalRegistrator.register()
