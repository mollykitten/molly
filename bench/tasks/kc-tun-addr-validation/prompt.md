The Go core (`core/` in this repo) lets the host override the tun's IPv4 address with the `tun_inet4_address` local option (see `core/config/tun.go`, `tunInet4Prefix`). The validation is too loose: values that are dangerous for a tun subnet get through, and some of them silently put the VPN server's own route back into the tunnel (a routing loop).

Tighten it. An override must be rejected with an error that mentions `tun_inet4_address` unless all of these hold:

- it is an IPv4 prefix with a length between /24 and /30 inclusive (shorter prefixes such as /8 or /23 are refused);
- the address is private (RFC 1918) or CGNAT (100.64.0.0/10), so public, loopback and multicast addresses are refused;
- the address is neither the network address nor the broadcast address of its subnet;
- the next address (libbox uses it as the DNS hijack address) is a host of the same subnet and is not that subnet's broadcast address. For example `172.16.0.2/30` and `10.0.0.254/24` are invalid.

Additionally, an override whose subnet contains the address of a VPN server from the outbounds must fail when the tun is built, with an error that names that server address (for example `100.64.0.1/24` together with a server at `100.64.0.77`). The same server outside the subnet is fine, and so are valid edge cases such as `100.64.1.1/24`, `192.168.77.1/30`, `10.0.0.253/24` and `100.127.255.1/30`. This check applies to the override only; the default tun address and its behaviour must not change.

The errors must surface everywhere the invalid value is already rejected today (parsing the local options, building the full config, computing the kill switch bypass). Run the tests of the `config` package before you finish.
