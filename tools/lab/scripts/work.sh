#!/bin/bash
# A task of the lab's worked on by this machine's coding agent (#224):
#   tools/lab/scripts/work.sh <task-dir> <task's number> <branch> <base> <turns>
# <task-dir> has TASK.md (the task and what was said in its thread) and PACKAGE.md (the lab's
# package), written by the lab's agent here, which runs this. What it is asked is words: the
# task's branch, the branch it is cut from and a number. The command is this script's own.
#
# The work is done in a clone of this repository beside it and not in it
# (build/lab/agent/work/task-<n>, kept between a task's rounds and until its work is at the
# remote), on the task's branch: the one
# at the remote where there is one, else cut from the base at the remote.
#
# The coding agent: the machine's kind of it, LAB_WORKER (default vibe): Mistral Vibe ("vibe",
# 3.x) in its headless mode, or OpenAI Codex ("codex") in its non-interactive mode, `codex exec`.
# tools/lab/src/kinds.ts is the one place that knows a kind: how it is found and its version
# read, the run script it is started with (written here per kind), how its limits are kept, how
# what it says reaches this folder's log, how the round's cost is read from what it leaves, and
# how it is stopped. A command that is no known kind is started in Vibe's form, as before kinds
# were known (LAB_WORKER_SH names a script run in its place, below). Each kind takes the most
# turns the task gives and its minutes at most (an hour unless the task says; LAB_WORKER_SECONDS
# says otherwise for all): Vibe by its own flags, Codex by a watchdog in its run script (it has
# no time-limit flag; its turns are kept as the steps counted from its events when the round's
# cost is read). Its tool calls are approved without asking (Vibe: LAB_WORKER_APPROVAL=
# auto-approve unless said; Codex: approval_policy=never with -s danger-full-access, so that
# scripts/docker.sh runs): nobody is there to ask. LAB_WORKER_ARGS adds to its arguments
# (--max-price 2, --model …); Codex's model is otherwise the machine's own configuration's.
# LAB_WORKER_SH names a script run in its place as "<script> <task-dir> <clone> <prompt-file>
# <turns>".
#
# The round's folder keeps worker.json (the kind, the command and its version, the run's start
# and end), written by kinds.ts around the run; src/dash/work.ts reads a round's cost from it
# and from what the coding agent left (Vibe: vibe/export.json and its stream; Codex: its JSON
# events in stream.jsonl).
#
# The coding agent runs in a tmux session named lab-task-<n> where the machine has tmux, to be
# attached to and watched: tmux -L lab-task-<n> attach -r. Each round's session is on a tmux server
# of its own (the socket named as the session), never on the one the machine's owner works in:
# whatever a coding agent does to the tmux it finds itself in, even ending its server, ends its
# own round alone: the owner's sessions and other agents' rounds are on other servers. The legs'
# lines — the tmux leg, the fetch with its time limit, the branch's tracking at origin, and the
# bot's own submodules — are functions in tools/lab/scripts/work-legs.sh, sourced here and by
# tools/lab/test/work.ts, which runs the very lines so that the two cannot drift.
#
# In <task-dir> afterwards: worker.log (what was said, this script's and the coding agent's),
# worker.json (the kind, the command and its version, the run's start and end), what the coding
# agent wrote there (REPORT.md, or QUESTION.md where it needs a decision), and result.json: the
# branch, its last commit, how many commits it is past the base, and whether the remote has it.
set -uo pipefail
# LAB_UNDER_WAITER (src/restart.ts) marks a process as the lab's agent's or server's working
# process under its waiter: on an update it ends, expecting the waiter above to start the next in
# its place. The coding agent is under no waiter, and a process that merely inherited the variable
# ends on an update with nothing above it to start it again — so work.sh does not pass it on.
# Taken out here, before the round's tmux server is started (a fresh server takes this script's
# environment whole, which is how D2_IMAGE_TAG and D2_CCACHE_DIR reach the coding agent: they go
# on reaching it) and before the coding agent is started directly.
unset LAB_UNDER_WAITER
cd "$(dirname "$0")/../../.."
ROOT="$PWD"
dir="${1:-}" id="${2:-}" branch="${3:-}" base="${4:-}" turns="${5:-}" minutes="${6:-60}"
[[ "$minutes" =~ ^[1-9][0-9]{0,2}$ ]] && [ "$minutes" -le 600 ] || minutes=60
[ -d "$dir" ] && [[ "$id" =~ ^[1-9][0-9]{0,8}$ ]] && [[ "$branch" =~ ^(feature|fix|docs|task)/[A-Za-z0-9][A-Za-z0-9._-]{0,80}$ ]] \
  && [[ "$base" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]{0,80}$ ]] && [[ "$turns" =~ ^[1-9][0-9]{0,2}$ ]] && [ "$turns" -le 300 ] \
  || { echo "work.sh <task-dir> <task's number> <branch> <base> <turns>" >&2; exit 2; }
