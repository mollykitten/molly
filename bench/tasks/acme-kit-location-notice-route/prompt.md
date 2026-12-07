When a location switch cannot happen, the Flutter client shows a notice dialog (`_showLocationSwitchFailed` in `lib/features/vpn/widgets/vpn_error_listener.dart`). The notice takes itself down once it goes stale, i.e. when `locationSwitchNoticeValid` on `VpnScreenManager` turns false. That self-closing is unreliable:

1. `VpnScreenManager` notifies its listeners many times in a row. If several notifications arrive while the stale notice is still animating out, the route under the notice (for example the locations screen it was raised over) gets closed as well.
2. If another dialog was raised over the notice, a stale notice closes that other dialog instead of itself.

A stale notice must remove only its own route, and only once, however many notifications come. Whatever lies above it (another dialog) or below it (the locations screen) must stay.

Run the tests under `test/features/vpn` before you finish.
