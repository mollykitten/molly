On macOS the VPN extension's own dials to the VPN server sometimes end up inside the tun: the tun sees inbound TCP to the server's IP, and each of those connections is proxied again, a recursive loop ("connected but nothing works"). Nothing in the tun's routes currently keeps the server's own address out of the tunnel when the default route goes through it. I want the route table to be the safety net.

In the Go core (`core/config/`, mainly `tun.go` and `builder.go`): the tun inbound must exclude the VPN server's address from the tunnel. For every outbound in the server config whose server is an IP literal, add a host route to the tun's `route_exclude_address`: `/32` for IPv4, and `/128` for IPv6 only when the tun routes IPv6 (the `ipv6` local option is on; with no IPv6 in the tun an IPv6 server gets no entry). Requirements:

- To do that, `buildTun` and `buildTunFor` need the config's parsed outbounds (`[]option.Outbound`) as a new last parameter, and `BuildConfig` has to pass them in. Callers that have no outbounds can pass `nil`.
- It must work for every proxy outbound type that has a server field (vless, trojan, shadowsocks, hysteria2, and so on) without a per-type switch. Group outbounds (urltest, selector), direct and block carry no server and are ignored.
- A domain-name server is skipped: do not resolve it. An IPv4-mapped IPv6 literal such as `::ffff:203.0.113.10` counts as the IPv4 host. Several outbounds sharing one address produce a single entry.
- The excludes must combine correctly with what is already there: the bypass-LAN ranges and split-exclude routes stay, the tun's own subnet is still carved out of the excludes, and with split-include the server is excluded even if an include route covers it while the include routes themselves are left untouched.
- The result must still be a config that acme-proxy accepts when assembled through `BuildConfig`.
- Nothing changes for the existing default behaviour when there are no IP-literal servers.

Run the tests of the `config` package before you finish.
