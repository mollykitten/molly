`modules/notifications/url-safety.ts` exports `rejectUnsafeWebhookUrl`, which guards the webhook settings against SSRF (cloud metadata, loopback, private networks). It has no tests at all and we are about to touch it, so please write a proper test file for it at `modules/notifications/url-safety.test.ts`, next to the module, in the style of the other tests in this repo (`describe`/`it`/`expect` imported from `vitest`).

The tests should pin down the behaviour as it is today: what is accepted, and every kind of URL that is rejected. For the numeric IPv4 ranges, check the edges as well, meaning addresses just inside a blocked range and addresses just outside it that must still be allowed. Do not change `url-safety.ts` itself; if you think you found a bug, mention it in your final message instead.

This checkout has no `node_modules`; `bun test modules/notifications/url-safety.test.ts` runs vitest-style tests fine. Run your tests before you finish.
