# Background review of a session's pull request

While a session's pull request is open, the model you picked in Settings reads the diff of every new head commit in the background and leaves notes. It is off until you pick that model and turn it on. The window shows how many in the pull request's chip and lists them in its popover. Nothing is sent to the pull request and nothing is sent to the agent unless the person clicks.

## What the window shows

- **Chip.** A count next to the pull request ("2 notes"), red when one of them is important. No verdict, no pass or fail.
- **Popover, "Review" group.** One line per note: a severity dot, the title, `file:line` and the model's explanation. Every note starts ticked; untick what you do not want to use.
  - **Fix** sends the ticked notes to the session's agent as your own message, in a fixed frame that asks the agent to check each note, fix the right ones, run the checks, **commit and push** to the branch, and say which notes it did not take. Committing and pushing is part of the frame on purpose: the notes are about the pull request, and a fix that stays local does not reach it. The frame forbids merging and force-pushing and tells the agent to stop and ask on a default or protected branch. When the notes are about an older commit than the pull request's head, Fix asks first, and the message names the commit the notes were read at.
  - **Post** writes the ticked notes to the pull request as one comment. It asks first, and the server checks again that the pull request and the commit are the ones you saw. Notes already posted say so and are not posted twice. A review of an older commit cannot be posted.
  - **Dismiss** drops the ticked notes for this pull request. A new commit does not bring them back (a note is identified by a hash of its file, line and title).
  - **Review again** reads the current commit now, even if it was read before.
