import { type LinkKind, defineLens } from "../core/api.ts";
import { pending } from "./_structure.ts";

const ROLES: [LinkKind, string][] = [["creates", "Creates it"], ["takes", "Is passed it"], ["gives", "Returns it"], ["holds", "Holds it"], ["extends", "Extends it"], ["uses", "Mentions it"]];

export default defineLens({
  id: "objects",
  name: "Objects",
  question: "What things does this code work with, and where are they made, passed and used?",
  category: "Structure",
  shape: ["table", "graph"],
  needsSymbols: true,
  settings: { show: { type: "select", label: "For a focused object, show", default: "graph", options: { graph: "Network", table: "List of places" } } },
  compute(ctx, s) {
    const fits = ctx.structure(), { scope } = ctx;
    if (!fits) return pending(ctx, { shape: "table", columns: [], rows: [] });
    if (scope.kind !== "class") {
      const fids = new Set(ctx.by("file").nodes().map((n) => n.fid)), rows: Record<string, any>[] = [];
      for (const [id, n] of fits.names) {
        if (n.kind !== "class" || !fids.has(n.fid)) continue;
        const by = new Map<LinkKind, Set<string>>();
        for (const l of fits.into(id)) { const x = by.get(l.kind); if (x) x.add(l.from); else by.set(l.kind, new Set([l.from])); }
        const count = (k: LinkKind) => by.get(k)?.size ?? 0, files = new Set(fits.into(id).map((l) => fits.fileOf(l.from))).size;
        if (files) rows.push({ id, name: n.name, file: n.path, creates: count("creates"), takes: count("takes"), gives: count("gives"), holds: count("holds"), files, lines: n.lines });
      }
      rows.sort((a, b) => b.creates + b.takes + b.gives + b.holds - (a.creates + a.takes + a.gives + a.holds));
      return {
        shape: "table", rows: rows.slice(0, 300), note: rows.length ? `${rows.length} kinds of object. Double-click one to see where it's made and used.` : "No classes, structs or interfaces found here.",
        columns: [{ key: "name", label: "Object", type: "text" }, { key: "creates", label: "Made by", type: "number" }, { key: "takes", label: "Passed to", type: "number" }, { key: "gives", label: "Returned by", type: "number" }, { key: "holds", label: "Held by", type: "number" }, { key: "files", label: "Files", type: "number" }, { key: "lines", label: "Lines", type: "number" }, { key: "file", label: "Defined in", type: "text" }],
      };
    }
    if (!fits.names.has(scope.id)) return { shape: "table", columns: [], rows: [], note: "This didn't exist at the end of the window." };
    // Its own methods work on it too, but that goes without saying.
    const mine = (id: string) => id === scope.id || id.startsWith(`${scope.id}::`), places = fits.into(scope.id).filter((l) => !mine(l.from));
    const role = (k: LinkKind) => ROLES.find(([x]) => x === k)?.[1] ?? "Mentions it", order = (k: LinkKind) => { const i = ROLES.findIndex(([x]) => x === k); return i < 0 ? 9 : i; };
    if (s.show === "table") return {
      shape: "table", note: places.length ? undefined : "Nothing found that uses it.",
      columns: [{ key: "role", label: "What it does", type: "text" }, { key: "name", label: "In", type: "text" }, { key: "where", label: "Where", type: "text" }],
      rows: places.sort((a, b) => order(a.kind) - order(b.kind)).slice(0, 500).map((l) => { const n = fits.names.get(l.from)!; return { id: l.from, name: n.name, ...(n.sym ? { file: n.path } : { name: n.path }), role: role(l.kind), where: `${n.path}:${l.line}` }; }),
    };
    const best = new Map<string, LinkKind>(), times = new Map<string, number>();
    for (const l of places) { times.set(l.from, (times.get(l.from) ?? 0) + 1); const b = best.get(l.from); if (!b || order(l.kind) < order(b)) best.set(l.from, l.kind); }
    const all = [...best].sort((a, b) => order(a[1]) - order(b[1]) || times.get(b[0])! - times.get(a[0])!), per = new Map<LinkKind, number>();
    // A share for each role, so a hundred users don't crowd out the one creator.
    const shown = all.filter(([, k]) => { const n = (per.get(k) ?? 0) + 1; per.set(k, n); return n <= 30; });
    const node = (id: string, group: string, size: number, note?: string) => { const n = fits.names.get(id)!; return { id, name: n.name, label: n.sym ? `${n.path} › ${n.name}` : n.path, path: n.path.split("/"), size, group, note }; };
    const parts = [...new Map(fits.out(scope.id).filter((l) => l.kind === "holds" || l.kind === "extends").map((l) => [l.to, l])).values()].filter((l) => !best.has(l.to));
    return {
      shape: "graph", directed: true,
      note: [per.size ? `${[...per].map(([k, n]) => `${role(k)}: ${n}`).join(". ")}.` : "Nothing found that uses it.", all.length > shown.length ? "Showing up to 30 of each." : ""].filter(Boolean).join(" "),
      nodes: [node(scope.id, "This object", 12, "The object in focus"), ...shown.map(([id, k]) => node(id, role(k), 2, role(k))), ...parts.map((l) => node(l.to, "Part of it", 3, l.kind === "extends" ? "It extends this" : "It holds one of these"))],
      links: [...shown.map(([id, k]) => ({ source: id, target: scope.id, weight: k === "creates" ? 3 : 1, label: role(k).toLowerCase() })), ...parts.map((l) => ({ source: scope.id, target: l.to, weight: 1, label: l.kind === "extends" ? "extends" : "holds" }))],
    };
  },
});
