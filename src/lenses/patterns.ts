import { type Ctx, type Found, type Pattern, type Structure, defineLens } from "../core/api.ts";
import { patternId } from "../core/repo.ts";
import type { Subject } from "../llm/asker.ts";
import { jobFor, pose, runFor } from "./_ask.ts";
import { aside, pending } from "./_structure.ts";

interface Seen { p: Pattern; f: Found; id: string; mine: number }
const idOf = (p: Pattern, f: Found) => patternId(`${p.name}: ${f.name}`, f.parts.map((x) => x.id));

/** Found here, those most at home in the focus first. */
function seen(ctx: Ctx, fits: Structure, s: Record<string, any>): Seen[] {
  const { scope } = ctx, inside = new Set(ctx.by("file").nodes().map((n) => n.fid));
  const here = (id: string) => (scope.sym ? id === scope.id || id.startsWith(`${scope.id}::`) : scope.parts ? scope.parts.includes(id) : inside.has(fits.names.get(id)!.fid));
  return [...ctx.repo.patterns.values()].filter((p) => !s.kind || p.id === s.kind).flatMap((p) => fits.found(p).map((f) => ({ p, f, id: idOf(p, f), mine: f.parts.filter((x) => here(x.id)).length })))
    // From a folder, the centre has to be in it. From a function, taking part is enough.
    .filter((x) => x.mine && (scope.sym || scope.parts || here(x.f.parts[0].id)) && (s.tests || scope.sym || scope.parts || !aside(fits.names.get(x.f.parts[0].id)!.path)))
    .sort((a, b) => b.f.parts.length - a.f.parts.length);
}
const subject = (ctx: Ctx, fits: Structure, x: Seen): Subject => ({
  key: `x:${Bun.hash([x.id, ctx.pos, x.p.description].join("\n")).toString(36)}`, size: 5000,
  async text() {
    let out = `Pattern: ${x.p.name}. ${x.p.description}\nSuspected because: ${x.f.why}\n`;
    for (const part of x.f.parts.slice(0, 8)) {
      const n = fits.names.get(part.id)!, src = n.sym ? (await ctx.repo.source(fits.files.get(n.fid)!.state)).split("\n").slice(n.sym.start, n.sym.end).join("\n").slice(0, 700) : "";
      out += `\n${part.role}: ${n.name} in ${n.path}\n${src}\n`;
    }
    return out.slice(0, 6000);
  },
});
const ask = (ctx: Ctx, s: Record<string, any>) => pose(ctx, { ...s, kind: "yesno", prompt: "Is this code really an example of the pattern described?" }, { about: "code" });

