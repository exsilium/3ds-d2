// Starting again after an update (#224), shared by the lab's agent (src/agent/main.ts) and the
// lab's own server (src/dash/server.ts).
//
// Node cannot replace its own process image, so a process that has updated itself starts a new
// process of the same command line, with the new code. The process a terminal or a service started
// does not end: it becomes the one thin waiter, and the working process runs under it, started
// again in place at every update — never a waiter under a waiter, so the chain of processes does
// not grow with the updates. The waiter holds nothing of the work's (its loop has ended) and passes
// on what the working process does: its output (the child shares the waiter's stdio), the signals
// the waiter is given, and its exit status. A process already under a waiter waits for nothing: on
// an update it ends with the status below, and its waiter starts the next working process in its
// place.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";

const AGAIN = 75;   // the exit status that says "start me again" (EX_TEMPFAIL)
const UNDER_WAITER = "LAB_UNDER_WAITER";

/** How this process starts itself again after an update (#224); see above. */
export function selfRestart(): () => void {
  // Under a waiter: end with the "start me again" status, and the waiter above starts the next
  // working process in this one's place.
  if (process.env[UNDER_WAITER]) return () => process.exit(AGAIN);
  return () => {
    // This process becomes the one thin waiter. The signal handlers it started with (its
    // graceful stop) are replaced: a waiter only passes signals on to the working process.
    let child: ChildProcess | null = null, stopping = false;
    for (const sig of ["SIGINT", "SIGTERM"] as const) {
      process.removeAllListeners(sig);
      process.on(sig, () => { stopping = true; try { child?.kill(sig); } catch { /* gone */ } });
    }
    const spawnNext = (): void => {
      const next = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit", env: { ...process.env, [UNDER_WAITER]: "1" } });
      child = next;
      next.on("error", (e) => { console.error(`the process to start again did not start: ${e.message}`); process.exit(1); });
      next.on("exit", (code, signal) => {
        if (code === AGAIN && !stopping) { spawnNext(); return; }   // the working process, started again in place
        child = null;
        if (signal) { process.removeAllListeners(signal); process.kill(process.pid, signal); return; }   // end as it ended
        process.exit(stopping ? 0 : code ?? 0);
      });
    };
    spawnNext();
  };
}
