// A message's text as it reads (#224): the little of Markdown a report or a question is written
// in, made into elements. Headings, lists, code (a block and in a line), bold, and a table as its
// rows. Text is only ever set as text: nothing of a message is taken as markup of the page's.
import { h } from "./lib.ts";

function inline(text: string): (HTMLElement | string)[] {
  const out: (HTMLElement | string)[] = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)/g;
  let at = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(m[1] ? h("code", null, m[1].slice(1, -1)) : h("b", null, m[2].slice(2, -2)));
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

export function md(text: string): HTMLElement {
  const box = h("div", { class: "md" });
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let para: string[] = [], list: HTMLElement | null = null;
  const flush = () => { if (para.length) { box.append(h("p", null, inline(para.join(" ")))); para = []; } };
  const endList = () => { list = null; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^```/.test(l)) {
      flush(); endList();
      const code: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
      box.append(h("pre", null, code.join("\n")));
      continue;
    }
    const head = /^(#{1,4})\s+(.*)$/.exec(l);
    if (head) { flush(); endList(); box.append(h(head[1].length <= 2 ? "h4" : "h5", null, inline(head[2]))); continue; }
    const item = /^\s*(?:[-*]|\d+[.)])\s+(.*)$/.exec(l);
    if (item) {
      flush();
      const ordered = /^\s*\d/.test(l);
      if (!list || (list.tagName === "OL") !== ordered) { list = h(ordered ? "ol" : "ul"); box.append(list); }
      list.append(h("li", null, inline(item[1])));
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      flush(); endList();
      const rows: string[][] = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) {
        if (/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) continue;
        rows.push(lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      }
      i--;
      const row = (r: string[], k: number) => h("tr", null, r.map((c) => (k ? h("td", null, inline(c)) : h("th", null, inline(c)))));
      box.append(h("div", { class: "scroll" }, h("table", null, h("tbody", null, rows.map(row)))));
      continue;
    }
    if (!l.trim()) { flush(); endList(); continue; }
    // (A line that goes on under a list's item is that item's.)
    if (list && /^\s{2,}\S/.test(l) && list.lastElementChild) { list.lastElementChild.append(" ", ...inline(l.trim())); continue; }
    endList();
    para.push(l.trim());
  }
  flush();
  return box;
}
