import { type Ctx, type LinkKind, type Structure, defineLens } from "../core/api.ts";
import { describe, pending } from "./_structure.ts";

const KINDS: Record<string, LinkKind[]> = {
  all: ["calls", "creates", "takes", "gives", "holds", "uses", "extends", "reads", "writes", "passes", "lists", "imports"],
  calls: ["calls", "creates", "passes", "lists"], state: ["reads", "writes"], types: ["creates", "takes", "gives", "holds", "uses", "extends"], imports: ["imports"],
};
const MAX_LINKS = 300;

export default defineLens({
  id: "fits",
  name: "How it fits together",
  question: "What are the parts, and which depend on which?",
  category: "Structure",
  shape: "graph",
  needsSymbols: true,
  settings: {
    links: { type: "select", label: "Links", default: "all", options: { all: "Everything", calls: "Calls", state: "Reading and changing globals", types: "Types", imports: "Imports" } },
    level: { type: "select", label: "Parts", default: "auto", options: { auto: "Automatic", folder: "Folders and files here", file: "Files", function: "Functions, classes and globals" } },
    depth: { type: "number", label: "Steps from a focused function", default: 1, min: 1, max: 4, step: 1 },
    weak: { type: "number", label: "Links needed between two parts", default: 1, min: 1, max: 100, step: 1 },
  },
  presets: [
    { name: "Who calls what", question: "Which functions call which?", settings: { links: "calls", level: "function" } },
    { name: "Shared state", question: "Who reads and changes global variables?", settings: { links: "state", level: "function" } },
  ],
  compute(ctx, s) {
    const fits = ctx.structure();
    if (!fits) return pending(ctx, { shape: "graph", nodes: [], links: [], directed: true });
    const kinds = new Set(KINDS[s.links]), part = parts(ctx, fits, s.level, s.depth, kinds);
    const pairs = new Map<string, { a: string; b: string; n: Map<LinkKind, number>; sum: number }>();
    for (const l of fits.links) {
      if (!kinds.has(l.kind)) continue;
      const a = part(l.from), b = part(l.to);
      if (!a || !b || a === b) continue;
      const key = `${a}\0${b}`, p = pairs.get(key) ?? { a, b, n: new Map(), sum: 0 };
      p.n.set(l.kind, (p.n.get(l.kind) ?? 0) + 1); p.sum++;
      pairs.set(key, p);
    }
    const used = new Map<string, number>();
    for (const p of pairs.values()) used.set(p.b, (used.get(p.b) ?? 0) + p.sum);
    const found = [...pairs.values()].filter((p) => p.sum >= s.weak).sort((a, b) => b.sum - a.sum || used.get(b.b)! - used.get(a.b)!);
    // A few links to each much-used part say more than three hundred to one.
    const per = new Map<string, number>();
    const shown = found.length <= MAX_LINKS ? found : found.filter((p) => { const n = (per.get(p.b) ?? 0) + 1; per.set(p.b, n); return n <= 25; }).slice(0, MAX_LINKS);
    const size = new Map<string, number>();
    for (const p of shown) { size.set(p.a, size.get(p.a) ?? 0); size.set(p.b, (size.get(p.b) ?? 0) + p.sum); }
    return {
      shape: "graph", directed: true,
      note: [!shown.length ? "No links found here. git-lantern reads C, C++, Python, TypeScript and JavaScript." : "Arrows point at what is depended on. Worked out from names, so some links are missing or wrong.", found.length > shown.length ? `Showing ${shown.length} of ${found.length} links, up to 25 to each part.` : ""].filter(Boolean).join(" "),
      nodes: [...size].map(([id, n]) => ({ id, ...look(fits, id), size: Math.log1p(n), note: `Used ${n} time${n === 1 ? "" : "s"} from the parts shown` })),
      links: shown.map((p) => ({ source: p.a, target: p.b, weight: Math.log1p(p.sum), label: describe(p.n) })),
    };
  },
});

function look(fits: Structure, id: string) {
  if (id.startsWith("d:")) { const path = id.slice(2).split("/"), name = path.pop()!; return { name: `${name}/`, label: id.slice(2), path, group: "Folders" }; }
  const n = fits.names.get(id)!, path = n.path.split("/");
  if (n.kind === "file") { const name = path.pop()!; return { name, label: n.path, path, group: path.join("/") || "(top level)" }; }
  return { name: n.name, label: `${n.path} › ${n.name}`, path, group: n.kind === "global" ? "Globals" : path[path.length - 1] };
}

/** Which part of the picture something belongs to, or null if it isn't in it. */
function parts(ctx: Ctx, fits: Structure, level: string, depth: number, kinds: Set<LinkKind>): (id: string) => string | null {
  const { scope } = ctx, fids = new Set(ctx.by("file").nodes().map((n) => n.fid)), fid = (id: string) => fits.names.get(id)!.fid;
  if (scope.sym) {
    // Everything within a few steps, in either direction.
    const near = new Set([...fits.names.keys()].filter((id) => id === scope.id || id.startsWith(`${scope.id}::`)));
    let edge = [...near];
    for (let i = 0; i < depth; i++) {
      const next = new Set<string>();
      for (const id of edge) for (const l of [...fits.out(id), ...fits.into(id)]) if (kinds.has(l.kind)) for (const x of [l.from, l.to]) if (!near.has(x)) next.add(x);
      edge = [...next].slice(0, 80);
      for (const id of edge) near.add(id);
    }
    return (id) => (near.has(id) ? id : null);
  }
  // Inside one file: its own functions, and other files as wholes.
  if (scope.fid !== undefined && level !== "file" && level !== "folder") return (id) => (fid(id) === scope.fid ? (id === scope.id ? null : id) : level === "function" ? id : fits.fileOf(id));
  if (level === "function") return (id) => (fids.has(fid(id)) ? id : null);
  if (level === "file" || scope.fid !== undefined) return (id) => (scope.fid !== undefined || fids.has(fid(id)) ? fits.fileOf(id) : null);
  // Folders and files directly under the focus.
  const from = (scope.dir ?? "").length;
  const dirs = new Set([...fids].map((f) => fits.files.get(f)!.path.slice(from)).filter((p) => p.includes("/")).map((p) => p.split("/")[0]));
  // One lone folder isn't a picture: go one deeper.
  const deep = dirs.size <= 1 && level === "auto" ? 2 : 1;
  return (id) => {
    if (!fids.has(fid(id))) return null;
    const { path } = fits.names.get(id)!, rest = path.slice(from).split("/");
    return rest.length <= deep ? fits.fileOf(id) : `d:${path.slice(0, from)}${rest.slice(0, deep).join("/")}`;
  };
}