export default defineLens({
  id: "patterns",
  name: "Design patterns",
  question: "Which familiar shapes does this code take, and who plays which part?",
  category: "Structure",
  shape: ["graph", "table"],
  needsSymbols: true,
  settings: {
    show: { type: "select", label: "Show as", default: "auto", options: { auto: "A list, or a picture for one pattern", table: "List", graph: "Picture" } },
    kind: { type: "pattern", label: "Pattern", default: "" },
    tests: { type: "bool", label: "Include tests and other people's code", default: false },
    check: { type: "bool", label: "Check them with a model", default: false },
    model: { type: "model", label: "Model", default: "" },
  },
  presets: [{ name: "Where patterns meet", question: "Which parts of the code belong to several patterns at once?", settings: { show: "graph" } }],
  async compute(ctx, s) {
    const fits = ctx.structure(), { scope } = ctx;
    if (!fits) return pending(ctx, { shape: "table", columns: [], rows: [] });
    const all = seen(ctx, fits, s), one = scope.kind === "pattern";
    const checks = s.check ? await ask(ctx, s) : null, answers = checks && ctx.repo.ask!.answers(checks.question);
    const job = checks ? await jobFor(ctx, checks.question, all.map((x) => subject(ctx, fits, x)), "pattern", checks.trouble) : undefined;
    if (s.show === "table" || (s.show === "auto" && !one)) return {
      shape: "table", job, note: all.length ? "Spotted by names and links, so treat these as likely, not certain. Double-click one to focus every panel on it." : "No patterns spotted here.",
      columns: [{ key: "kind", label: "Pattern", type: "text" }, { key: "name", label: "Around", type: "text" }, { key: "why", label: "Why", type: "text" }, ...(checks ? [{ key: "says", label: "Model agrees", type: "text" as const }] : []), { key: "parts", label: "Parts", type: "number" }],
      rows: all.slice(0, 500).map((x) => { const a = answers?.get(subject(ctx, fits, x).key); return { id: x.id, kind: x.p.name, name: x.f.name, why: x.f.why, parts: x.f.parts.length, ...(checks ? { says: a ? `${a.value ?? "no answer"}: ${a.reason}` : "" } : {}) }; }),
    };
    // One pattern: its parts by role, and the other patterns they belong to. Several: patterns joined by what they share.
    const me = one ? all.find((x) => x.id === scope.id) : undefined, nodes = new Map<string, any>(), links: { source: string; target: string; weight: number; label: string }[] = [];
    const part = (id: string, group: string, size: number, note: string) => { const n = fits.names.get(id)!; if (!nodes.has(id)) nodes.set(id, { id, name: n.name, label: n.sym || n.kind === "global" ? `${n.path} › ${n.name}` : n.path, path: n.path.split("/"), size, group, note }); };
    const hub = (x: Seen, group: string, size: number) => nodes.set(x.id, { id: x.id, name: `${x.p.name}: ${x.f.name}`, label: `${x.p.name}: ${x.f.name}`, path: [], size, group, note: x.f.why });
    if (me) {
      me.f.parts.forEach((x, i) => part(x.id, x.role, i ? 3 : 12, x.role));
      const mine = new Set(me.f.parts.map((x) => x.id)), pairs = new Set<string>();
      for (const id of mine) for (const l of fits.out(id)) if (mine.has(l.to) && !pairs.has(`${id}\0${l.to}`)) { pairs.add(`${id}\0${l.to}`); links.push({ source: id, target: l.to, weight: 2, label: l.kind }); }
      const [centre] = me.f.parts;
      for (const x of me.f.parts.slice(1)) if (!links.some((l) => l.source === x.id || l.target === x.id)) links.push({ source: x.id, target: centre.id, weight: 1, label: x.role.toLowerCase() });
      const others = all.filter((x) => x !== me).map((x) => ({ x, share: x.f.parts.filter((y) => mine.has(y.id)) })).sort((a, b) => b.share.length - a.share.length).slice(0, 8);
      for (const { x, share } of others) { hub(x, "Another pattern", 5); for (const y of share) links.push({ source: y.id, target: x.id, weight: 0.5, label: `also: ${y.role.toLowerCase()}` }); }
      return { shape: "graph", directed: true, job, note: `${me.p.description} Here: ${me.f.why}.${others.length ? ` Its parts also play a role in ${others.length} other pattern${others.length === 1 ? "" : "s"}.` : ""}`, nodes: [...nodes.values()], links };
    }
    const shown = all.slice(0, 40), times = new Map<string, number>();
    for (const x of shown) for (const y of x.f.parts) times.set(y.id, (times.get(y.id) ?? 0) + 1);
    for (const x of shown) hub(x, x.p.name, 6);
    for (const x of shown) for (const [i, y] of x.f.parts.entries()) {
      // The centre, and whatever ties this pattern to another.
      if (i && times.get(y.id)! < 2) continue;
      part(y.id, "Code", times.get(y.id)!, `Part of ${times.get(y.id)} pattern${times.get(y.id) === 1 ? "" : "s"}`);
      links.push({ source: x.id, target: y.id, weight: 1, label: y.role.toLowerCase() });
    }
    return { shape: "graph", job, note: shown.length ? `Code in the middle belongs to several patterns.${all.length > shown.length ? ` Showing the largest ${shown.length} of ${all.length}.` : ""}` : "No patterns spotted here.", nodes: [...nodes.values()], links };
  },
  async run(ctx, s, on) {
    const fits = await ctx.repo.structure.wait(ctx.pos), { question, trouble } = await ask(ctx, s);
    if (fits && s.check) await runFor(ctx, question, seen(ctx, fits, s).map((x) => subject(ctx, fits, x)), on, trouble);
  },
});
