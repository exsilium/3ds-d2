# Sourced by work.sh and by tools/lab/test/work.ts (#224, proposal 158): the legs of a round, as
# functions both run, so that the script and its test cannot drift. Bash 3.2, as macOS has it.
#
# ltmux <socket> <args...>: tmux on the server whose socket is named <socket>, with TMUX and
#   TMUX_PANE taken out. A tmux server for this round alone — the socket named as the session —
#   and a worker started from inside somebody's tmux does not reach that one.
#
# round_tmux_start <session> <command> [<arg>...]: the round's tmux leg, started. Any server on
#   the socket named as the session is ended first (round_tmux_end), so that the session comes up
#   on a fresh server: a fresh server takes the environment of the process that starts it, which
#   is how the coding agent inside sees what the lab's agent set for everything it starts
#   (D2_IMAGE_TAG, D2_CCACHE_DIR). The command then runs detached in a new session of that name
#   (-x 200 -y 50). Returns nonzero where tmux did not start the session.
#
# round_tmux_wait <session>: wait while the session is there, then end the round's server
#   (round_tmux_end): the server and its socket are gone after, nothing else touched.
#
# round_tmux_end <session>: end the round's tmux server by its socket's name — where a round is
#   stopped from outside, at a round's start (a server left from an earlier round), and at the
#   end of round_tmux_wait. tmux leaves its socket file behind on some builds; where no server
#   answers on the socket any more, the file of this socket is removed, by its name.
#
# run_limited <seconds> <command> [<arg>...]: the command under a time limit — macOS has no
#   timeout(1). Where the command still runs after <seconds>, a watcher ends its own process
#   group (TERM, then KILL five seconds later); nothing is ended by name. Returns the command's
#   status — 143 or 137 where the limit ended it.
#
# fetch_remote <clone> [<seconds>]: the remote asked up to three times, each fetch under the
#   limit (90 seconds unless given) — a fetch that hangs counts as a failed try and the next is
#   made, after a wait of 10 then 20 seconds (none after the last: there is no next try).
#   Returns 0 where a fetch succeeded, 3 where none did.
#
# branch_tracks_itself <clone> <branch>: the clone's branch tracks its own name at origin, so
#   that a bare `git push` in the clone goes to origin/<branch> and nowhere else — never to the
#   base the branch was cut from. (A branch cut with `git checkout -b <branch> origin/<base>`
#   tracks the base by default, and a bare push would send the task's commits to the base
#   branch: proposal 164.) Where origin/<branch> is there, the upstream is set to it. Before the
#   first push it is not there yet and cannot be tracked: the branch is left tracking nothing —
#   any tracking the checkout gave it, the base's above all, is taken out — and push.default
#   with the branch's own config say where a bare push goes instead. Returns nonzero where the
#   tracking was not set.

ltmux() {
  local socket="$1"; shift
  env -u TMUX -u TMUX_PANE tmux -L "$socket" "$@"
}

round_tmux_end() {
  local session="$1" sock try
  ltmux "$session" kill-server 2>/dev/null || true
  sock="${TMUX_TMPDIR:-/tmp}/tmux-$(id -u)/$session"
  # (Where no server answers on the socket any more, the file tmux left behind is this round's
  # own to remove. Where one still answers, the file stays: it is a live server's.)
  for try in 1 2 3 4 5; do
    ltmux "$session" ls >/dev/null 2>&1 || { rm -f "$sock"; return 0; }
    sleep 1
  done
}

round_tmux_start() {
  local session="$1"; shift
  round_tmux_end "$session"
  ltmux "$session" new-session -d -s "$session" -x 200 -y 50 "$@"
}

round_tmux_wait() {
  local session="$1"
  while ltmux "$session" has-session -t "$session" 2>/dev/null; do sleep 1; done
  round_tmux_end "$session"
}

run_limited() {
  local limit="$1"; shift
  # (Job control in this subshell: the command runs in a process group of its own, so that the
  # watcher ends the command and its children and nothing else — nothing is ended by name. wait
  # with its stderr taken out keeps bash's job notices out of the way.)
  ( set -m
    "$@" &
    pid=$!
    ( sleep "$limit"
      kill -TERM -"$pid" 2>/dev/null
      sleep 5
      kill -KILL -"$pid" 2>/dev/null
    ) &
    watcher=$!
    wait "$pid" 2>/dev/null; code=$?
    kill -TERM -"$watcher" 2>/dev/null
    wait "$watcher" 2>/dev/null
    exit "$code"
  )
}

fetch_remote() {
  local clone="$1" limit="${2:-90}" try
  # (The remote is asked up to three times: a moment's loss of the network is not the task's end,
  # and a fetch that hangs is not waited out for ever — the try is ended at the limit and counts
  # as a failed one. No sleep after the last try: there is no next try to back off for.)
  for try in 1 2 3; do
    run_limited "$limit" git -C "$clone" fetch --quiet --prune origin && return 0
    echo "work.sh: the remote was not reached (try $try of 3)"
    if [ "$try" -lt 3 ]; then sleep $((try * 10)); fi
  done
  return 3
}

branch_tracks_itself() {
  local clone="$1" branch="$2"
  if git -C "$clone" rev-parse -q --verify "refs/remotes/origin/$branch" >/dev/null 2>&1; then
    git -C "$clone" branch --set-upstream-to="origin/$branch" "$branch" >/dev/null
  else
    # (Before the first push there is no origin/<branch> to track: what the checkout set — the
    # base's tracking — is taken out, and a bare push is aimed at the branch's own name.)
    git -C "$clone" config --unset-all "branch.$branch.remote" 2>/dev/null || true
    git -C "$clone" config --unset-all "branch.$branch.merge" 2>/dev/null || true
    git -C "$clone" config push.default current &&
    git -C "$clone" config "branch.$branch.pushRemote" origin
  fi
}
