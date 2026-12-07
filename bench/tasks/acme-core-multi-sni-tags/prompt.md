The Go core (`core/` in this repo) expands an outbound's `tls.server_names` list into a rotate group of `<tag>-sni-<i>` outbounds. See `core/config/server_names.go`. Two problems with it:

1. If the server config already has an outbound whose tag equals one of the generated `<tag>-sni-<i>` tags, the expansion produces duplicate tags and breaks the config. In that case the expansion should be skipped for that outbound, the same way it is skipped when the outbound is already in a server-provided rotate group.
2. If `tls.server_name` is set but is missing from `server_names`, it should still take part in the rotation instead of being left out.

Fix both and keep the existing behaviour for everything else. Run the tests of the `config` package before you finish.
