# molly-sandbox

Local command sandbox (macOS) and permission classifier for unattended agents. Full documentation:
[`docs/molly/sandbox.md`](../../../docs/molly/sandbox.md).

> **Read this first: secrets in the server's environment are readable from the sandbox.** A sandboxed command can read
> the environment of other same-user processes with `sysctl(KERN_PROCARGS2)`; no sandbox profile rule closes this. If
> `OPENCODE_SERVER_PASSWORD` or a `*_API_KEY` is in the environment of the server process, treat it as exposed to the
> agent: with the network on (the default) and loopback reachable it is a way out of the sandbox. Run the server in
> service mode, keep keys out of its environment, and set `"network": false` for agents that don't need it. The plugin
> logs a warning at startup when it sees such variables.

## Use

Load it by path in the user-level config (`~/.config/opencode/opencode.json`):

```json
{ "plugins": ["/path/to/molly/packages/plugins/molly-sandbox"] }
```

Configure it in `$MOLLY_HOME/sandbox/config.json` (default `~/.molly/sandbox/config.json`); see the docs for modes
(`off` / `ask` / `on`), per-agent settings, the classifier and the decision log.

## Development

```bash
bun test          # unit and real sandbox-exec integration tests (macOS)
bun run typecheck
```
