# Usage and spend

Molly shows how much of your subscription window is left and what your API keys have spent. It warns you about spend by default and stops only when you set a cap. This page covers where to look, the default warnings and hard caps.

## Where you see usage

- **Settings → Usage** lists limits per provider and Molly's own spend by day and by session.
- The model picker shows one short line under a provider's name.
- A notification appears when a limit window reaches 80% and again at 95%. Each level shows once per window and is remembered on that computer.
- With a cap set, the session header shows the cost, for example `$0.41 of $2`.

![The Usage page in Settings](../images/usage-limits-light.webp){ .shot .only-light }
![The Usage page in Settings](../images/usage-limits-dark.webp){ .shot .only-dark }

## What each source reports

| Source | What you see |
| --- | --- |
| Claude subscription | Percent used of the **5-hour window**, the **7-day window** and the Opus and Sonnet windows, plus when each resets. |
| OpenRouter | What is left on the key, and what you spent **today** and **this month**, counted in UTC. Molly asks OpenRouter at most once a minute. |
| Molly's own count | Spend today, this month, **By day** and **By session**, across all providers. |

The bar turns amber from 80% and red from 95%, and the text says **close to the limit**, **almost out** or **limit reached**.

Claude reports its limits together with a reply, so the line reads **unknown until the first reply**. If Claude Code runs on an API key, there is no plan limit to show. Molly does not count image or video generation. Models with no per-token price, such as a subscription, add nothing to the spend.

## Default spend warnings

Molly warns at **$5** in one session and **$20** in one day. Nothing stops. The counter in the header turns amber, and Molly adds one line to the transcript the first time. A model with no per-token price never triggers a warning.

## Set hard caps

1. Open **Settings → Models** and find **Spend caps**.
2. Enter dollars for **Each session**, **Today** or **This month**, for example `5` or `0.50`. Leave a field empty to remove the cap.

A cap stops new model calls in its window. The counter turns amber at 80% of the cap. At 100% the main turn shows the card **Spend cap reached** with **Stop** and **Raise the cap once**. Background work such as titles, summaries and automations stops without a card and leaves one line in the session.

!!! note "A project can only lower a cap"
    A project can set a lower cap than yours. It can never raise it. The column **In force** shows which cap applies.

## Next

[Connect a model](../getting-started/models.md) covers providers. [Settings](../settings.md) describes the **Models** page in full.
