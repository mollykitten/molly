#!/bin/sh
# Starts the machine's Chrome for Playwright (`PLAYWRIGHT_CHANNEL=chrome`, see `playwright.config.ts`) with its output sent
# nowhere. Chrome starts helpers that outlive it (the updater, the crash handler); they keep the pipes Playwright gave
# its stdout and stderr, so Playwright never sees the browser's streams close, its worker waits five minutes for the
# process to exit and is killed, and the run ends with code 1 after every test passed. Playwright talks to the browser
# over the pipes on descriptors 3 and 4, which stay as they are.
exec "$QUIET_CHROME_BIN" "$@" >/dev/null 2>&1
