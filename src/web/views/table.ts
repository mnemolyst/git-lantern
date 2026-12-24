import { css } from "../color.ts";
import { h } from "../dom.ts";
import { date, num } from "../format.ts";
import type { Env, Of, View } from "./view.ts";

type D = Of<"table">;
export function table(stage: HTMLElement, env: Env): View {
  const box = h("div", { class: "scroll" });
  stage.append(box);
  // Rows are marked only when something is chosen: an item that can't exist is lit exactly when nothing is.
  const marked = (id: string, label: string) => env.lit(id, label) && !env.lit("\0", "\0");
  let d: D, sort = "", down = true;
  const spark = (v: number[]) => {
    const w = 90, H = 18, hi = Math.max(1, ...v), ns = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "polyline");
    s.setAttribute("width", `${w}`); s.setAttribute("height", `${H}`);
    s.setAttribute("role", "img"); s.setAttribute("aria-label", `From ${v[0]} to ${v[v.length - 1]}`);
    p.setAttribute("points", v.map((y, i) => `${1 + (i / Math.max(1, v.length - 1)) * (w - 2)},${H - 2 - (y / hi) * (H - 4)}`).join(" "));
    p.setAttribute("fill", "none"); p.setAttribute("stroke", css("accent")); p.setAttribute("stroke-width", "2"); p.setAttribute("stroke-linejoin", "round");
    s.append(p);
    return s;
  };
  function draw() {
    const top = box.scrollTop;
    const rows = [...d.rows];
    if (sort) {
      const key = (r: any) => { const v = r[sort]; return Array.isArray(v) ? v[v.length - 1] : v; };
      rows.sort((a, b) => (typeof key(a) === "string" ? key(a).localeCompare(key(b)) : key(a) - key(b)) * (down ? -1 : 1));
    }
    const head = h("tr", {}, ...d.columns.map((c) => h("th", { class: c.type === "number" ? "num" : "", "aria-sort": sort === c.key ? (down ? "descending" : "ascending") : undefined },
      h("button", { onclick: () => { if (sort === c.key) down = !down; else { sort = c.key; down = c.type !== "text"; } draw(); } }, c.label + (sort === c.key ? (down ? " ↓" : " ↑") : "")))));
    const body = rows.map((r) => {
      const item = r.id ? { id: r.id as string, label: r.file ? `${r.file} › ${r.name}` : r.name } : null;
      return h("tr", { "data-id": item?.id, class: item && marked(item.id, item.label) ? "on" : "", tabindex: item ? 0 : undefined,
        onclick: item && ((e: MouseEvent) => { if (e.ctrlKey || e.metaKey) env.pick([item.id], true); else env.select(item); }), ondblclick: item && (() => env.focus(item.id)),
        onkeydown: item && ((e: KeyboardEvent) => { if (e.key === "Enter") env.focus(item.id); }), oncontextmenu: item && ((e: MouseEvent) => env.menu(e, item)) },
        ...d.columns.map((c) => { const v = r[c.key]; return h("td", { class: c.type === "number" ? "num" : "", title: c.type === "text" ? v : undefined }, c.type === "spark" ? (spark(v) as any) : c.type === "time" ? date(v) : typeof v === "number" ? num(v) : v); }));
    });
    box.replaceChildren(h("table", {}, h("thead", {}, head), h("tbody", {}, ...body)));
    box.scrollTop = top;
  }
  return { update(x) { d = x as D; env.legend([]); draw(); }, resize() {}, select() {
    for (const tr of box.querySelectorAll<HTMLElement>("tr[data-id]")) { const r = d.rows.find((x) => x.id === tr.dataset.id)!; tr.classList.toggle("on", marked(r.id, r.file ? `${r.file} › ${r.name}` : r.name)); }
  }, destroy() { box.remove(); } };
}
