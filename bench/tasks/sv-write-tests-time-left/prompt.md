`TimeFormatUtil.formatTimeLeft` in `lib/core/utils/time_format_util.dart` turns a `Duration` into the localized "time left" text shown for a subscription, and it has no tests.

Write unit tests for it in a new file `test/core/utils/time_format_util_test.dart`. Use the English localization (`AppLocalizationsEn` from the generated l10n code). Cover every output shape the function can produce (years with and without leftover days, days with and without leftover hours, hours with and without leftover minutes, and minutes only) and the unit boundaries (for example exactly one day, exactly one hour, and the 365-day year). Assert exact strings, taking the plural forms from the localization, so that a wrong formatting would fail a test.

Do not change anything under `lib/`. The tests must pass and give at least 90% line coverage of `lib/core/utils/time_format_util.dart` (check with `flutter test --coverage test/core/utils/time_format_util_test.dart` and the generated `coverage/lcov.info`).
