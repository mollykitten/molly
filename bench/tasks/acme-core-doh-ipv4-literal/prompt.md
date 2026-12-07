The Go core (`core/` in this repo) has two local options that interact: `dns_proxy_transport` (`"tcp"` by default, or `"https"` to send proxied DNS over DoH) and `dns_servers` (the list of upstream DNS servers). See `core/config/options.go` (`LocalOptions` and its `Validate`) and `core/config/dns.go`.

With `dns_proxy_transport` set to `"https"`, acme-proxy builds the DoH URL straight from the bare server address. That only works for IPv4 literals: an unbracketed IPv6 literal produces a broken URL, and a domain name would need a domain resolver that this setup does not have. Right now such configurations are accepted and only fail later at runtime.

Make `ParseLocalOptions` reject them up front: when `dns_proxy_transport` is `"https"`, every entry of `dns_servers` must be an IPv4 literal. A domain name (`dns.google`), an IPv6 literal (`2606:4700:4700::1111`), a bracketed IPv6 literal (`[::1]`), or a list that mixes a valid IPv4 literal with any of those must produce an error. Lists of IPv4 literals such as `["1.1.1.1","8.8.8.8"]` must keep working. With the default transport the servers must stay unrestricted (domains and IPv6 are still fine).

Update the doc comment of the option to mention the restriction. Run the tests of the `config` package before you finish.
