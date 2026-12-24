import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, forceZ } from "d3-force-3d";
import { category, css } from "../color.ts";
import { h } from "../dom.ts";
import type { Of, Target } from "./view.ts";

type G = Of<"graph">;
export interface Placed { x: number; y: number; z: number; r: number; color: string; n: G["nodes"][number] }
export interface Edge { a: Placed; b: Placed; weight: number; label: string }

/** Settle the graph once, up front, so it doesn't jiggle while you read it. */
export function settle(d: G, dims: 2 | 3) {
  const most = Math.max(1, ...d.nodes.map((n) => n.size));
  const count = new Map<string, number>();
  for (const n of d.nodes) count.set(n.group, (count.get(n.group) ?? 0) + 1);
  const groups = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([g]) => g);
  const color = new Map(groups.map((g, i) => [g, category(i)]));
  const nodes = d.nodes.map((n) => ({ n, r: 5 + 11 * Math.sqrt(n.size / most), color: color.get(n.group)! })) as Placed[];
  const at = new Map(nodes.map((p) => [p.n.id, p]));
  const links = d.links.map((l) => ({ source: at.get(l.source)!, target: at.get(l.target)!, weight: l.weight, label: l.label }));
  const top = Math.max(1, ...links.map((l) => l.weight));
  forceSimulation(nodes, dims).force("link", forceLink(links).distance((l: any) => 70 - 35 * (l.weight / top)).strength(0.4))
    .force("charge", forceManyBody().strength(-130)).force("hit", forceCollide((p: Placed) => p.r + 3)).force("center", forceCenter())
    // A gentle pull inward keeps separate clusters on screen.
    .force("x", forceX().strength(0.06)).force("y", forceY().strength(0.06)).force("z", forceZ().strength(0.06)).stop().tick(300);
  const edges: Edge[] = links.map((l) => ({ a: l.source, b: l.target, weight: l.weight / top, label: l.label }));
  const legend = [...groups.slice(0, 7).map((g, i) => h("span", {}, h("i", { style: { background: category(i) } }), g)), ...(groups.length > 7 ? [h("span", {}, h("i", { style: { background: css("muted") } }), "Other")] : [])];
  const info = (p: Placed): Target => {
    const mine = edges.filter((e) => e.a === p || e.b === p).sort((x, y) => y.weight - x.weight);
    return { id: p.n.id, label: p.n.label, linked: mine.map((e) => (e.a === p ? e.b : e.a).n.id), title: p.n.label, lines: [...(p.n.note ? [p.n.note] : []), ...mine.slice(0, 5).map((e) => `${d.directed ? (e.a === p ? "→ " : "← ") : ""}${(e.a === p ? e.b : e.a).n.name}: ${e.label}`), ...(mine.length > 5 ? [`and ${mine.length - 5} more`] : [])] };
  };
  return { nodes, edges, legend, info };
}
