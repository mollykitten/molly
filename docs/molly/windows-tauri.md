# Building the Windows x64 sidecar

Use Bun 1.4.4 on Windows x64, with Git on `PATH`. The host also needs stable Rust (MSVC), Visual Studio C++ Build Tools, a Windows SDK and WebView2.

From the repository root in PowerShell:

```powershell
bun install --frozen-lockfile --ignore-scripts --filter opencode --filter '@opencode/app' --filter '@opencode/cli' --filter '@opencode/lab' --filter '@opencode/core' --filter '@opencode/util' --filter '@opencode/script'
if ($LASTEXITCODE) { throw 'Dependency installation failed' }
$env:OPENCODE_TARGET = 'windows-x64-baseline'
bun run --cwd packages/cli build --single --skip-install
if ($LASTEXITCODE) { throw 'Molly CLI build failed' }
New-Item -ItemType Directory -Force packages/tauri/binaries | Out-Null
Copy-Item packages/cli/dist/cli-windows-x64-baseline/bin/opencode.exe packages/tauri/binaries/molly-cli-x86_64-pc-windows-msvc.exe
```

The CLI embeds the SolidJS web application. Rebuild it after changing either the UI or the server. The CLI build replaces `packages/cli/dist`. The development branch name becomes the preview channel unless `OPENCODE_CHANNEL` is set.

Keep the server bound to loopback with separate Molly storage. Do not copy passwords or pairing URLs into diagnostics. Windows has no Seatbelt backend: once the user consents to running commands without isolation, approved commands run with the Windows user's permissions.

## Host and installer

Closing the window hides Molly in the Windows system tray by default. Agents and terminals keep running. Click the tray icon to restore the window, or right-click and choose Quit to stop the app and its server. To exit on close, turn off **Settings → Appearance → Interface → Keep running in the background**. This preference is stored in the application's local home and survives restarts.

From `packages/tauri` with the sidecar in place and the app closed:

```powershell
cargo test --locked
cargo clippy --locked --all-targets -- -D warnings
bunx @tauri-apps/cli@2 build --bundles nsis
```

The installer is in `target/release/bundle/nsis`. The host stores its assigned loopback port and Molly settings in `%LOCALAPPDATA%\software.kitten.molly.windows\home`. The port is part of the WebView2 storage origin; changing it makes browser preferences and drafts inaccessible. If the port is occupied, close the other instance and try again. The CLI uses the separate `molly-tauri` data directories.
