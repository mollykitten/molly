QUIC (HTTP/3) inside our TCP-based tunnel stalls badly (TCP-over-TCP), for example 4K YouTube buffering on Android TV. I want an opt-in way to push browsers and players back to TCP.

Add a new boolean local option to the Go core (`core/` in this repo): JSON key `block_quic`, Go field `BlockQUIC` on `LocalOptions` in `core/config/options.go`. Absent means false, and then nothing changes from today's behaviour.

When it is true, the route built by `buildRoute` in `core/config/route.go` gets one extra rule that rejects UDP traffic to port 443, using acme-proxy's default reject method (do not set `method`; the default answers with ICMP port-unreachable, so clients fall back to TCP right away, whereas a drop would make them wait out a timeout). Details:

- The rule goes last in the rule list, so every split-tunnel rule (domains, domain suffixes, rule-sets, apps, CIDRs) gets to claim its traffic first and only what would reach the proxy is rejected. Existing rules and `route.final` for the proxy case stay as they are.
- It is not added when the route's final outbound ends up being direct (split-include mode), because that unmatched UDP/443 is traffic the user wants outside the tunnel.
- It applies on all platforms and in both inbound modes, including the proxy inbound mode.

Document the field with a short comment like its neighbours. Run the tests of the `config` package before you finish.