case "$branch$base" in *..*) echo "work.sh: no .. in a branch's name" >&2; exit 2 ;; esac
dir="$(cd "$dir" && pwd)"
[ -f "$dir/TASK.md" ] && [ -f "$dir/PACKAGE.md" ] || { echo "work.sh: $dir has no TASK.md and PACKAGE.md"; exit 2; }
# The round's worker pid (proposal 84): an agent that starts again while this script still runs
# takes the round up — its notes relayed, its report sent when it ends. The lab's agent writes the
# same file around the run and takes it away once the round's end is at the lab; while it is
# there, the round's end has not been brought to the lab.
echo $$ > "$dir/worker.pid"

. "$ROOT/tools/lab/scripts/at-common.sh"
. "$ROOT/tools/lab/scripts/work-legs.sh"
clone="$ROOT/build/lab/agent/work/task-$id"
url="$(git remote get-url origin)" || { echo "work.sh: this checkout has no remote named origin"; exit 3; }
if [ ! -d "$clone/.git" ]; then
  rm -rf "$clone"
  mkdir -p "$(dirname "$clone")"
  git clone --quiet --local --no-checkout "$ROOT" "$clone" || exit 3
  git -C "$clone" remote set-url origin "$url"
fi
# (The remote is asked up to three times, each fetch under a time limit: a moment's loss of the
# network is not the task's end, and a hung fetch is not waited out for ever.)
fetch_remote "$clone" || { echo "work.sh: the remote was not reached"; exit 3; }
git -C "$clone" rev-parse -q --verify "origin/$base^{commit}" >/dev/null || { echo "work.sh: the remote has no branch $base"; exit 3; }
if git -C "$clone" rev-parse -q --verify "refs/heads/$branch" >/dev/null; then
  # (A round after the first: the work so far is here. What the remote has of it is merged in.)
  git -C "$clone" checkout --quiet "$branch" || exit 3
  if git -C "$clone" rev-parse -q --verify "origin/$branch^{commit}" >/dev/null; then
    git -C "$clone" merge --quiet --ff-only "origin/$branch" 2>/dev/null || echo "work.sh: the remote's $branch and the clone's have parted: the clone's is worked on, and the worker is to merge the remote's"
  fi
elif git -C "$clone" rev-parse -q --verify "origin/$branch^{commit}" >/dev/null; then
  git -C "$clone" checkout --quiet -b "$branch" "origin/$branch" || exit 3
else
  git -C "$clone" checkout --quiet -b "$branch" "origin/$base" || exit 3
fi
# (The branch tracks its own name at origin, so that a bare `git push` in the clone goes to the
# task's branch and nowhere else — not to the base it was cut from, which a branch cut from
# origin/$base tracks by default: proposal 164.)
branch_tracks_itself "$clone" "$branch" || { echo "work.sh: the branch's tracking was not set"; exit 3; }
# (A round after the first has them already: asked for again only where one is not checked out
# at what the branch names.)
if git -C "$clone" submodule status 2>/dev/null | grep -v '/kolbot\|/d2bs' | grep -q '^[-+]'; then
  submodules_at "$clone" || { echo "work.sh: the submodules were not checked out"; exit 3; }
