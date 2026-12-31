// The rule that chooses what becomes of a task whose machine started again in the middle of a
// round (task 85, #224): continue in the same clone, start again from the remote, or let go. One
// place, a pure function of two things — the scan (what the agent on the machine says it found:
// facts, never file contents — counts, names, commit ids) and the task (what the lab holds of
// it) — returning the outcome and its reason. The lab applies it where the agent's "began" call
// is answered (src/dash/work.ts, began), says the outcome and the reason in the task's thread,
// and tells the chief once. The chief and the owner can override it for an interrupted task from
// the Tasks page and the API (work.ts, recover).
//
// The outcomes:
//   continue     the task is still wanted and its clone is sound: the round is started again in
//                the same clone, as a new round of the same task.
//   start-again  the task is still wanted but the clone is not sound or not there: the clone is
//                put aside (not deleted) and a new one is made from the branch's remote tip.
//   let-go       the task is no longer wanted (cancelled or done at the lab while the machine was
//                away, its branch already merged into its base at the remote, or no such task at
//                the lab): nothing is started; the clone is kept where it holds work that is
//                nowhere else, and let go of otherwise.
//   waits        the task is wanted but was already recovered by itself once with no round ending
//                in between: a machine that keeps crashing does not spend rounds for nothing —
//                this interruption waits for the chief or the owner, both interruptions said.
//   leave        no round was running (the task is offered, waiting or failed): nothing to
//                recover, nothing done.
//
// "Still wanted" means the lab has the task at work, quiet or interrupted — not cancelled, not
// done — and its branch is not already merged into its base at the remote. "Sound" means a git
// repository that answers (git status works, no index lock held by a live process — a stale one
// is removed at the scan and said), git fsck --connectivity-only passes, HEAD is on the task's
// branch (not detached, not another), and the branch is at or ahead of its remote tip. Where the
// remote could not be reached at the scan (behind is not known) the clone is taken as it is —
// putting it aside would strand unpushed work in a clone the new round does not use, and the
// round's start fetches again either way.
export interface RecoveryScan {
  /** The round's worker: alive (taken up by the agent, no recovery), gone, or none started. */
  worker: "alive" | "gone" | "none";
  /** The clone as the scan found it; null: there is none (no repository, or the folder half made). */
  clone: null | {
    /** Whether the scan carried the soundness facts below (an agent of an older checkout says
     * none of them: the rule will not judge a clone it knows nothing of). */
    scanned: boolean;
    /** The branch HEAD is on; "" where not known. */
    branch: string;
    /** HEAD is not on a branch. */
    detached: boolean;
    /** HEAD's commit, short. */
    commit: string;
    /** git status answers in the clone. */
    statusOk: boolean;
    /** A stale index.lock was found and removed at the scan (said). */
    lockStale: boolean;
    /** A live process holds the index lock. */
    lockHeld: boolean;
    /** git fsck --connectivity-only passes. */
    fsckOk: boolean;
    /** The remote was reached at the scan (a best-effort fetch). */
    fetched: boolean;
    /** origin/<branch> as the scan has it; null: the branch is not at the remote. */
    remoteTip: string | null;
    /** Commits the remote tip has that HEAD has not; null: not known (the remote was not reached). */
    behind: number | null;
    /** Commits no remote branch has. */
    unpushed: number;
    /** Changed or new files, as a count and their names (not their contents). */
    dirty: number;
    files: string[];
  };
  /** REPORT.md was written in the round's folder. */
  report: boolean;
  /** NOTES.md was written in the round's folder. */
  notes: boolean;
}
export interface RecoveryTask {
  /** The lab's status for the task: working, quiet, interrupted, offered, waiting, done, failed, cancelled. */
  status: string;
  /** The task's own branch. */
  branch: string;
  /** The branch it is cut from. */
  base: string;
  /** How many times the lab recovered it by itself since the last round ended. */
  recoveries: number;
  /** Whether its branch is already merged into its base at the remote, as the lab's checkout
   * has the remote's branches; null: not known (taken as not merged — the safe direction). */
  merged: boolean | null;
}
export type RecoveryOutcome = "continue" | "start-again" | "let-go" | "waits" | "leave";
export function recovery(scan: RecoveryScan | null, task: RecoveryTask | null): { outcome: RecoveryOutcome; reason: string } {
  // (No task at the lab: nothing can be started, and there is no thread to say it in — let go.)
  if (!task) return { outcome: "let-go", reason: "the lab has no such task" };
  if (task.status === "cancelled") return { outcome: "let-go", reason: "the task was cancelled at the lab while the machine was away" };
  if (task.status === "done") return { outcome: "let-go", reason: "the task was done at the lab while the machine was away" };
  if (task.status !== "working" && task.status !== "quiet" && task.status !== "interrupted")
    return { outcome: "leave", reason: `the task is ${task.status}: no round was running to recover` };
  // (Merged wins over everything: the work is in the base, whatever the clone holds.)
  if (task.merged === true) return { outcome: "let-go", reason: `its branch is already merged into ${task.base} at the remote` };
  // (A live worker is taken up by the agent itself — proposal 84 — and needs no recovery. The
  // lab never brings this row to the rule; it is here so the rule alone says what to do.)
  if (scan?.worker === "alive") return { outcome: "waits", reason: "its worker is still alive: the agent takes the round up itself" };
  // (Once by itself, and no round has ended since: the next interruption waits for a person.)
  if (task.recoveries >= 1)
    return { outcome: "waits", reason: "it was recovered by itself once already and no round has ended since: the chief or the owner chooses" };
  const c = scan?.clone ?? null;
  if (!c) return { outcome: "start-again", reason: "the clone is not there" };
  // (An older agent's scan says nothing of soundness: not judged, not guessed — a person chooses.)
  if (!c.scanned) return { outcome: "waits", reason: "the scan says nothing of the clone's soundness (an agent of an older checkout): the chief or the owner chooses" };
  const unsound: string[] = [];
  if (!c.statusOk) unsound.push("git does not answer in it");
  if (c.lockHeld) unsound.push("a live process holds its index lock");
  if (!c.fsckOk) unsound.push("git fsck does not pass");
  if (c.detached) unsound.push("its HEAD is detached, on no branch");
  else if (c.branch !== task.branch) unsound.push(`it is on ${c.branch || "a branch not known"}, not the task's ${task.branch}`);
  if (c.behind != null && c.behind > 0) unsound.push(`it is ${c.behind} commit${c.behind === 1 ? "" : "s"} behind its remote`);
  if (unsound.length) return { outcome: "start-again", reason: `the clone is not sound: ${unsound.join("; ")}` };
  const kept = c.unpushed === 0 && c.dirty === 0 ? "; nothing in it that is not at the remote" : `; ${c.unpushed} commit${c.unpushed === 1 ? "" : "s"} not pushed, ${c.dirty} uncommitted change${c.dirty === 1 ? "" : "s"}`;
  return {
    outcome: "continue",
    reason: c.behind == null
      ? `the clone is sound, on the task's branch (the remote was not reached at the scan: taken as it is, and the round's start fetches again)${kept}`
      : `the clone is sound: on the task's branch, at or ahead of its remote tip${kept}`,
  };
}
