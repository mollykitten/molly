# Background review of a session's pull request

While a session's pull request is open, an independent model reads the diff of every new head commit in the background and leaves notes. The window shows how many in the pull request's chip and lists them in its popover. Nothing is sent to the pull request and nothing is sent to the agent unless the person clicks.

## What the window shows

- **Chip.** A count next to the pull request ("2 notes"), red when one of them is important. No verdict, no pass or fail.
- **Popover, "Review" group.** One line per note: a severity dot, the title, `file:line` and the model's explanation. Every note starts ticked; untick what you do not want to use.
  - **Fix** sends the ticked notes to the session's agent as your own message.
  - **Post** writes the ticked notes to the pull request as one comment. It asks first, and the server checks again that the pull request and the commit are the ones you saw. Notes already posted say so and are not posted twice. A review of an older commit cannot be posted.
  - **Dismiss** drops the ticked notes for this pull request. A new commit does not bring them back (a note is identified by a hash of its file, line and title).
  - **Review again** reads the current commit now, even if it was read before.
- **States.** "Reading <sha>…", "Nothing to note on <sha>", or a sentence about why nothing was read (no model, over the limit, the diff could not be read, an unreadable answer). A diff longer than the limit is cut at a line boundary and the group says the review read the first part.
- **Settings → Models → Pull request review.** On or off, the model, and the limit for one review in dollars.

## When it runs

- A look at the pull request (the window's poll, or linking one) schedules a review when the head commit has none yet. The worker runs one review at a time, and the newest request per session wins.
- A review that did not run for a reason that can pass (no network, no model, a spend cap, an error) is tried again after 10 minutes; a `running` entry that nobody finished is taken over after 15 minutes. A commit whose call ended in an error three times is left alone until you click "Review again" (a call can be billed even when it fails). A review that read the diff and could not use the answer (`unreadable`) is not repeated for the same commit.
- "Review again" that cannot run (no network, the provider is down) keeps the notes the earlier review of that commit found.
- The default is on, with a cheap model of another family than the work's and a limit of $0.05 per review.
- **Quietly off.** Without a network, without a connected model or with the review switched off the group shows one sentence (or nothing) and no error. Nothing is retried in a loop.

## Cost and the model

- The price comes from the catalog (the dearest tier; an unknown price counts as $3 in and $15 out per million tokens). From the limit the server computes how many characters of diff the call may carry (output 2,000 tokens, at most 60% of the model's context, at most 200,000 characters). A diff over that is cut, never sent whole. If even the smallest useful part costs more than the limit, the review is skipped with `limit`.
- The model is the one in Settings, or chosen: a cheap model of another family than the session's. **Seat-based providers are never used** (the Claude subscription `claude-agent`, `github-copilot`, `google-ai-plan`): a call there has no price to hold a limit against. A model whose name says it reasons (`o1`..`o9`, `r1`, `reasoner`, `thinking`) is not chosen either.
- One review is one model call. A call that a spend cap refuses is skipped (`cap`); an unreadable answer is skipped (`unreadable`); no second model is tried.
- **What the limit does not hold:** the generate API has no cap on the reply, so the limit covers the input and an assumed 2,000-token reply. A model that writes much more than that costs more than the limit says, and 3 characters per token is a low guess for minified code or CJK text. The name filter above is a guard, not a guarantee.
- **Where the diff goes.** OpenCode's own free hosted models need no key, so they are used only when you pick one in Settings. With no model set in Settings, the diff of a private repository can go to whichever other provider you have connected (the log names it on every call, and the panel shows the model after the review). Pick a model in Settings, or switch the review off, if that is not what you want.
- Tests never call a model: `packages/core/script/test.ts` sets `MOLLY_PR_REVIEW=off`, and the review tests use a scripted model.

## Settings and who may change what

- The person's file is `$MOLLY_HOME/review/settings.json` (read and written only by the plugin).
- A repository may add `.molly/review.json`. It can switch the review **off** and **lower** the limit. It cannot switch the review on, choose a model or raise the limit: a repository must not pick where the person's diff goes.
- `MOLLY_PR_REVIEW=off` (`0`, `false`, `no`) beats everything.

## Security

- **Nothing happens by itself.** The review reads and stores. Posting and Fix are clicks; the RPC methods (`reviews`, `reviewNow`, `reviewDismiss`, `reviewPost`, `reviewSettings`, `setReviewSettings`) are on `molly.git` and, like the rest of it, out of an agent's and Code Mode's reach.
- **The diff is untrusted text.** It goes to the model inside `<untrusted_diff>` with `<`, `>` and `&` escaped, after the secret redactor, under a fixed frame that says to read it as data. The reply is parsed into at most 12 notes with limits per field. Every field is made one line of plain text: links (`http(s)`, `ftp`, `mailto`, `www.`) and images become their text or are removed, `@name` mentions and `#123` cross-references are broken, HTML tags, control and bidi characters and line breaks are removed, and a file is a path with no spaces or markup. A line that starts with `/` is a command on GitLab, so no field can start a line. A model's note is shown as text. The reply is not run through the secret redactor (the diff is, before it leaves).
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
| Tests | `packages/core/test/plugin/molly/pr-review.test.ts`, `git-rpc.test.ts`; `packages/schema/test/molly-review.test.ts`; `packages/app/src/quiet/git/view.test.ts`; `packages/app/e2e/regression/quiet-git-review.spec.ts` |

## Known limits

- The review sees the diff, not the repository: it cannot tell that a name is used elsewhere. Treat the notes as a second pair of eyes, not a verdict.
- A GitLab diff longer than 5 pages is read in part, and the panel says so.
- It runs only while the window (or the server's own look) asks for the pull request's status; a closed app does not review.
- The comment posted to GitLab and GitHub is a plain pull-request comment, not an inline review thread.
