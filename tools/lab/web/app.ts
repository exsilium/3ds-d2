// The dashboard's pages, by the address after the #: sessions, session/<id>, compare/<ids>, builds.
import { api, h } from "./lib.ts";
import { sessionsPage } from "./pages/sessions.ts";
import { sessionPage } from "./pages/session.ts";
import { comparePage, lastCompared } from "./pages/compare.ts";
import { buildsPage } from "./pages/builds.ts";

const page = document.getElementById("page")!;
let turn = 0;

async function route(): Promise<void> {
  const [name = "sessions", arg = ""] = location.hash.replace(/^#\/?/, "").split("/");
  const mine = ++turn;
  for (const a of document.querySelectorAll<HTMLAnchorElement>("#nav a"))
    a.classList.toggle("on", a.dataset.route === (name === "session" ? "sessions" : name));
  // The Compare link goes back to the comparison last looked at.
  const cmp = document.querySelector<HTMLAnchorElement>('#nav a[data-route="compare"]')!;
  cmp.href = lastCompared() ? `#/compare/${lastCompared()}` : "#/compare";

  let made: Promise<HTMLElement>;
  if (name === "session") made = sessionPage(Number(arg));
  else if (name === "compare") made = comparePage(arg);
  else if (name === "builds") made = buildsPage();
  else made = sessionsPage();
  try {
    const el = await made;
    // (A page asked for before this one may answer after it: only the last one asked for is shown.)
    if (mine !== turn) return;
    page.replaceChildren(el);
    window.scrollTo(0, 0);
  } catch (e) {
    if (mine !== turn) return;
    page.replaceChildren(h("div", { class: "card empty error" }, (e as Error).message));
  }
}

window.addEventListener("hashchange", route);
route();

api<{ db: string; schema: number }>("/api/meta").then(
  (m) => { document.getElementById("where")!.textContent = `${m.db} · schema ${m.schema}`; },
  () => {},
);
