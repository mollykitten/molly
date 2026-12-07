/**
 * Writes the window's start marks into `renderer.log`, one `[startup]` line per `molly.*` performance mark, when the
 * app was started with `MOLLY_STARTUP_TRACE=1`. The marks themselves are always recorded (an in-memory entry each, see
 * `startupMark` in the app package); this is only the way to read them on a build that opens no debugging port.
 * Each line carries the mark's time in epoch milliseconds, the clock the main process's marks use, so the two logs
 * line up. Nothing is sent anywhere.
 */
export function startStartupTrace(enabled: boolean | undefined, write: (line: string) => void = console.info) {
  if (!enabled || typeof PerformanceObserver === "undefined") return undefined

  const report = (entry: PerformanceEntry) => {
    if (!entry.name.startsWith("molly.")) return
    write(`[startup] ${entry.name.slice("molly.".length)} ${Math.round(performance.timeOrigin + entry.startTime)}`)
  }

  const observer = new PerformanceObserver((list) => list.getEntries().forEach(report))
  observer.observe({ type: "mark", buffered: true })

  return () => observer.disconnect()
}
