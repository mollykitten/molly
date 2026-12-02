Add an "edge swipe back" gesture to the Flutter client: a new widget `EdgeSwipeBack` in `lib/core/widgets/edge_swipe_back.dart`.

`EdgeSwipeBack({super.key, required Widget child, required VoidCallback onBack, bool enabled = true})` wraps `child` and calls `onBack` when the user swipes from the leading screen edge towards the inside of the screen. Requirements:

- Only a thin strip along the leading edge listens (public constant `EdgeSwipeBack.edgeWidth`, 24 logical pixels), not the whole screen: a full-screen horizontal drag would compete with list scrolling and with horizontal gestures of the content. The leading edge is the left one in LTR and the right one in RTL, and the direction of the swipe follows it.
- The swipe counts when it travels at least `EdgeSwipeBack.triggerDistance` (72 px) or ends faster than `EdgeSwipeBack.triggerVelocity` (300 px/s) in the right direction. A short slow swipe, a swipe in the opposite direction and a swipe that starts away from the edge do nothing.
- `onBack` is called at most once per gesture.
- With `enabled: false` the widget is just its child.
- The strip must not swallow taps: a tap on the strip still reaches the content under it.

Then use it on the locations screen (`lib/features/vpn/views/locations_screen.dart`) so that the swipe does what the header's back button does, and keep it off in the embedded (wide) layout, where there is nothing to go back to. A repeated swipe while the route is already closing must not pop the screen under it.

Add widget tests for the new widget and run them before you finish.
