import { defineLens, type NodeEdit } from "../core/api.ts";
import { pending } from "./_structure.ts";

export default defineLens({
  id: "coupling",
  name: "Change coupling",
  question: "What keeps changing together, whether or not the code says it's related?",
  category: "Relations",
  shape: "graph",
  settings: {
    together: { type: "number", label: "Changed together at least", default: 3, min: 2, max: 50, step: 1 },
    strength: { type: "number", label: "Minimum strength (%)", default: 40, min: 0, max: 100, step: 5 },
    explained: { type: "select", label: "Show", default: "all", options: { all: "Every pair", hidden: "Only pairs no import, call or shared type explains" } },
    sweep: { type: "number", label: "Ignore commits touching more than", default: 30, min: 2, max: 500, step: 1 },
  },
  presets: [{ name: "Hidden coupling", question: "What changes together although nothing in the code connects it?", settings: { explained: "hidden", strength: 30 } }],
  compute(ctx, s) {
    const hidden = s.explained === "hidden", fits = hidden ? ctx.structure() : null;
    if (hidden && !fits) return pending(ctx, { shape: "graph", nodes: [], links: [] });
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
    let unread = 0;
    if (fits) links = links.filter(({ a, b }) => {
      const x = nodes[a], y = nodes[b];
      if (![x, y].every((n) => fits.files.get(n.fid)?.info?.refs)) { unread++; return false; }
      return x.fid !== y.fid ? !fits.related(x.fid, y.fid) : ![...fits.out(x.id), ...fits.into(x.id)].some((l) => l.from === y.id || l.to === y.id);
    });
    const total = links.length;
    links = links.slice(0, 400);
    const used = new Set(links.flatMap((l) => [l.a, l.b]));
    const notes = [unread ? `Left out ${unread} pairs in languages git-lantern can't read.` : "", total ? "" : hidden ? "Nothing here changes together without a visible reason." : "Nothing changes together this often in this window. Try lower limits or a wider window.", total > 400 ? `Showing the strongest 400 of ${total} links.` : "", swept ? `Ignored ${swept} sweeping commit${swept > 1 ? "s" : ""}.` : ""];
    return {
      shape: "graph", note: notes.filter(Boolean).join(" "),
      nodes: [...used].map((i) => ({ id: nodes[i].id, name: nodes[i].name, label: nodes[i].label, path: nodes[i].path, size: count[i], note: `Changed in ${count[i]} commits`, group: nodes[i].path.join("/") || "(top level)" })),
      links: links.map((l) => ({ source: nodes[l.a].id, target: nodes[l.b].id, weight: l.n, label: `${l.n} commits together, ${Math.round(l.strength)}% of the less-changed one's` })),
    };
  },
});
