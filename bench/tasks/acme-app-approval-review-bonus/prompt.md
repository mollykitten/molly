The support AI can file an approval request for the `promo_review` action (+7 days for an app-store review). The pure checks live in `modules/ai/approvals/approval-checks.ts` (`evaluateRequest`, `verifyApprovalTarget`). Two rule changes for this action:

1. **Expired subscriptions are allowed.** Today the bonus needs an account with an active subscription. It should also work on an account whose subscription has expired, as long as that account itself has a qualifying completed payment (the existing "paid, not trial, not manual" rule). Account selection for `promo_review` then goes like this:
   - an active account wins over an expired paid one;
   - if the client named an account (`requestedAccountId`), an expired paid account is accepted too, even when another account is active;
   - one candidate is picked; several candidates give `ambiguous_account`; none give `no_active_subscription`;
   - when payments could not be read (tariff unknown), the old rule stays: only active accounts count;
   - an expired account with only trial payments still fails with `no_qualifying_tariff`.
   When an expired account is picked, `accountReason` must be a Russian sentence saying that the subscription has expired and the tariff was bought, containing the word "истекла". The `promo_review` checklist must now also end with the usual `account` check for the chosen account (as `reset_key` does).
   `reset_key` keeps requiring an active subscription.
2. **Only 5 stars.** `evaluateRequest` gets an optional `reviewRating` input (`number | null`, 1–5 from the screenshot). Anything other than exactly 5 (including `null` or missing) is rejected with a new reject reason `not_five_stars`. The screenshot-note check still comes first (missing note gives `no_screenshot`), and the rating check comes before the "promo already used" check. On success the checklist gets a new check with id `rating`, placed between `promo` and `screenshot`, so the ids are `tariff`, `promo`, `rating`, `screenshot`, `account`.

At approval time `verifyApprovalTarget` must no longer require an active subscription for `promo_review` (the purchase was checked when the request was filed); the other checks, including the "bonus already received" one, stay.

Also pass the rating through the AI tool: add a nullable `review_rating` number field to `execute_action` in `modules/ai/agent/tools/v2/execute-action.ts`, forward it as `reviewRating`, and add a hint text for `not_five_stars` so the reject-hint map stays complete. Keep the edits focused.

This checkout has no `node_modules`; `bun test modules/ai/approvals/approval-checks.test.ts` runs the vitest-style tests. Run them before you finish.
