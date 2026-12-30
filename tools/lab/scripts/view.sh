#!/bin/bash
# A view of a proposal of the chief's, given to this machine's coding agent (#224):
#   tools/lab/scripts/view.sh <view-dir> <proposal's number> <turns> <minutes>
# <view-dir> has PROMPT.md (the proposal's words and the asking), written by the lab's agent
# here, which runs this. The coding agent runs in the view's own folder — not in a clone and not
# in this checkout — with small limits, and answers in ANSWER.md there. It is advice only:
# nothing is decided by it, and no work is done in the round.
#
# The coding agent is the machine's kind of it, LAB_WORKER (default vibe), started as
# tools/lab/scripts/work.sh starts it (tools/lab/src/kinds.ts writes the run script), with the
# view's turns and minutes at most (LAB_WORKER_SECONDS says otherwise for all). LAB_WORKER_SH
# names a script run in its place as "<script> <view-dir> <proposal> <turns> <minutes>".
# The round's folder keeps worker.json (the kind, the command and its version, the run's start
# and end), written by kinds.ts around the run; the lab reads the round's cost from it and from
# what the coding agent left, as a task's round's.
set -uo pipefail
cd "$(dirname "$0")/../../.."
ROOT="$PWD"
dir="${1:-}" id="${2:-}" turns="${3:-}" minutes="${4:-}"
[[ "$id" =~ ^[1-9][0-9]{0,8}$ ]] && [[ "$turns" =~ ^[1-9][0-9]{0,2}$ ]] && [ "$turns" -le 300 ] \
  && [[ "$minutes" =~ ^[1-9][0-9]{0,2}$ ]] && [ "$minutes" -ge 5 ] && [ "$minutes" -le 600 ] \
  || { echo "view.sh <view-dir> <proposal's number> <turns> <minutes>" >&2; exit 2; }
dir="$(cd "$dir" && pwd)"
[ -f "$dir/PROMPT.md" ] || { echo "view.sh: $dir has no PROMPT.md" >&2; exit 2; }

if [ -n "${LAB_WORKER_SH:-}" ]; then
  "$LAB_WORKER_SH" "$dir" "$id" "$turns" "$minutes"; code=$?
else
  worker="${LAB_WORKER:-vibe}"
  command -v "$worker" >/dev/null || { echo "view.sh: no coding agent \"$worker\" on this machine (LAB_WORKER names vibe or codex, LAB_WORKER_SH a script)" >&2; exit 4; }
  # The kind: tools/lab/src/kinds.ts knows it (one place). A command that is no known kind keeps
  # the form it had before kinds were known: Vibe's.
  kind="$(node "$ROOT/tools/lab/src/kinds.ts" kind "$worker" 2>/dev/null)"
  if [ -z "$kind" ]; then
    kind=vibe
    echo "view.sh: \"$worker\" is no known kind of coding agent (vibe, codex): started in Vibe's form (LAB_WORKER_SH names a script for another form)"
  fi
  seconds="${LAB_WORKER_SECONDS:-$((minutes * 60))}"
  [[ "$seconds" =~ ^[1-9][0-9]*$ ]] || seconds=$((minutes * 60))
  # The run script is the kind's own, written by kinds.ts; the coding agent's working folder is
  # the view's own folder (the run script's <clone> place), so it touches nothing of the checkout.
  node "$ROOT/tools/lab/src/kinds.ts" run-sh "$kind" "$dir" "$dir" "$dir/PROMPT.md" "$turns" "$seconds" "$ROOT" "$worker" \
    || { echo "view.sh: the run script was not written" >&2; exit 4; }
  chmod +x "$dir/run.sh"
  node "$ROOT/tools/lab/src/kinds.ts" begin "$dir" "$kind" "$worker" || { echo "view.sh: the round was not marked" >&2; exit 4; }
  rm -f "$dir/status"; : > "$dir/session.log"
  "$dir/run.sh"
  code="$(cat "$dir/status" 2>/dev/null || echo 1)"
  node "$ROOT/tools/lab/src/kinds.ts" end "$dir" 2>/dev/null || true
fi
echo "view.sh: the coding agent ended with status $code"
exit $code