fi
# (The bot's own submodules — third_party/kolbot and third_party/d2bs, which .gitmodules marks
# update = none so that the leg above leaves them out — brought in at their pinned commits where
# a source gives them; where none does, the leg says so in one line and the round goes on: a
# task that needs them says so itself. Proposal 179.)
bot_submodules_at "$clone" "$ROOT"
echo "work.sh: task $id in $clone on $branch (at $(git -C "$clone" rev-parse --short=12 HEAD), from $base)"

prompt="$dir/PROMPT.md"
cat > "$prompt" <<EOF
You are a worker of this project's lab, on the machine $(hostname -s).

1. Read $dir/PACKAGE.md: who you are here, the rules, how to work. All of it, first.
2. Read $dir/TASK.md: your task, and what has been said about it.
3. Do the task in this folder. It is a clone of the repository on the task's branch, $branch.
   The game's files and the saves are not in it: they are at $ROOT/dist/game and $ROOT/dist/save.
   Give those paths to a lane that asks for them, and copy nothing out of them.
4. As you go, say what you are at: append a short note to $dir/NOTES.md, a blank line after
   each. Each note is put in the task's thread for the owner and the chief to read. A few
   notes for a task, at its turns: what you found, what you chose, what you are about to run.
5. When the task is done, write $dir/REPORT.md as the package says a report is written.
   If you need a decision that is not yours to take, write the question in $dir/QUESTION.md
   in place of a report, and stop. Write one of the two, never both.
6. If, while you work, you see something the lab or the project should have and does not (a
   feature, a tool, a check, a fix outside your task), do not build it: propose it. Append to
   $dir/PROPOSALS.md a heading "## <what, in a line>", under it a line "About: lab" or
   "About: 3ds-d2", then a few sentences: what, why, and what it would cost. The chief decides
   each, or passes it to the owner. None is fine: propose what you would stand behind.
EOF

rm -f "$dir/REPORT.md" "$dir/QUESTION.md" "$dir/NOTES.md" "$dir/PROPOSALS.md"
# The emulators running before the task: one that is there after it and was not before is the
# task's own, to be ended with it (an Azahar whose program hangs or faults does not end by
# itself, nor when asked, and stays at work on the machine).
emus() { ps axo pid=,command= | grep -i '[a]zahar\(\.app/Contents/MacOS/\|\.AppImage\|[^ ]*\.exe\)' | awk '{print $1}' | sort -n; }
emus_before="$(emus)"
if [ -n "${LAB_WORKER_SH:-}" ]; then
  "$LAB_WORKER_SH" "$dir" "$clone" "$prompt" "$turns"; code=$?
