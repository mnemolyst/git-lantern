import { defineLens, eachRun } from "../core/api.ts";
import { functionAt } from "../core/tools.ts";

export default defineLens({
  id: "findings",
  name: "Findings",
  question: "What do linters say about this code, and who wrote those lines when?",
  category: "Risk",
  shape: "table",
  settings: {
    tool: { type: "tool", label: "Tool", default: "" },
    rule: { type: "text", label: "Only rules containing (blank for all)", default: "" },
    fresh: { type: "bool", label: "Only lines written in this window", default: false },
  },
  presets: [{ name: "New findings", question: "Which problems were written during this window?", settings: { fresh: true } }],
  compute(ctx, s) {
    const { commits, authors } = ctx.model, tools = ctx.repo.tools;
    const id = tools?.findingsTool(s.tool) ?? "", want = String(s.rule).trim().toLowerCase();
    const rows: Record<string, any>[] = [], rules = new Map<string, number>();
    const seen = new Set<number>();
    for (const n of ctx.by("file").nodes()) {
      // Focusing a function gives it and its neighbours, all from one file.
      if (seen.has(n.fid)) continue;
      seen.add(n.fid);
      const syms = ctx.repo.symbols(n.state), only = ctx.scope.sym ? syms.find((y) => y.name === ctx.scope.sym) : undefined;
      for (const r of tools?.readings(id, n.state) ?? []) {
        if (only && !(only.start < r.line && r.line <= only.end)) continue;
        if (want && !r.rule.toLowerCase().includes(want)) continue;
        let by = -1;
        eachRun(n.state.runs, r.line - 1, r.line, (c) => { by = c; });
        const c = commits[by];
        if (s.fresh && !(c && c.time >= ctx.window.from && c.time <= ctx.window.to)) continue;
        rules.set(r.rule, (rules.get(r.rule) ?? 0) + 1);
        const f = functionAt(syms, r.line);
        rows.push({
          ...(f ? { id: `f${n.fid}:${f.name}`, name: f.name, file: n.state.path } : { id: `f${n.fid}`, name: n.state.path }),
          rule: r.rule, message: r.message, where: `${n.state.path}:${r.line}`, time: c?.time ?? 0, author: c ? authors[c.author].name : "",
        });
      }
    }
    rows.sort((a, b) => b.time - a.time);
    const top = [...rules].sort((a, b) => b[1] - a[1]);
    const counts = top.slice(0, 5).map(([r, n]) => `${n} ${r || "without a rule"}`).join(", ") + (top.length > 5 ? `, and ${top.length - 5} other rules` : "");
    return {
      shape: "table", rows: rows.slice(0, 500),
      note: rows.length ? `${rows.length} found: ${counts}.${rows.length > 500 ? " Showing the 500 newest." : ""}` : undefined,
      columns: [
        { key: "rule", label: "Rule", type: "text" }, { key: "message", label: "Finding", type: "text" }, { key: "where", label: "Where", type: "text" },
        { key: "time", label: "Line written", type: "time" }, { key: "author", label: "By", type: "text" },
      ],
    };
  },
});
