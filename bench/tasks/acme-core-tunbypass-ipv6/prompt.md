The Go core (`core/` in this repo) computes `TunBypass` in `core/config/bypass.go`: the destinations the assembled tun does not route into itself, which the desktop kill switch lets out through the physical interface.

There is a bug in split-include mode (`SplitTunnel` with `SplitInclude` mode and a list of routes). The bypass is then the complement of the include routes, and today that complement is taken over both 0.0.0.0/0 and ::/0. But when the tun has no IPv6 address (the `ipv6` local option is off), IPv6 is not routed anywhere: sing-tun's strict route blocks it outside the tun. So the kill switch currently permits IPv6 traffic that is otherwise blocked.

Fix it so that in split-include mode the IPv4 complement is always part of the bypass, but the IPv6 complement is added only when the tun actually carries an IPv6 address. With `ipv6` on, the behaviour must stay what it is now: everything outside the include routes (v4 and v6) bypasses, the include routes themselves stay in the tunnel, the VPN server's own address still bypasses even when an include route covers it, and the tun's own IPv6 subnet is never part of the bypass. Update the doc comment of `TunBypass` accordingly.

Run the tests of the `config` package before you finish.
