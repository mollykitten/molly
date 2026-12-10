import { showToast } from "@/shell/notifications/toast"
import type { useLanguage } from "@/runtime/i18n/language"
import type { List, ProjectsClient } from "./client"

// The saved environments moved to project settings once, on the server. The window says so once: the first place that
// reads the list with the report in it shows the toast and tells the server, which then stops reporting it.
let announced = false

export function announceMigration(list: List, client: Pick<ProjectsClient, "ackMigration">, language: Pick<ReturnType<typeof useLanguage>, "t">) {
  const migration = list.migration

  if (!migration || announced) return
  announced = true

  showToast({
    title: language.t("quiet.projects.migrated.title"),
    description: language.t("quiet.projects.migrated", { migrated: migration.migrated, skipped: migration.skipped }),
  })
  void client.ackMigration().catch(() => undefined)
}