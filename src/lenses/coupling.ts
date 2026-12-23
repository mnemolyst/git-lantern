import { defineLens, type NodeEdit } from "../core/api.ts";

export default defineLens({
  id: "coupling",
  name: "Change coupling",
  question: "What keeps changing together, whether or not the code says it's related?",
  category: "Relations",
  shape: "graph",
  settings: {
    together: { type: "number", label: "Changed together at least", default: 3, min: 2, max: 50, step: 1 },
    strength: { type: "number", label: "Minimum strength (%)", default: 40, min: 0, max: 100, step: 5 },
    sweep: { type: "number", label: "Ignore commits touching more than", default: 30, min: 2, max: 500, step: 1 },
  },
  compute(ctx, s) {
    const nodes = ctx.nodes();
    const byCommit = new Map<number, number[]>();
    const count = nodes.map((n, i) => {
      const e: NodeEdit[] = ctx.edits(n);
      for (const { commit } of e) { const l = byCommit.get(commit); if (l) l.push(i); else byCommit.set(commit, [i]); }
      return new Set(e.map((x) => x.commit)).size;
    });
    const pairs = new Map<number, number>();
    let swept = 0;
    for (const list of byCommit.values()) {
      if (list.length > s.sweep) { swept++; continue; }
      for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
        const k = list[a] * nodes.length + list[b];
        pairs.set(k, (pairs.get(k) ?? 0) + 1);
      }
    }
    let links = [...pairs].map(([k, n]) => {
      const a = Math.floor(k / nodes.length), b = k % nodes.length;
      return { a, b, n, strength: (100 * n) / Math.min(count[a], count[b]) };
    }).filter((l) => l.n >= s.together && l.strength >= s.strength).sort((x, y) => y.n - x.n || y.strength - x.strength);
    const total = links.length;
    links = links.slice(0, 400);
    const used = new Set(links.flatMap((l) => [l.a, l.b]));
    const notes = [total ? "" : "Nothing changes together this often in this window. Try lower limits or a wider window.", total > 400 ? `Showing the strongest 400 of ${total} links.` : "", swept ? `Ignored ${swept} sweeping commit${swept > 1 ? "s" : ""}.` : ""];
    return {
      shape: "graph", note: notes.filter(Boolean).join(" "),
      nodes: [...used].map((i) => ({ id: nodes[i].id, name: nodes[i].name, label: nodes[i].label, path: nodes[i].path, size: count[i], group: nodes[i].path.join("/") || "(top level)" })),
      links: links.map((l) => ({ source: nodes[l.a].id, target: nodes[l.b].id, weight: l.n, label: `${l.n} commits together, ${Math.round(l.strength)}% of the less-changed one's` })),
    };
  },
});
