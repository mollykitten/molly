/**
 * A stored language record is `{ locale, system? }`. `system: false` means the user picked the language; `true` means
 * Molly follows the system and `locale` is only the last language shown.
 *
 * Records written before the setting existed have no `system` field. They hold the language the user had, so one that
 * differs from the system's was a choice and is kept as one; one that equals it is read as following the system.
 */
export function followsSystem(record: { locale: string; system?: boolean }, detected: string | undefined) {
  return record.system ?? record.locale === detected
}

/** The language a stored record asks to start in: the chosen one, or `undefined` when the system's applies. */
export function chosenLocale<T extends string>(record: { locale: T; system?: boolean }, detected: string | undefined) {
  return followsSystem(record, detected) ? undefined : record.locale
}
