// What a machine is, and what it can run for the lab: sent by an agent when it registers, kept with
// every experiment it runs, so that a figure is read beside the machine it was measured on (#195).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { found, kindOf, versionOf } from "../kinds.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

export interface Spec {
  host: string;
  os: { platform: string; release: string; version: string };
  arch: string;
  cpu: { model: string; cores: number; performance_cores: number | null; mhz: number | null };
  memory_mb: number;
  gpu: string | null;               // the first adapter (as before there was a list)
  gpus: string[];                   // every graphics adapter the system names
  virtual: boolean | null;          // a machine inside another (a container, a hypervisor's guest)
  node: string;
  docker: { version: string; cpus: number | null; memory_mb: number | null } | null;
  azahar: { path: string; version: string | null; renderer: { name: string; api: number } | null } | null;
  /** The coding agent a task is worked on with (#224): its kind (vibe, codex, or script for LAB_WORKER_SH; none for a command that is no known kind), its command, and what it says its version is. */
  worker: { kind: string | null; command: string; version: string | null } | null;
  repo: { commit: string | null; branch: string | null; dirty: boolean | null };
  game_files: boolean;              // dist/game is there (an agent sends it nowhere: only that it is)
  dspfirm: boolean;                 // dist/dspfirm.cdc is there: the emulated console has sound
  gnu_sed: boolean;                 // scripts/measure-smoothness.sh edits Azahar's settings with it (a Mac's own sed is another)
  soloplay: boolean;                // kolbot-SoloPlay is checked out too (its profiles run here)
  kolbot: boolean;                  // the bot's submodules are checked out (third_party/kolbot, third_party/d2bs)
  saves: string[];                  // the save folders of dist/save a session starts from, by name
  cias: string[];                   // the newest few of dist/cia, by name
  /** A fixed piece of work, timed: one core's speed as a number to set results beside. */
  bench: { single_ms: number; work: string };
}
export interface Capabilities { targets: string[]; why_not: Record<string, string>; tests?: boolean }

