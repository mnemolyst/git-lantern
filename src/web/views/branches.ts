import { category, css } from "../color.ts";
import { h } from "../dom.ts";
import type { Of, Target } from "./view.ts";

export type Branches = Of<"branches">;
/** What both drawings need: children, how much hangs off each piece, thickness and colors. */
export function grow(d: Branches) {
  const kids: number[][] = d.nodes.map(() => []), leaves = d.nodes.map(() => 0), depth = d.nodes.map(() => 0);
  d.nodes.forEach((n, i) => { if (n.parent >= 0) { kids[n.parent].push(i); depth[i] = depth[n.parent] + 1; } });
  for (let i = d.nodes.length - 1; i >= 0; i--) { leaves[i] ||= 1; const p = d.nodes[i].parent; if (p >= 0) leaves[p] += leaves[i]; }
  const root = Math.max(1, d.nodes[0]?.size ?? 1), thick = d.nodes.map((n) => Math.max(0.05, Math.sqrt(n.size / root)));
  const used = d.kinds.filter((k) => d.nodes.some((n) => n.kind === k)), color = d.nodes.map((n) => { const i = d.kinds.indexOf(n.kind); return n.kind === "Other" || i < 0 ? css("muted") : category(i); });
  const legend = used.map((k) => h("span", {}, h("i", { style: { background: k === "Other" ? css("muted") : category(d.kinds.indexOf(k)) } }), k));
  const info = (i: number): Target => { const n = d.nodes[i]; return { id: n.id ?? "", label: n.label, title: n.name, lines: [n.kind, `${n.size.toLocaleString("en")} line${n.size === 1 ? "" : "s"}`, ...(n.note ? [n.note] : []), ...(kids[i].length ? [`${kids[i].length} branch${kids[i].length === 1 ? "" : "es"}, ${(leaves[i] - 1).toLocaleString("en")} pieces in all`] : [])] }; };
  return { kids, leaves, depth, thick, color, legend, info };
}