- **States.** "Reading <sha>…", "Nothing to note on <sha>", or a sentence about why nothing was read: the picked model is unavailable, a limit stopped it (the cost of one review, the session's reviews for the day, or a diff the forge will not give), the diff could not be read, or the answer could not be read. A diff longer than the limit is cut at a line boundary and the group says the review read the first part. A diff whose first line runs past what one review may read (a minified bundle) is skipped as too large rather than sent almost empty.
- **Settings → Models → Pull request review.** The model, on or off, and the limit for one review in dollars. The switch stays disabled until a model is picked, and taking the model away turns the review off.

## When it runs

- A look at the pull request (the window's poll, or linking one) schedules a review when the head commit has none yet. The worker runs one review at a time, and the newest request per session wins.
- **Debounce.** A head commit that replaces the one the reviewer last saw for the session (a push) waits 90 seconds (`DEBOUNCE_MS`); a newer push in that time takes its place, so a run of pushes is read once, at its last commit. The same commit asked again by the next poll keeps its place and does not push the wait back. The first look at a session's pull request (linking it, or the first poll after the server starts) and "Review again" do not wait.
- **Daily limit.** A session gets at most 20 automatic reviews in 24 hours (`MollyReview.DAILY_LIMIT`). Only a review that called the model counts; one skipped for no model, a cap or an unreadable diff does not. Over the limit the review is skipped with `limit` (`daily`) and no call, and looked at again after 10 minutes, so it goes on by itself once the oldest of those runs is 24 hours old. "Review again" by hand is not held back by it and does not count toward it. A click that waits while the worker reviews another session carries over to a newer commit of the same pull request. The runs are kept in the session's entry of `reviews.json`. Unlinking the pull request drops the notes but holds the runs (`held`), so linking again does not reset the limit; deleting the session takes them with it.
- A review that did not run for a reason that can pass (no network, the picked model unavailable, a spend cap, an error) is tried again after 10 minutes; a `running` entry that nobody finished is taken over after 15 minutes. A commit whose call ended in an error three times is left alone until you click "Review again" (a call can be billed even when it fails). A review that read the diff and could not use the answer (`unreadable`) is not repeated for the same commit.
- "Review again" that cannot run (no network, the provider is down) keeps the notes the earlier review of that commit found.
- **Off by default.** It turns on only with a model the person picked in Settings, and the limit defaults to $0.05 per review. A settings file that says `enabled` without a model (an older Molly, a hand edit) reads as off. Nothing picks a model for the person, so the diff of a private repository never goes to a provider they did not choose.
- **Quietly off.** Without a network, without the picked model or with the review switched off the group shows one sentence (or nothing) and no error. Nothing is retried in a loop.
- **A diff the forge will not give.** GitHub answers `gh pr diff` for a pull request of more than 300 files with HTTP 406 ("the diff exceeded the maximum number of files"), and a diff larger than a run holds (8 MB) is cut off by the runner. Both are `limit` (`size`): final for that commit, with a sentence that says so, and never retried as a network error.

## Cost and the model

- The price comes from the catalog (the dearest tier; an unknown price counts as $3 in and $15 out per million tokens). From the limit the server computes how many characters of diff the call may carry (output 2,000 tokens, at most 60% of the model's context, at most 200,000 characters). A diff over that is cut, never sent whole. If even the smallest useful part costs more than the limit, the review is skipped with `limit` (`cost`) before the diff is read.
- **The model is the person's pick, as it is.** It is never replaced: not by a cheaper one, not by one of another family than the agent's, not by a free one. A pick from the same family as the agent's model is used as it is. When the picked model cannot be used (its provider is not connected, the model is turned off), the review is skipped with `no-model`, and no other model reads the diff.
- **Which models the review never uses.** Seat-based providers (the Claude subscription `claude-agent`, `github-copilot`, `google-ai-plan`): a call there has no price to hold a limit against. A model whose name says it reasons (`o1`..`o9`, `r1`, `reasoner`, `thinking`). One rule, `MollyReview.unusable`, decides it for the Settings picker (which does not list them), for the server's `setReviewSettings` (which refuses them) and for the reviewer.
- One review is one model call. A call that a spend cap refuses is skipped (`cap`); an unreadable answer is skipped (`unreadable`); no second model is tried.
- **What the limit does not hold:** the generate API has no cap on the reply, so the limit covers the input and an assumed 2,000-token reply. A model that writes much more than that costs more than the limit says, and 3 characters per token is a low guess for minified code or CJK text. The name filter above is a guard, not a guarantee.
- **Where the diff goes.** To the provider of the model you picked, and nowhere else. The log names the provider on every call, and the panel shows the model after the review.
- Tests never call a model: `packages/core/script/test.ts` sets `MOLLY_PR_REVIEW=off`, and the review tests use a scripted model.

## Settings and who may change what

- The person's file is `$MOLLY_HOME/review/settings.json` (read and written only by the plugin).
- A repository may add `.molly/review.json`. It can switch the review **off** and **lower** the limit. It cannot switch the review on, choose a model or raise the limit: a repository must not pick where the person's diff goes.
- `MOLLY_PR_REVIEW=off` (`0`, `false`, `no`) beats everything.

## Security

- **Nothing happens by itself.** The review reads and stores. Posting and Fix are clicks; the RPC methods (`reviews`, `reviewNow`, `reviewDismiss`, `reviewPost`, `reviewSettings`, `setReviewSettings`) are on `molly.git` and, like the rest of it, out of an agent's and Code Mode's reach.
- **The diff is untrusted text.** It goes to the model inside `<untrusted_diff>` with `<`, `>` and `&` escaped, after the secret redactor, which runs before any cut: the diff is first taken at a line boundary within what the redactor reads whole (`REDACT_LIMIT`, 256 KB), so no cut splits a credential and a long diff keeps its start, under a fixed frame that says to read it as data. The reply is parsed into at most 12 notes with limits per field. Every field is made one line of plain text: links (`http(s)`, `ftp`, `mailto`, `www.`) and images become their text or are removed, `@name` mentions and `#123` cross-references are broken, and so are GitLab's `!123` (merge request), `~label` and `%milestone`, whatever the forge (the same note may be posted to either); code fences and `**` are removed, HTML tags, control and bidi characters and line breaks are removed, and a file is a path with no spaces or markup. A line that starts with `/` is a command on GitLab, so no field can start a line. A model's note is shown as text. The reply is not run through the secret redactor (the diff is, before it leaves).
- **Fix is not a typed message.** It sends a fixed frame plus the notes in an escaped `<untrusted_review_notes>` block, with `metadata.source = "molly.review.fix"`. That is the one button message here that carries text a model wrote about somebody's diff, so: the agent is told to treat the block as data, the Auto mode reviewer reads only messages with no `source` (so these notes are never shown to it as the person's words), the judge does not take the message for the user's goal, and nothing in the message authorizes a push, merge or publish. For the same reason a push the agent makes after Fix is judged by the usual rules, and in Auto mode it may ask you.
- **Post** is one comment (`gh pr comment --body-file -`, GitLab `POST …/notes`), made of the ticked notes' plain text and the short commit, capped at 8,000 characters. The server re-reads the pull request and refuses when the address or the head commit differs from what the person confirmed.
- **No double work.** A review is claimed under a lock before the model is called and checked again when it finishes (address, commit, start time), so two windows of one server or a restart do not run it twice or overwrite a newer one. The lock is in the process: two server processes that share `$MOLLY_HOME` (the desktop's service and a `serve` of your own) can both claim a review, as they can with the pull requests' file.
- **Post marks first.** The notes are marked as posted, under the lock, before the comment is written, so a second click cannot post them again while the first waits for the forge. A failure that says nothing was posted takes the marks back; a timeout keeps them and says the comment may be there.
- `$MOLLY_HOME/review/reviews.json` holds the reviews (at most 300 entries, 200 ids per list), written by temporary file and rename, mode 0600.

## Where it is

| What | Where |
| --- | --- |
| Contract, parsing of the reply, `plain`, Fix and comment text, settings reading | `packages/schema/src/molly-review.ts`, RPC methods in `molly-git.ts` |
| Reviewer: price, budget, cut, model choice, one review, queue and worker | `packages/core/src/plugin/molly/pr-review.ts`, `pr-review.txt` (the frame) |
| Store and settings | `pr-review-store.ts`, `pr-review-settings.ts` |
| Trigger, handlers, comment | `git.ts`, `git-cli.ts` (`diff`, `comment`), `forge/` |
| Window | `packages/app/src/quiet/git/` (`review.tsx`, `state.ts`, `view.ts`), Settings in `quiet/settings/models*.ts(x)` |
| Tests | `packages/core/test/plugin/molly/pr-review.test.ts`, `git-rpc.test.ts`, `git-cli.test.ts` (the 406); `packages/schema/test/molly-review.test.ts`; `packages/app/src/quiet/git/view.test.ts`; `packages/app/e2e/regression/quiet-git-review.spec.ts`, `quiet-review-settings.spec.ts` |

## Known limits

- The review sees the diff, not the repository: it cannot tell that a name is used elsewhere. Treat the notes as a second pair of eyes, not a verdict.
- A GitLab diff longer than 5 pages is read in part, and the panel says so.
- It runs only while the window (or the server's own look) asks for the pull request's status; a closed app does not review.
- The comment posted to GitLab and GitHub is a plain pull-request comment, not an inline review thread.
