`broadcastHandler` in `core/cmd/kittend/engine.go` bridges the core's event callbacks (`OnState`, `OnStats`, `OnLog`, `OnError`) to IPC event frames that it broadcasts through a `daemon.Server`. It currently has no tests at all.

Write tests for it in the same package (a new `*_test.go` file next to `engine_test.go`, or extending that one). Cover both situations: callbacks fired while no server is attached yet (they must be harmless no-ops), and callbacks fired with a `daemon.Server` attached, checking what actually goes out, e.g. the frames a connected client receives or whatever the existing daemon tests use to observe broadcasts. Look at `core/daemon/` and the existing tests there and in this package for helpers you can reuse. Do not change non-test code.

Every one of the four callbacks should be exercised, with the server attached, so that their bodies run. Run the tests of `./cmd/kittend/` before you finish.
