import { defineLens } from "../core/api.ts";
import { aside, importance, pending } from "./_structure.ts";

const COUNT = 30;

export default defineLens({
  id: "reading",
  name: "Where to start reading",
  question: "New here? Which files explain the most, and in what order?",
  category: "Structure",
  shape: "table",
  needsSymbols: true,
  settings: { tests: { type: "bool", label: "Include tests and other people's code", default: false } },
  compute(ctx, s) {
    const fits = ctx.structure();
    if (!fits) return pending(ctx, { shape: "table", columns: [], rows: [] });
    const nodes = ctx.by("file").nodes().filter((n, i, all) => all.findIndex((x) => x.fid === n.fid) === i);
    const files = nodes.filter((n) => fits.files.get(n.fid)?.info?.refs && (s.tests || !aside(n.label)));
    const rank = importance(fits, new Set(files.map((n) => n.fid))), top = Math.max(1e-9, ...rank.values());
    const users = new Map<number, Set<number>>(), uses = new Map<number, Set<number>>();
    const put = (m: Map<number, Set<number>>, a: number, b: number) => { const x = m.get(a); if (x) x.add(b); else m.set(a, new Set([b])); };
    for (const l of fits.links) { const a = fits.names.get(l.from)!.fid, b = fits.names.get(l.to)!.fid; if (a !== b && rank.has(a) && rank.has(b)) { put(users, b, a); put(uses, a, b); } }
    const starts = (fid: number) => fits.files.get(fid)!.syms.some((y) => y.kind === "function" && y.name === "main") || /(^|\/)(main|cli|__main__|app|index)\.\w+$/.test(fits.files.get(fid)!.path);
    const entry = files.filter((n) => starts(n.fid)).sort((a, b) => (uses.get(b.fid)?.size ?? 0) - (uses.get(a.fid)?.size ?? 0)).slice(0, 3);
    const order: { n: (typeof nodes)[number]; why: string }[] = nodes.filter((n) => /^(readme|contributing|architecture|design)\b/i.test(n.name) && !n.state.path.slice((ctx.scope.dir ?? "").length).includes("/")).slice(0, 4).map((n) => ({ n, why: "The authors' own introduction" }));
    const read = new Set<number>();
    const take = (n: (typeof nodes)[number], why: string) => { order.push({ n, why }); read.add(n.fid); };
    for (const n of entry) take(n, `A place where things start: leads to ${uses.get(n.fid)?.size ?? 0} other files`);
    const list = (v: string[]) => (v.length > 1 ? `${v.slice(0, -1).join(", ")} and ${v[v.length - 1]}` : v[0]);
    while (order.length < COUNT && read.size < files.length) {
      // Next: whatever matters most, with a nudge toward what has just been met.
      let best = -1, at: (typeof files)[number] | null = null;
      for (const n of files) {
        if (read.has(n.fid)) continue;
        let met = 0;
        for (const u of users.get(n.fid) ?? []) if (read.has(u)) met++;
        const score = rank.get(n.fid)! / top + 0.15 * Math.log1p(met);
        if (score > best) { best = score; at = n; }
      }
      if (!at) break;
      const used = users.get(at.fid)?.size ?? 0;
      // The best-known things it defines say what it's about.
      const known = fits.files.get(at.fid)!.syms.map((y) => ({ y, n: new Set(fits.into(`f${at!.fid}:${y.name}`).map((l) => fits.names.get(l.from)!.fid)).size })).filter((x) => x.n > 1).sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.y.name);
      if (!used) break;
      take(at, `Used by ${used} file${used === 1 ? "" : "s"}${known.length ? `. Home of ${list(known)}` : ""}`);
    }
    return {
      shape: "table", note: order.length ? "Ordered by how much of the code leans on each file, starting where the program starts." : "No code here that git-lantern can read.",
      columns: [{ key: "step", label: "#", type: "number" }, { key: "name", label: "File", type: "text" }, { key: "why", label: "Why", type: "text" }, { key: "lines", label: "Lines", type: "number" }],
      rows: order.map(({ n, why }, i) => ({ step: i + 1, id: `f${n.fid}`, name: n.state.path, why, lines: n.state.lines })),
    };
  },
});
