// The dashboard's pages, by the address after the #: floor, sessions, session/<id>, compare/<ids>, builds,
// experiments (experiments/<id> for one of them), tests (tests/<id>), tasks (tasks/<id>), board (board/<thread>), agents, package (package/<scope>-<version>).
import { api, h } from "./lib.ts";
import { floorPage } from "./pages/floor.ts";
import { sessionsPage } from "./pages/sessions.ts";
import { sessionPage } from "./pages/session.ts";
import { comparePage, lastCompared } from "./pages/compare.ts";
import { buildsPage } from "./pages/builds.ts";
import { experimentsPage } from "./pages/experiments.ts";
import { characterPage } from "./pages/character.ts";
import { testsPage } from "./pages/tests.ts";
import { packagePage } from "./pages/package.ts";
import { tasksPage } from "./pages/tasks.ts";
import { boardPage } from "./pages/board.ts";
import { agentsPage } from "./pages/agents.ts";
import { proposalsPage } from "./pages/proposals.ts";

const page = document.getElementById("page")!;
let turn = 0;
let shownHash = "";

async function route(): Promise<void> {
  const [name = "sessions", arg = ""] = location.hash.replace(/^#\/?/, "").split("/");
  const mine = ++turn;
  for (const a of document.querySelectorAll<HTMLAnchorElement>("#nav a"))
    a.classList.toggle("on", a.dataset.route === (name === "session" ? "sessions" : name === "character" ? "experiments" : name));
  // The Compare link goes back to the comparison last looked at.
  const cmp = document.querySelector<HTMLAnchorElement>('#nav a[data-route="compare"]')!;
  cmp.href = lastCompared() ? `#/compare/${lastCompared()}` : "#/compare";

  let made: Promise<HTMLElement>;
  if (name === "floor") made = floorPage();
  else if (name === "session") made = sessionPage(Number(arg));
  else if (name === "compare") made = comparePage(arg);
  else if (name === "builds") made = buildsPage();
  else if (name === "experiments") made = experimentsPage(arg);
  else if (name === "character") made = characterPage(arg);
  else if (name === "tests") made = testsPage(arg);
  else if (name === "package") made = packagePage(arg);
  else if (name === "tasks") made = tasksPage(arg);
  else if (name === "board") made = boardPage(arg);
  else if (name === "agents") made = agentsPage();
  else if (name === "proposals") made = proposalsPage();
  else made = sessionsPage();
  try {
    const el = await made;
    // (A page asked for before this one may answer after it: only the last one asked for is shown.)
    if (mine !== turn) return;
    // A page drawn again for itself (a task that is looked at again while it is worked on) stays
    // where it was read; only another page begins at its top.
    const same = shownHash === location.hash, y = window.scrollY;
    shownHash = location.hash;
    page.replaceChildren(el);
    window.scrollTo(0, same ? y : 0);
  } catch (e) {
    if (mine !== turn) return;
    page.replaceChildren(h("div", { class: "card empty error" }, (e as Error).message));
  }
}

window.addEventListener("hashchange", route);
route();

// The game's lettering, if this machine has a font for it (the server puts its stylesheet and its
// family's name into the page): used once it is seen to have loaded, so that text is never
// waiting unseen for a font that does not come (a kit not allowed for this address).
{
  const family = getComputedStyle(document.documentElement).getPropertyValue("--game-font").trim().replace(/^"|"$/g, "");
  if (family && document.fonts?.load) {
    document.fonts.load(`500 14px "${family}"`).then((got) => { if (got.length) document.documentElement.classList.add("gamefont"); }, () => {});
  }
}

api<{ db: string; schema: number }>("/api/meta").then(
  (m) => { document.getElementById("where")!.textContent = `${m.db} · schema ${m.schema}`; },
  () => {},
);

// ---- the look: light or dark (the system's unless one is chosen), and the theme ----
// A theme is a stylesheet over style.css, listed in index.html as <link id="theme-NAME"> and in
// the select there; "plain" is style.css alone. The choice is kept in this browser.
const SCHEMES = ["system", "light", "dark"] as const;
const schemeButton = document.getElementById("scheme") as HTMLButtonElement;
const themeSelect = document.getElementById("theme") as HTMLSelectElement;
const systemDark = matchMedia("(prefers-color-scheme: dark)");
function applyLook(redraw: boolean) {
  const scheme = localStorage.getItem("lab.scheme") ?? "system";
  const dark = scheme === "dark" || (scheme === "system" && systemDark.matches);
  document.documentElement.dataset.scheme = dark ? "dark" : "light";
  schemeButton.textContent = scheme === "system" ? `System (${dark ? "dark" : "light"})` : scheme === "dark" ? "Dark" : "Light";
  const theme = localStorage.getItem("lab.theme") ?? "sanctuary";
  document.documentElement.dataset.theme = theme;
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[id^="theme-"]')) link.disabled = link.id !== `theme-${theme}`;
  themeSelect.value = theme;
  if (redraw) route();   // charts take their colours when drawn
}
schemeButton.addEventListener("click", () => {
  const now = localStorage.getItem("lab.scheme") ?? "system";
  localStorage.setItem("lab.scheme", SCHEMES[(SCHEMES.indexOf(now as (typeof SCHEMES)[number]) + 1) % SCHEMES.length]);
  applyLook(true);
});
themeSelect.addEventListener("change", () => {
  localStorage.setItem("lab.theme", themeSelect.value);
  applyLook(true);
});
systemDark.addEventListener("change", () => applyLook(true));
applyLook(false);

// ---- the owner, from a machine that is not the lab's own (#224) ----
// The package, the tasks, the board and the proposals are written from the lab's own machine,
// or from a browser the owner has signed in with the lab's owner key: a file on the lab's
// machine (build/lab/owner-key), given here once.
const ownerBtn = document.getElementById("owner") as HTMLButtonElement;
async function showOwner(): Promise<void> {
  const m = await api<{ own?: boolean; signed_in?: boolean }>("/api/meta").catch(() => null);
  if (!m) return;
  ownerBtn.hidden = !!m.own && !m.signed_in;   // (the lab's own machine: nothing to sign in to)
  ownerBtn.textContent = m.signed_in ? "Owner ✓" : "Sign in";
  ownerBtn.title = m.signed_in ? "This browser is signed in as the lab's owner: press to sign out" : "Read only here. With the lab's owner key (build/lab/owner-key in the lab's checkout, on its machine) this browser writes as the owner.";
  ownerBtn.onclick = async () => {
    try {
      if (m.signed_in) { if (!window.confirm("Sign this browser out?")) return; await api("/api/owner/signout", {}); }
      else {
        const key = window.prompt("The lab's owner key: the text of build/lab/owner-key in the lab's checkout, on the lab's machine.");
        if (!key) return;
        await api("/api/owner/signin", { key });
      }
      await showOwner();
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    } catch (e) { window.alert((e as Error).message); }
  };
}
void showOwner();