function say(cmd: string, args: string[], ms = 4000): string | null {
  try {
    return execFileSync(cmd, args, { timeout: ms, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

/** One core's time for a fixed piece of work (integer mixing over 16 MiB, the same on every machine). */
export function bench(): { single_ms: number; work: string } {
  const a = new Uint32Array(4 << 20);
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    const t = process.hrtime.bigint();
    let x = 0x9e3779b9 >>> 0;
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 0; i < a.length; i++) {
        x = (Math.imul(x ^ (x >>> 15), 0x85ebca6b) + i) >>> 0;
        a[i] = (a[(i * 7 + 1) & (a.length - 1)] ^ x) >>> 0;
      }
    }
    best = Math.min(best, Number(process.hrtime.bigint() - t) / 1e6);
  }
  return { single_ms: Math.round(best), work: "mix32 4x16MiB v1" };
}

// The project's own copy first (build/azahar/<version>/…, where scripts/measure-smoothness.sh runs
// it from), then the usual places; AZAHAR=<path> for another.
function azahar(): { path: string; version: string | null } | null {
  const own: { path: string; version: string }[] = [];
  try {
    const base = path.join(REPO_ROOT, "build/azahar");
    for (const version of fs.readdirSync(base).sort().reverse()) {
      const dir = path.join(base, version);
      const inside = fs.readdirSync(dir).flatMap((f) => [path.join(dir, f), path.join(dir, f, "Azahar.app")]);
      const hit = inside.find((f) => /Azahar\.app$|\.AppImage$|azahar(\.exe)?$/i.test(f) && fs.existsSync(f));
      if (hit) own.push({ path: path.relative(REPO_ROOT, hit), version });
    }
  } catch { /* none here */ }
  // The version the project's scripts run, named in one place (VERSION in scripts/fetch-azahar.sh,
  // which scripts/measure-smoothness.sh reads too), which they fetch themselves where it is not
  // there yet: that one is the lab's Azahar, whatever else is beside it.
  let pinned: string | null = null;
  try { pinned = /^VERSION=([0-9][0-9.]*)$/m.exec(fs.readFileSync(path.join(REPO_ROOT, "scripts/fetch-azahar.sh"), "utf8"))?.[1] ?? null; } catch { /* no such script */ }
  if (!process.env.AZAHAR && pinned) return own.find((x) => x.version === pinned) ?? { path: `build/azahar/${pinned} (fetched at the first run)`, version: pinned };
  if (!process.env.AZAHAR && own.length) return own[0];
  const places = process.platform === "darwin"
    ? ["/Applications/Azahar.app", path.join(os.homedir(), "Applications/Azahar.app")]
    : process.platform === "win32" ? ["C:\\Program Files\\Azahar\\azahar.exe"] : ["/usr/bin/azahar", "/usr/local/bin/azahar"];
  const found = (process.env.AZAHAR ? [process.env.AZAHAR] : []).concat(places).find((p) => fs.existsSync(p));
  if (!found) return null;
  let version: string | null = null;
  if (process.platform === "darwin") version = say("/usr/bin/defaults", ["read", path.join(found, "Contents/Info"), "CFBundleShortVersionString"]);
  return { path: found, version };
}

/** The renderer this machine's Azahar runs with (#224, proposal 78), as scripts/azahar-renderer.sh
 * chooses it — the rule lives in that script alone and is asked here (proposal 83), so the two
 * cannot drift: AZAHAR_RENDERER=vulkan|opengl|software says it outright; not set, the default by
 * machine — an Intel Mac (darwin, x64) the software renderer (graphics_api=0: Vulkan stalls at boot
 * there and macOS has no OpenGL 4.3), everything else Vulkan (2), as the seed always was. The
 * script reads AZAHAR_RENDERER_HOST too (a faked host, as its dry runs use). The scripts that
 * write Azahar's settings ensure the same choice on every run, so this is what a run here uses;
 * the lab shows it beside the machine so that a result from software rendering is not taken for
 * one from the machine's graphics. None where the script cannot be asked (no bash, the script
 * missing, or an AZAHAR_RENDERER it refuses). */
export function renderer(): { name: string; api: number } | null {
  const script = path.join(REPO_ROOT, "scripts/azahar-renderer.sh");
  let out: string;
  try {
    out = execFileSync("bash", ["-c", '. "$1" && n="$(azahar_renderer_name)" && printf "%s %s" "$n" "$(azahar_renderer_api "$n")"', "azahar-renderer", script], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
  const [name, api] = out.split(" ");
  return name && /^[0-9]+$/.test(api ?? "") ? { name, api: Number(api) } : null;
}

/** The bot the lab runs: two submodules an ordinary clone leaves out. */
export function hasKolbot(): boolean {
  return ["third_party/kolbot/d2bs/kolbot/default.dbj", "third_party/d2bs/D2Ptrs.h"].every((f) => fs.existsSync(path.join(REPO_ROOT, f)));
}

/** kolbot-SoloPlay, a submodule of kolbot's own: the profiles that play a character from the game's start. */
export function hasSoloPlay(): boolean {
  try { return fs.readdirSync(path.join(REPO_ROOT, "third_party/kolbot/d2bs/kolbot/libs/SoloPlay")).length > 0; } catch { return false; }
}

export function spec(): Spec {
  const cpus = os.cpus();
  const mac = process.platform === "darwin";
  const perf = mac ? Number(say("/usr/sbin/sysctl", ["-n", "hw.perflevel0.physicalcpu"])) || null : null;
  let gpus: string[] = [];
  if (mac) gpus = [...(say("/usr/sbin/system_profiler", ["SPDisplaysDataType"], 8000) ?? "").matchAll(/Chipset Model: (.+)/g)].map((m) => m[1].trim());
  else if (process.platform === "linux") gpus = (say("sh", ["-c", "lspci 2>/dev/null | grep -i 'vga\\|3d\\|display' | sed 's/.*: //'"]) ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  else if (process.platform === "win32") gpus = (say("powershell", ["-NoProfile", "-Command", "(Get-CimInstance Win32_VideoController).Name"], 8000) ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  gpus = [...new Set(gpus)].slice(0, 8);
  const gpu: string | null = gpus[0] ?? null;
  let docker: Spec["docker"] = null;
  const dv = say("docker", ["version", "--format", "{{.Server.Version}}"]);
  if (dv) {
    const info = say("docker", ["info", "--format", "{{.NCPU}} {{.MemTotal}}"])?.split(" ") ?? [];
    docker = { version: dv, cpus: Number(info[0]) || null, memory_mb: info[1] ? Math.round(Number(info[1]) / 1048576) : null };
  }
  // (No lock taken: a status asked here must not stand in the way of a commit being made beside it.)
  const git = (...a: string[]) => say("git", ["--no-optional-locks", "-C", REPO_ROOT, ...a]);
  const status = git("status", "--porcelain");
  let cias: string[] = [];
  try {
    const dir = path.join(REPO_ROOT, "dist/cia");
    cias = fs.readdirSync(dir).filter((f) => f.endsWith(".cia"))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((x, y) => y.t - x.t).slice(0, 8).map((x) => x.f);
  } catch { /* none built here */ }
  let saves: string[] = [];
  try {
    const dir = path.join(REPO_ROOT, "dist/save");
    saves = fs.readdirSync(dir).filter((f) => fs.existsSync(path.join(dir, f, "save/registry.txt"))).sort();
  } catch { /* none here */ }
  let virtual: boolean | null = false;
  if (process.platform === "linux") virtual = fs.existsSync("/.dockerenv") || /hypervisor/.test(say("sh", ["-c", "grep -m1 flags /proc/cpuinfo"]) ?? "");
  return {
    host: os.hostname(),
    os: { platform: process.platform, release: os.release(), version: mac ? (say("/usr/bin/sw_vers", ["-productVersion"]) ?? "") : os.version() },
    arch: process.arch,
    cpu: { model: cpus[0]?.model ?? "?", cores: cpus.length, performance_cores: perf, mhz: cpus[0]?.speed || null },
    memory_mb: Math.round(os.totalmem() / 1048576),
    gpu,
    gpus,
    virtual,
    node: process.version,
    docker,
    azahar: (() => { const a = azahar(); return a ? { ...a, renderer: renderer() } : null; })(),
    repo: { commit: git("rev-parse", "--short=12", "HEAD"), branch: git("rev-parse", "--abbrev-ref", "HEAD"), dirty: status == null ? null : status.length > 0 },
    game_files: fs.existsSync(path.join(REPO_ROOT, "dist/game/Game.exe")),
    dspfirm: fs.existsSync(path.join(REPO_ROOT, "dist/dspfirm.cdc")),
    worker: (() => {
      const command = process.env.LAB_WORKER || "vibe";
      // (A script given in its place is taken at its word: scripts/work.sh says how it is run.
      // The kind of a command is known by tools/lab/src/kinds.ts, the one place that knows them.)
      if (process.env.LAB_WORKER_SH) return { kind: "script", command: process.env.LAB_WORKER_SH, version: null };
      if (!found(command)) return null;
      return { kind: kindOf(command), command, version: versionOf(command) };
    })(),
    gnu_sed: process.platform === "darwin" ? say("sh", ["-c", "command -v gsed"]) != null : true,
    soloplay: hasSoloPlay(),
    kolbot: hasKolbot(),
    saves,
    cias,
    bench: bench(),
  };
}

/** What this machine can be given: a lane needs Docker and the game files; Azahar the emulator, the files and a package. */
export function capabilities(s: Spec): Capabilities {
  const why_not: Record<string, string> = {};
  // The saves a session starts from: the lane is given BeforeCh1End's folder, and the profiles'
  // character is DuringCh5Mid's. They are the machine's own, like the game's files.
  const missing = ["BeforeCh1End", "DuringCh5Mid"].filter((n) => !(s.saves ?? []).includes(n));
  if (!s.game_files) why_not.lane = why_not.azahar = "no game files in dist/game";
  else if (missing.length) why_not.lane = why_not.azahar = `no save folder dist/save/${missing.join(", dist/save/")} (each with save/registry.txt)`;
  if (!why_not.lane && s.kolbot === false) why_not.lane = why_not.azahar = "the bot's submodules are not checked out: git submodule update --init --checkout third_party/kolbot third_party/d2bs";
  if (!why_not.lane && !s.docker) why_not.lane = "Docker is not running";
  if (!why_not.azahar && s.gnu_sed === false) why_not.azahar = "GNU sed is not installed, which the emulator's script needs on a Mac: brew install gnu-sed";
  if (!why_not.azahar && !s.azahar) why_not.azahar = "Azahar is not installed (AZAHAR=<its path> if it is elsewhere)";
  if (!why_not.azahar && !s.cias.length && !s.docker) why_not.azahar = "no package in dist/cia and no Docker to build one";
  // A commit's test lanes (#210): each a build in Docker, in a clone of the commit. The lanes that
  // play the game say for themselves when its files or a save are not here.
  if (!s.docker) why_not.tests = "Docker is not running";
  // A task for a coding agent (#224): this machine has one (scripts/work.sh says which it starts).
  if (!s.worker) why_not.work = `no coding agent on this machine ("${process.env.LAB_WORKER || "vibe"}" is not a command here; LAB_WORKER names vibe or codex, LAB_WORKER_SH a script)`;
  return { targets: ["lane", "azahar"].filter((t) => !why_not[t]), why_not, tests: !why_not.tests, work: !why_not.work };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const s = spec();
  console.log(JSON.stringify({ spec: s, can: capabilities(s) }, null, 2));
}
