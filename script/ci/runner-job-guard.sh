#!/bin/bash
# Pre-job hook for the self-hosted runner `workstation-molly` (the runner's ACTIONS_RUNNER_HOOK_JOB_STARTED).
#
# The repository is public, and a pull request from a fork runs its own copy of the workflows, so it can write
# `runs-on: [self-hosted, molly]` itself. Nothing in a workflow file can stop that; this hook runs on the runner,
# before any step, and refuses the job when it does not come from this repository's own code.
#
# INSTALL a copy OUTSIDE the runner's _work folder (a file under _work can be replaced by a pull request):
#   install -m 0755 script/ci/runner-job-guard.sh ~/actions-runner-molly/hooks/job-started.sh
#   echo "ACTIONS_RUNNER_HOOK_JOB_STARTED=$HOME/actions-runner-molly/hooks/job-started.sh" >> ~/actions-runner-molly/.env
#   (cd ~/actions-runner-molly && ./svc.sh stop && ./svc.sh start)
# Re-copy it after every change to this file. The copy, not this file, is what runs.
#
# A non-zero exit fails the job before it starts. The hook only reads the event payload that the runner downloaded.
set -u

ALLOWED_REPOSITORY="mollykitten/molly"
PYTHON="${RUNNER_JOB_GUARD_PYTHON:-/usr/bin/python3}"

deny() {
  echo "runner-job-guard: refusing this job: $*" >&2
  exit 1
}

event="${GITHUB_EVENT_NAME:-}"
repository="${GITHUB_REPOSITORY:-}"
payload="${GITHUB_EVENT_PATH:-}"

[ -n "$event" ] || deny "GITHUB_EVENT_NAME is not set"
[ -n "$repository" ] || deny "GITHUB_REPOSITORY is not set"
[ -n "$payload" ] && [ -f "$payload" ] || deny "GITHUB_EVENT_PATH is not set or the file is missing"

lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }

[ "$(lower "$repository")" = "$(lower "$ALLOWED_REPOSITORY")" ] ||
  deny "this runner serves only $ALLOWED_REPOSITORY, not $repository"

# Which payload field names the repository whose code the job runs, per event. Empty: the event carries no foreign code.
case "$event" in
  pull_request | pull_request_target | pull_request_review | pull_request_review_comment)
    field="pull_request.head.repo.full_name" ;;
  workflow_run)
    field="workflow_run.head_repository.full_name" ;;
  issue_comment)
    # A comment on a pull request does not say where the pull request comes from; the payload has no head repository.
    field="issue_comment" ;;
  *)
    field="" ;;
esac

[ -n "$field" ] || exit 0

# python3 -I: no site packages, no PYTHON* variables, nothing from the current folder.
head_repository="$("$PYTHON" -I - "$payload" "$field" <<'PY'
import json, sys
path, field = sys.argv[1], sys.argv[2]
try:
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
except Exception:
    print("__unreadable__")
    sys.exit(0)
if field == "issue_comment":
    issue = data.get("issue")
    # A plain issue comment carries no pull request code; a comment on a pull request cannot be checked.
    print("__pull_request_comment__" if isinstance(issue, dict) and "pull_request" in issue else "__plain_issue__")
    sys.exit(0)
node = data
for key in field.split("."):
    node = node.get(key) if isinstance(node, dict) else None
print(node if isinstance(node, str) else "__missing__")
PY
)" || deny "python ($PYTHON) failed to read the event payload"
[ -n "$head_repository" ] || deny "python ($PYTHON) printed nothing for the $event payload"

case "$head_repository" in
  __unreadable__) deny "the event payload for $event cannot be read" ;;
  __missing__) deny "the $event payload has no $field (a deleted fork?), so its origin cannot be checked" ;;
  __pull_request_comment__) deny "a comment on a pull request ($event) cannot be traced to a repository" ;;
  __plain_issue__) exit 0 ;; # a comment on a plain issue
esac

[ "$(lower "$head_repository")" = "$(lower "$repository")" ] ||
  deny "$event comes from $head_repository, not from $repository; code from forks does not run on this machine"

exit 0