else
  worker="${LAB_WORKER:-vibe}"
  command -v "$worker" >/dev/null || { echo "work.sh: no coding agent \"$worker\" on this machine (LAB_WORKER names vibe or codex, LAB_WORKER_SH a script)"; exit 4; }
  # The kind: tools/lab/src/kinds.ts knows it (one place). A command that is no known kind keeps
  # the form it had before kinds were known: Vibe's.
  kind="$(node "$ROOT/tools/lab/src/kinds.ts" kind "$worker" 2>/dev/null)"
  if [ -z "$kind" ]; then
    kind=vibe
    echo "work.sh: \"$worker\" is no known kind of coding agent (vibe, codex): started in Vibe's form (LAB_WORKER_SH names a script for another form)"
  fi
  seconds="${LAB_WORKER_SECONDS:-$((minutes * 60))}"
  [[ "$seconds" =~ ^[1-9][0-9]*$ ]] || seconds=$((minutes * 60))
  # The run script is the kind's own, written by kinds.ts; what it leaves in the folder (the
  # stream, the session's log, the status, worker.json around the run) is read as before.
  node "$ROOT/tools/lab/src/kinds.ts" run-sh "$kind" "$dir" "$clone" "$prompt" "$turns" "$seconds" "$ROOT" "$worker" \
    || { echo "work.sh: the run script was not written"; exit 4; }
  chmod +x "$dir/run.sh"
  node "$ROOT/tools/lab/src/kinds.ts" begin "$dir" "$kind" "$worker" || { echo "work.sh: the round was not marked"; exit 4; }
  rm -f "$dir/status"; : > "$dir/session.log"
  # The session: in tmux where this machine has it (LAB_WORKER_TMUX=0: not), under the task's
  # name, so that it can be attached to and watched while it runs:
  #   tmux -L lab-task-<n> attach -r       (-r: to look, without a hand on it)
  session="lab-task-$id"
  if [ "${LAB_WORKER_TMUX:-1}" != 0 ] && command -v tmux >/dev/null; then
    round_tmux_start "$session" "$dir/run.sh" || { echo "work.sh: tmux did not start the session"; exit 4; }
    echo "work.sh: the coding agent runs in the tmux session $session on $(hostname -s): tmux -L $session attach -r"
    tail -n +1 -f "$dir/session.log" & tailer=$!
    # (Stopped from outside, a cancel: the session with it, and the tailer too — nothing of the
    # round is left running.)
    trap 'round_tmux_end "$session"; kill "$tailer" 2>/dev/null; wait "$tailer" 2>/dev/null; echo "work.sh: stopped: the session is ended"; exit 143' TERM INT
    round_tmux_wait "$session"
    sleep 1; kill $tailer 2>/dev/null; wait $tailer 2>/dev/null
    trap - TERM INT
  else
    "$dir/run.sh"
  fi
  code="$(cat "$dir/status" 2>/dev/null || echo 1)"
  node "$ROOT/tools/lab/src/kinds.ts" end "$dir" 2>/dev/null || true
fi
echo "work.sh: the coding agent ended with status $code"
# What the task started and left running. An emulator whose command line names the task's own
# clone or folder is the task's without doubt: told to end, and killed if it has not. Any other
# that appeared meanwhile is said and left: it may be someone else's.
for pid in $(emus); do
  echo "$emus_before" | grep -qx "$pid" && continue
  line="$(ps -o command= -p "$pid" 2>/dev/null || true)"
  case "$line" in
  *"$clone"*|*"$dir"*)
    kill "$pid" 2>/dev/null || true
    for _ in 1 2 3 4 5; do sleep 1; kill -0 "$pid" 2>/dev/null || break; done
    kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null
    echo "work.sh: an emulator the task left running was ended (pid $pid)" ;;
  *) echo "work.sh: an emulator appeared while the task ran and is not of its clone: left running (pid $pid: ${line:0:120})" ;;
  esac
done

commit="$(git -C "$clone" rev-parse HEAD)"
ahead="$(git -C "$clone" rev-list --count "origin/$base..HEAD" 2>/dev/null || echo 0)"
at_remote="$(git -C "$clone" ls-remote origin "refs/heads/$branch" 2>/dev/null | cut -f1)"
pushed=false; [ -n "$at_remote" ] && [ "$at_remote" = "$commit" ] && pushed=true
printf '{"branch":"%s","commit":"%s","commits":%s,"pushed":%s}\n' "$branch" "$commit" "$ahead" "$pushed" > "$dir/result.json"
echo "work.sh: $branch at ${commit:0:12}, $ahead past $base, $([ $pushed = true ] && echo "at the remote" || echo "not at the remote")"
# A clone is half a GB. One whose work is all at the remote, with its report written, is let go
# of; of the others the three used last are kept (work that is not pushed is in its clone alone:
# a fourth is said, not removed).
touch "$clone/.lab-used"
if [ $pushed = true ] && [ -s "$dir/REPORT.md" ]; then
  echo "work.sh: its work is at the remote: letting go of the clone"
  rm -rf "$clone"
fi
ls -dt "$ROOT"/build/lab/agent/work/task-*/.lab-used 2>/dev/null | tail -n +4 | while read -r used; do
  echo "work.sh: $(dirname "$used") is an older task's clone with work that was not pushed: still there"
done
exit $code
