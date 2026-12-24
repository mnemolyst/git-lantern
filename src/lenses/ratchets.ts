import { defineLens } from "../core/api.ts";

export default defineLens({
  id: "ratchets",
  name: "Functions that only grow",
  question: "Which functions keep swelling, or keep gaining special cases?",
  category: "Risk",
  shape: "table",
  needsSymbols: true,
  settings: {
    sort: { type: "select", label: "Rank by", default: "grew", options: { grew: "Steady growth", branches: "Special cases gained" } },
    edits: { type: "number", label: "Changed at least", default: 3, min: 1, max: 100, step: 1 },
  },
  compute(ctx, s) {
    const rows: Record<string, any>[] = [];
    const nodes = (ctx.granularity === "auto" || ctx.granularity === "file" ? ctx.by("function") : ctx).nodes();
    for (const n of nodes) {
      if (!n.sym) continue;
      const all = ctx.repo.symbolHistory(n.fid).get(n.sym.name) ?? [];
      const base = all.findLast((x) => x.pos <= ctx.before);
      const only = ctx.limits.commits;
      const steps = [...(base ? [base] : []), ...all.filter((x) => x.pos > ctx.before && x.pos <= ctx.pos)];
      if (steps.length - 1 < s.edits) continue;
      let up = 0, down = 0, gained = 0;
      for (let i = 1; i < steps.length; i++) {
        if (only && !only.has(ctx.model.mainline[steps[i].pos])) continue;
        const d = steps[i].lines - steps[i - 1].lines;
        if (d > 0) up++; else if (d < 0) down++;
        if (steps[i].branches > steps[i - 1].branches) gained++;
      }
      const first = steps[0], last = steps[steps.length - 1];
      const net = last.lines - first.lines, cases = last.branches - first.branches;
      if (s.sort === "branches" ? cases <= 0 : net <= 0) continue;
      // Reward growing at nearly every touch, tempered by how much was gained overall.
      const score = s.sort === "branches" ? (gained / (steps.length - 1)) * cases : ((up - down) / (steps.length - 1)) * Math.log2(1 + net) * Math.log2(1 + up);
      if (score <= 0) continue;
      rows.push({ id: n.id, name: n.sym.name, file: n.state.path, trend: steps.map((x) => x.lines), now: last.lines, net, grew: `${up} of ${steps.length - 1}`, cases, score });
    }
    rows.sort((a, b) => b.score - a.score);
    return {
      shape: "table", rows: rows.slice(0, 200),
      note: rows.length ? undefined : "No function in this window was changed often enough and grew.",
      columns: [
        { key: "name", label: "Function", type: "text" }, { key: "trend", label: "Length", type: "spark" }, { key: "now", label: "Lines", type: "number" },
        { key: "net", label: "Net growth", type: "number" }, { key: "grew", label: "Edits that grew it", type: "text" }, { key: "cases", label: "Branches gained", type: "number" }, { key: "file", label: "File", type: "text" },
      ],
    };
  },
});
