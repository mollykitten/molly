/**
 * Marks a point of the window's start in the browser's performance timeline as `molly.<name>`.
 *
 * A mark is an in-memory entry that costs microseconds and goes nowhere by itself. The desktop renderer reads them
 * back when `MOLLY_STARTUP_TRACE=1` is set for the app and writes one `[startup]` line per mark into `renderer.log`
 * (packages/desktop/src/renderer/startup/trace.ts); `script/molly-startup-bench.ts` also reads them over DevTools. Nothing
 * is sent anywhere. The first mark of a name wins: a screen that mounts again (the home screen on every visit) does not
 * move the time of the first one.
 */
export function startupMark(name: string) {
  try {
    const key = `molly.${name}`

    if (performance.getEntriesByName(key, "mark").length > 0) return
    performance.mark(key)
  } catch {
    // No Performance API (a test environment): there is nothing to mark.
  }
}
