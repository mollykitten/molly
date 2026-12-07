# Excluded candidates

Candidates that were looked at and left out, with the reason. Revisit when the reason goes away.

| Repository | Candidate | Reason |
| --- | --- | --- |
| rkn-atlas | whole repository | Not a git repository: there is no base commit to check out and no history to mine. |
| acme-core | log level filter (`e9bd3ff`) | The package does not build offline at that commit: `go.mod` pins a acme-proxy fork on a private GitLab that is not in the module cache, and the new test needs an API of that fork. |
| acme-crm | Resend webhook, ignore non-received events (`7a4e1777`) | The test imports `next/server`; the snapshot has no `node_modules` and the check runs offline. |
| acme-crm | attachment name length ceiling (`5954edd1`) | The test mocks `server-only` and the import chain pulls in more uninstalled packages (`tslog`). |
| acme-app | anything that needs a device, simulator, emulator or a signed build (Apple appex, Windows service, Android) | Checks must be mechanical and offline. |
| all | tasks whose check needs secrets or network access to production | Same reason. |

Notes on how the included tasks cope with the environment:

- **Dart:** `acme-app` pins `acme-core` and `acme-kit` as submodules that are not initialised in the original checkout. The runner exports them at the pinned commit from the local repositories `~/dev/acme-core` and `~/dev/acme-kit`; if a pinned commit is missing there, the task fails in setup.
- **TypeScript:** `acme-crm` has no `node_modules` in a snapshot. Checks run `bun test`, which maps `vitest` imports to its own runner, so only tests of pure logic (or logic with local mocks) qualify.
- **Test-writing tasks** (`*-write-tests-*`) carry no fix commit. Their checks measure coverage (Go, Dart) or kill source mutations (`acme-app-write-tests-url-safety`, whose `check.run` therefore contains a few short `sed` patterns of the module under test).
