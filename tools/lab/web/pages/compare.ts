// Two or more sessions side by side: each metric's median, spread and mean in each, the difference
// against the first and whether it is the good way, and the main metrics' distributions overlaid.
import { api, h, num, auto, mss, when, signed, sourceChip, buildName, SLOTS, LETTERS } from "../lib.ts";
import type { Comparison, MetricRow, Verdict } from "../lib.ts";
import { distribution } from "../charts.ts";

let last = "";
export function lastCompared(): string { return last; }

// The difference's cell. Its colour says better or worse, and so does a word beside it: the
// colour is never the only sign.
function delta(m: MetricRow, v: Verdict | null): HTMLElement {
  if (!v || v.diff == null) return h("td", { class: "delta none" }, "–");
  const word = v.verdict === "better" ? "better" : v.verdict === "worse" ? "worse" : v.verdict === "same" ? "same" : "";
  const title = `${m.agg} against A's` + (m.better ? `; ${m.better} is better` : "; neither way is better");
  return h("td", { class: `delta ${v.verdict ?? "none"}`, title },
    signed(v.diff), v.pct != null ? ` (${signed(v.pct, Math.abs(v.pct) < 10 ? 1 : 0)}%)` : "", h("span", { class: "tag" }, word));
}

export async function comparePage(arg: string): Promise<HTMLElement> {
  const ids = arg.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (ids.length < 2)
    return h("div", null, h("div", { class: "head" }, h("h1", null, "Compare")),
      h("div", { class: "card empty" }, "Pick two or more sessions on the ", h("a", { href: "#/sessions" }, "Sessions"), " page, then Compare."));
  const c = await api<Comparison>(`/api/compare?ids=${ids.join(",")}`);
  last = ids.join(",");
  const n = c.sessions.length;
  const letter = (i: number) => h("span", { class: "letter" }, h("i", { class: "sw dot", style: `--c:${SLOTS[i]}` }), LETTERS[i]);

  const who = h("div", { class: "who" }, c.sessions.map((s, i) => h("div", { class: "card" },
    letter(i),
    h("div", null, h("a", { class: "name", href: `#/session/${s.id}` }, s.label), " ", sourceChip(s.source), i === 0 ? h("span", { class: "dim" }, "  the one the others are set against") : null),
    h("small", null, buildName(s)),
    c.machines?.[i] ? h("small", { class: c.other_machine?.[i] ? "warn" : "" }, `measured on ${c.machines[i]}`) : null,
    h("small", null, `${when(s.started_at)} · ${mss(s.summary.play_s)} played · ${num(s.summary.windows)} windows`))));

  // Making another session the first: the differences are then against it.
  const reorder = n > 1 ? h("div", { class: "bar" }, h("span", { class: "dim" }, "Set against:"),
    c.sessions.map((s, i) => h("button", { class: `chip${i === 0 ? " on" : ""}`, onclick: () => {
      location.hash = `#/compare/${[s.id, ...c.sessions.filter((x) => x.id !== s.id).map((x) => x.id)].join(",")}`;
    } }, `${LETTERS[i]} ${s.label}`))) : null;

  const head = h("thead", null,
    h("tr", null, h("th", null, "Metric"),
      c.sessions.map((_, i) => h("th", { class: "n first", colSpan: i === 0 ? 3 : 4 }, letter(i)))),
    h("tr", null, h("th", null, ""),
      c.sessions.map((_, i) => [
        h("th", { class: "n first" }, "median"), h("th", { class: "n", title: "One window in ten is under the first figure, one in ten over the second" }, "p10 – p90"), h("th", { class: "n" }, "mean"),
        i === 0 ? null : h("th", { class: "n" }, "against A"),
      ])));
  const body = h("tbody");
  let group = "";
  for (const m of c.metrics) {
    if (m.group !== group) {
      group = m.group;
      body.append(h("tr", { class: "group" }, h("td", { colSpan: 1 + 3 + (n - 1) * 4 }, group)));
    }
    body.append(h("tr", null,
      h("td", { class: "metric" }, m.label, h("small", null, m.unit), m.better ? h("small", { title: `${m.better} is better` }, m.better === "higher" ? "↑" : "↓") : null),
      m.per.map((p, i) => [
        h("td", { class: "n first", style: m.agg === "median" ? "font-weight:600" : "" }, auto(p.median)),
        h("td", { class: "n dim" }, p.n ? `${auto(p.p10)} – ${auto(p.p90)}` : "–"),
        h("td", { class: "n", style: m.agg === "mean" ? "font-weight:600" : "" }, auto(p.mean)),
        i === 0 ? null : delta(m, m.diff[i]),
      ])));
  }

  const dists = c.metrics.filter((m) => m.hist).map((m) => distribution({
    title: m.label, unit: m.unit, edges: m.hist!.edges, counts: m.hist!.counts,
    boxes: m.per.map((p) => ({ p10: p.p10, median: p.median, p90: p.p90 })),
    colors: SLOTS.slice(0, n), letters: [...LETTERS].slice(0, n),
  }));

  return h("div", null,
    h("div", { class: "head" }, h("h1", null, "Compare"), h("span", { class: "sub" }, `${n} sessions, by their ten-second windows`)),
    who, reorder,
    c.other_machine?.some(Boolean) ? h("div", { class: "card notice" },
      h("b", null, "Not all on one machine. "),
      `A is from ${c.machines?.[0] ?? "a machine not known"}; ${c.sessions.map((_, i) => (c.other_machine![i] ? `${LETTERS[i]} from ${c.machines?.[i] ?? "one not known"}` : null)).filter(Boolean).join(", ")}. `,
      "Their differences are shown and not called better or worse: a machine's own speed is in every figure. Set the sessions of one machine against each other to judge a change.") : null,
    h("h2", null, "Distributions"),
    h("p", { class: "dim", style: "margin:0 0 8px" }, "Share of each session's windows at each value; under the axis, each session's 10th to 90th percentile with its median marked."),
    h("div", { class: "dists" }, dists),
    h("h2", null, "Metrics"),
    h("p", { class: "dim", style: "margin:0 0 8px" }, "The figure in bold is the one judged: the median, or the mean where a median would be zero in a good session and a bad one alike. A difference under 1% counts as the same."),
    h("div", { class: "card scroll" }, h("table", null, head, body)));
}
