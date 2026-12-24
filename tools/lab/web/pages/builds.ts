// The builds: each with the figures of all its sessions' windows taken together, and its sessions.
import { api, h, num, mss, when, sourceChip } from "../lib.ts";
import type { Build } from "../lib.ts";
import { sparkline } from "../charts.ts";

export async function buildsPage(): Promise<HTMLElement> {
  const builds = await api<Build[]>("/api/builds");
  const max = Math.max(1, ...builds.flatMap((b) => b.sessions.flatMap((s) => s.spark)));
  const fig = (k: string, v: string) => h("span", { class: "fig" }, `${k} `, h("b", null, v));

  const cards = builds.map((b) => {
    const m = b.summary;
    const ids = b.sessions.filter((s) => s.summary.windows > 0).slice(0, 8).map((s) => s.id);
    return h("section", { class: "card build" },
      h("header", null,
        h("h3", { title: b.build_id }, b.build_id || "no build id"),
        b.build_id ? h("span", { class: "dim" }, b.aot_id ? `source ${b.source_id} · compiled game ${b.aot_id}` : "x86, no compiled game") : null,
        b.version ? h("span", { class: "dim" }, b.version) : null,
        b.cpu ? h("span", { class: "dim" }, b.cpu) : null,
        h("span", { class: "spacer" }),
        ids.length > 1 ? h("a", { href: `#/compare/${ids.join(",")}` }, `compare its ${ids.length} sessions`) : null),
      h("header", null,
        fig("sessions", num(b.sessions.length)),
        fig("played", mss(m.play_s)),
        m.windows ? [
          fig("frames / 10 s median", num(m.frames_median, 0)),
          fig("p10", num(m.frames_p10, 0)),
          fig("≤ 50 ms", `${num(m.share50, 1)}%`),
          fig("> 250 ms", `${num((m.over250_total / m.windows) * 60, 1)} per 10 min`),
          fig("pool free median", `${num(m.pool_free_median)} KiB`),
        ] : h("span", { class: "dim" }, "no windows with frame statistics")),
      h("div", { class: "scroll" }, h("table", null,
        h("thead", null, h("tr", null,
          h("th", null, "Session"), h("th", null, "Source"), h("th", { class: "n" }, "Started"), h("th", { class: "n" }, "Play", h("small", null, "m:ss")),
          h("th", { class: "n" }, "Frames / 10 s", h("small", null, "median")), h("th", { class: "n" }, "", h("small", null, "p10")), h("th", null, "", h("small", null, "over the session")),
          h("th", { class: "n" }, "≤ 50 ms", h("small", null, "% of frames")), h("th", { class: "n" }, "> 250 ms", h("small", null, "frames")),
          h("th", { class: "n" }, "Pool free", h("small", null, "median KiB")))),
        h("tbody", null, b.sessions.map((s) => h("tr", null,
          h("td", null, h("a", { class: "name", href: `#/session/${s.id}` }, s.label)),
          h("td", null, sourceChip(s.source)),
          h("td", { class: "n" }, when(s.started_at)),
          h("td", { class: "n" }, s.summary.windows ? mss(s.summary.play_s) : "–"),
          h("td", { class: "n" }, num(s.summary.frames_median, 0)),
          h("td", { class: "n" }, num(s.summary.frames_p10, 0)),
          h("td", null, sparkline(s.spark, max)),
          h("td", { class: "n" }, num(s.summary.share50, 1)),
          h("td", { class: "n" }, s.summary.windows ? num(s.summary.over250_total) : "–"),
          h("td", { class: "n" }, num(s.summary.pool_free_median))))))));
  });

  return h("div", null,
    h("div", { class: "head" }, h("h1", null, "Builds"), h("span", { class: "sub" }, `${builds.length}, the latest first`)),
    cards.length ? cards : h("div", { class: "card empty" }, "No sessions yet."));
}
