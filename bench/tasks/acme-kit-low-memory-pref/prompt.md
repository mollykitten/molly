The Flutter client has a "memory saver" switch in the advanced settings (`LowMemoryTile`, backed by `Hysteria2LowMemoryPref` in `lib/core/vpn/hysteria2_low_memory_pref.dart`). The row shows the user's own stored choice, and is shown as forced on when the server's `hysteria2_low_memory` feature flag holds the mode on.

The server flag comes from the stored settings document. When that document cannot be read (the read throws), the row misbehaves instead of showing the user's saved choice. In that situation the server should count as not having forced the mode: the row shows the user's stored value and the switch stays usable. Fix it.

Run the tests under `test/features/settings` before you finish.
