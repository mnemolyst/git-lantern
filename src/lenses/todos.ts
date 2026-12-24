import { defineLens, eachRun } from "../core/api.ts";
import { functionAt } from "../core/tools.ts";
import { aside, pending } from "./_structure.ts";

export default defineLens({
  id: "todos",
  name: "TODOs by age",
  question: "Which notes to self have been waiting longest?",
  category: "Risk",
  shape: "table",
  needsSymbols: true,
  settings: { fresh: { type: "bool", label: "Only those written in this window", default: false }, tests: { type: "bool", label: "Include tests and other people's code", default: false }, tag: { type: "text", label: "Only this kind, such as FIXME (blank for all)", default: "" } },
  presets: [{ name: "New TODOs", question: "What was left for later during this window?", settings: { fresh: true } }],
  compute(ctx, s) {
    const fits = ctx.structure(), { commits, authors } = ctx.model;
    if (!fits) return pending(ctx, { shape: "table", columns: [], rows: [] });
    const rows: Record<string, any>[] = [], want = String(s.tag).trim().toUpperCase(), seen = new Set<number>();
    for (const n of ctx.by("file").nodes()) {
      if (seen.has(n.fid) || (!s.tests && ctx.scope.id === "repo" && aside(n.state.path))) continue;
      seen.add(n.fid);
      const f = fits.files.get(n.fid), only = ctx.scope.sym ? f?.syms.find((y) => y.name === ctx.scope.sym) : undefined;
      for (const t of f?.info?.todos ?? []) {
        if ((want && t.tag !== want) || (only && !(only.start < t.line && t.line <= only.end))) continue;
        let by = -1;
        eachRun(n.state.runs, t.line - 1, t.line, (c) => { by = c; });
        const c = commits[by];
        if (!c || (s.fresh && (c.time < ctx.window.from || c.time > ctx.window.to))) continue;
        const inside = functionAt(f!.syms, t.line);
        rows.push({ ...(inside ? { id: `f${n.fid}:${inside.name}`, name: inside.name, file: n.state.path } : { id: `f${n.fid}`, name: n.state.path }), tag: t.tag, text: t.text || "(says nothing more)", where: `${n.state.path}:${t.line}`, time: c.time, author: authors[c.author].name, days: Math.max(0, Math.round((ctx.window.to - c.time) / 86_400_000)) });
      }
    }
    rows.sort((a, b) => (s.fresh ? b.time - a.time : a.time - b.time));
    const old = rows.filter((r) => r.days > 730).length;
    return {
      shape: "table", rows: rows.slice(0, 500), note: rows.length ? `${rows.length} found${old ? `, ${old} of them more than two years old` : ""}.${rows.length > 500 ? " Showing 500." : ""}` : "None found.",
      columns: [{ key: "tag", label: "Kind", type: "text" }, { key: "text", label: "Note", type: "text" }, { key: "days", label: "Days old", type: "number" }, { key: "time", label: "Written", type: "time" }, { key: "author", label: "By", type: "text" }, { key: "where", label: "Where", type: "text" }],
    };
  },
});
