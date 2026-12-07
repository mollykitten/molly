import { dialog, shell, type BrowserWindow } from "electron"
import { failureNoticeFor, FAILURE_NOTICE_SHOWN_KEY, type MigrationResult } from "../molly-user-data-migration"
import { nativeT, onNativeTranslations } from "../native/translations"
import { getStore } from "../storage/store"

// The renderer pushes its language a moment after the window loads; an English bundle that matches the built-in one
// sends no change, so after this long the notice shows in whatever bundle is there.
const TRANSLATIONS_WAIT_MS = 5000

/**
 * Molly's: after a failed first-start copy from the old bundle id (`molly-user-data-migration.ts`) the app runs with an
 * empty profile. Says so once, with the folder the data stayed in, and offers to show it in Finder.
 */
export function showMigrationFailureNotice(
  result: MigrationResult | undefined,
  parent: () => BrowserWindow | undefined,
) {
  const store = getStore()
  const notice = failureNoticeFor(result, store.get(FAILURE_NOTICE_SHOWN_KEY) === true)

  if (!notice) return
  const state = { shown: false }

  const show = () => {
    if (state.shown) return
    state.shown = true
    stop()
    clearTimeout(timer)
    store.set(FAILURE_NOTICE_SHOWN_KEY, true)

    const options: Electron.MessageBoxOptions = {
      type: "warning",
      message: nativeT("desktop.migrationFailed.message"),
      detail: nativeT("desktop.migrationFailed.detail", { path: notice.path }),
      buttons: [nativeT("desktop.migrationFailed.ok"), nativeT("desktop.migrationFailed.show")],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    }

    const win = parent()

    void (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options))
      .then((answer) => {
        if (answer.response === 1) shell.showItemInFolder(notice.path)
      })
      .catch(() => undefined)
  }

  const stop = onNativeTranslations(show)
  const timer = setTimeout(show, TRANSLATIONS_WAIT_MS)
}
