# Sourced by package-at.sh and tests-at.sh: a named commit checked out beside this checkout (#195, #210).
#   checkout_at <commit> [<slot>]   sets full (the whole hash) and wt (the clone's folder, from $ROOT)
#   used_at                  marks the clone used now, and lets go of all but the two used last
#   submodules_at <clone>    the submodules a build reads, in a clone of this repository
# With a slot the clone is build/lab/agent/checkouts/<slot>, one folder whatever the commit: what
# was built there for the commit before is still there, and a build makes again only what the
# commit changed (the tests' lanes, #210: a clone made anew for each commit built everything again,
# 42 minutes of it). Without one it is the commit's own folder, kept as that commit's (a package).
# The commit is checked out in a clone of this repository made beside it (build/lab/agent/checkouts/
# <commit>: a local clone, its objects shared with this one's), with the submodules a build needs.
# This checkout is not touched: its branch, its changes and the lab's own scripts stay as they are.
# (A clone and not a worktree: a build runs in a container that sees the folder alone, and a
# worktree's submodules keep their repositories outside it, in this checkout's .git.)
checkout_at() {
  local commit="$1" slot="${2:-}" key sub name
  git cat-file -e "$commit^{commit}" 2>/dev/null || git fetch --quiet origin
  full="$(git rev-parse --verify "$commit^{commit}")" || { echo "no commit $commit here or at origin"; return 3; }
  wt="build/lab/agent/checkouts/${slot:-${full:0:12}}"
  echo "commit $full in $wt"
  if [ ! -d "$wt/.git" ]; then
    rm -rf "$wt"
    mkdir -p "$(dirname "$wt")"
    git clone --quiet --local --no-checkout "$ROOT" "$wt" || return 3
  fi
  # (A commit fetched after the clone was made is in this checkout and not yet in the clone.)
  git -C "$wt" cat-file -e "$full^{commit}" 2>/dev/null || git -C "$wt" fetch --quiet "$ROOT" "$full" || return 3
  git -C "$wt" checkout --quiet --detach "$full" || return 3
  [ "$(git -C "$wt" rev-parse HEAD)" = "$full" ] || { echo "$wt is not at $full"; return 3; }
  submodules_at "$wt" || return 3
}
# submodules_at <clone>: the submodules a build reads, each from this checkout's own copy where it
# has one (nothing, or little, is fetched); kolbot and D2BS are the lab's and stay out, as
# .gitmodules has them.
submodules_at() {
  local key sub name
  while read -r key sub; do
    name="${key#submodule.}"; name="${name%.path}"
    [ "$(git -C "$1" config -f .gitmodules "submodule.$name.update" || true)" = none ] && continue
    if [ -d "$ROOT/.git/modules/$name" ]; then
      # (--dissociate: its objects copied in, not pointed at where the container cannot see.)
      git -C "$1" submodule update --init --reference "$ROOT/.git/modules/$name" --dissociate "$sub" || return 3
    else
      git -C "$1" submodule update --init "$sub" || return 3
    fi
  done < <(git -C "$1" config -f .gitmodules --get-regexp '^submodule\..*\.path$')
}
used_at() {
  local used old
  touch "$wt/.lab-used"
  # The two used last are kept; one is a few GB once built. (A commit's own folders only: twelve
  # letters of its hash. A slot's folder is not let go of here.)
  ls -dt build/lab/agent/checkouts/*/.lab-used 2>/dev/null | grep -E '/checkouts/[0-9a-f]{12}/\.lab-used$' | tail -n +3 | while read -r used; do
    old="$(dirname "$used")"
    echo "letting go of $old"
    rm -rf "$old"
  done
}
