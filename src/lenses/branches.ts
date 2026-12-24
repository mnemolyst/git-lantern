import { type Ctx, defineLens } from "../core/api.ts";
import { walkSyntax } from "../core/symbols.ts";
import { languageOf } from "../languages/index.ts";

interface Leaf { parent: number; id?: string; name: string; label: string; kind: string; size: number; note?: string }
const MAX = 3000;
const PLACES = ["Folder", "File", "Class", "Function", "Outer"], CODE = ["Function", "Class", "Choice", "Loop", "Trouble", "Call", "Way out", "Other"];

/** What a piece of syntax is, in words that hold for any language. The first that fits wins. */
const KINDS: [RegExp, string][] = [
  [/^(function|method|generator_function|arrow_function|lambda)(_definition|_declaration|_expression)?$/, "Function"],
  [/^(class|struct|abstract_class|interface|enum|union)_(definition|declaration|specifier)|^namespace_definition$/, "Class"],
  [/^(if|elif|else|switch|match|case|default)_?(statement|clause|case)?$|^switch_(case|default)$|^(conditional|ternary)_expression$/, "Choice"],
  [/^(for|while|do|for_in|for_range)_?(statement|loop|clause|in_clause)?$|comprehension$/, "Loop"],
  [/^(try|catch|except|finally|throw|raise|with)_?(statement|clause)?$/, "Trouble"],
  [/^(return|break|continue|goto|yield)(_statement|_expression)?$|^yield$/, "Way out"],
  [/^(call|call_expression|new_expression|await_expression)$/, "Call"],
];
const kindOf = (type: string) => KINDS.find(([r]) => r.test(type))?.[1] ?? "Other";
/** Wrappers that only hold other things. Passing over them keeps the tree close to what people see. */
const DULL = /^(comment|statement_block|compound_statement|block|parenthesized_expression|expression_statement|program|module|translation_unit|class_body|declaration_list|field_declaration_list|switch_body|preproc_\w+|ERROR)$/;

async function syntax(ctx: Ctx, detail: string): Promise<Leaf[] | null> {
  const { scope } = ctx, state = ctx.repo.stateAt(scope.fid!, ctx.pos), lang = state && languageOf(state.path);
  if (!state || !lang || state.size > 1_000_000) return null;
  const syms = ctx.repo.symbols(state), own = scope.sym ? syms.find((y) => y.name === scope.sym) : undefined;
  if (scope.sym && !own) return null;
  const text = await ctx.repo.source(state), out: Leaf[] = [], open: { depth: number; at: number }[] = [];
  const whole = { parent: -1, id: scope.id, name: own?.name ?? state.path.split("/").pop()!, label: scope.label, kind: own ? (own.kind === "class" ? "Class" : "Function") : "Other", size: own ? own.end - own.start : state.lines };
  out.push(whole);
  await walkSyntax(text, lang, own?.start ?? 0, own?.end ?? state.lines + 1, (node, depth) => {
    while (open.length && open[open.length - 1].depth >= depth) open.pop();
    const kind = kindOf(node.type);
    if (DULL.test(node.type) || (detail === "blocks" && (kind === "Other" || kind === "Call"))) return;
    if (detail === "steps" && kind === "Other" && (!/statement$|declaration$/.test(node.type) || /^(parameter|field|import|export)_/.test(node.type))) return;
    const row = node.startPosition.row, end = node.endPosition.row;
    // The function in focus is the trunk, not its first branch.
    if (own && out.length === 1 && row === own.start && end === own.end - 1 && (kind === "Function" || kind === "Class")) return;
    const sym = kind === "Function" || kind === "Class" ? syms.find((y) => y.start === row && y.end === end + 1) : undefined;
    const around = sym ?? syms.findLast((y) => y.kind === "function" && y.start <= row && y.end > end) ?? own, first = node.text.slice(0, 200).split("\n")[0].trim();
    open.push({ depth, at: out.length });
    out.push({ parent: open.length > 1 ? open[open.length - 2].at : 0, id: around ? `f${scope.fid}:${around.name}` : scope.id, name: sym?.name ?? (first.length > 60 ? `${first.slice(0, 59)}…` : first), label: around ? `${state.path} › ${around.name}` : state.path, kind, size: end - row + 1, note: `Line ${row + 1}: ${node.type.replace(/_/g, " ")}` });
  });
  return out;
}

/** Folders, files, classes and functions. */
function places(ctx: Ctx): Leaf[] {
  const { scope } = ctx, base = scope.dir ?? "", at = new Map<string, number>(), out: Leaf[] = [{ parent: -1, id: scope.id, name: scope.label, label: scope.label, kind: "Folder", size: 0 }];
  const folder = (path: string): number => {
    if (path.length <= base.length) return 0;
    let i = at.get(path);
    if (i === undefined) {
      const parent = folder(path.replace(/[^/]+\/$/, "")), name = path.slice(0, -1);
      at.set(path, (i = out.length)); out.push({ parent, id: `d:${name}`, name: `${name.split("/").pop()}/`, label: name, kind: "Folder", size: 0 });
    }
    return i;
  };
  const add = (i: number, n: number) => { for (; i >= 0; i = out[i].parent) out[i].size += n; };
  for (const n of [...new Map(ctx.by("file").nodes().map((n) => [n.fid, n])).values()].sort((a, b) => a.label.localeCompare(b.label))) {
    const dir = folder(n.label.replace(/[^/]*$/, "")), file = out.length;
    add(dir, n.state.lines);
    out.push({ parent: dir, id: `f${n.fid}`, name: n.name.split("/").pop()!, label: n.label, kind: "File", size: n.state.lines });
    const open: { end: number; at: number }[] = [];
    for (const y of [...ctx.repo.symbols(n.state)].sort((a, b) => a.start - b.start || b.end - a.end)) {
      while (open.length && open[open.length - 1].end < y.end) open.pop();
      open.push({ end: y.end, at: out.length });
      out.push({ parent: open.length > 1 ? open[open.length - 2].at : file, id: `f${n.fid}:${y.name}`, name: y.name, label: `${n.label} › ${y.name}`, kind: y.kind === "class" ? "Class" : "Function", size: y.end - y.start, note: `${y.complexity} paths through it` });
    }
  }
  return out;
}

export default defineLens({
  id: "branches",
  name: "The code as a tree",
  question: "How does this branch out, and where does it grow thick and tangled?",
  category: "Shape",
  shape: "branches",
  needsSymbols: true,
  settings: {
    depth: { type: "number", label: "Branch out this many times", default: 6, min: 1, max: 30, step: 1 },
    smallest: { type: "number", label: "Leave out anything shorter than this many lines", default: 1, min: 1, max: 1000, step: 1 },
    detail: { type: "select", label: "Inside a file, show", default: "steps", options: { blocks: "Choices, loops and functions", steps: "Every statement and call", all: "Everything the parser sees" } },
  },
  presets: [{ name: "Only the choices", question: "How many ways can this go?", settings: { detail: "blocks", depth: 12 } }],
  async compute(ctx, s) {
    const inside = ctx.scope.fid !== undefined, all = inside ? await syntax(ctx, s.detail) : places(ctx);
    if (!all) return { shape: "branches", nodes: [], kinds: CODE, note: "git-lantern can't read the inside of this one." };
    // Nearest the trunk first, then the largest, until there's enough to look at.
    const depth: number[] = [], kept = new Set<number>();
    all.forEach((n, i) => depth.push(n.parent < 0 ? 0 : depth[n.parent] + 1));
    let cut = 0;
    for (const i of all.map((_, i) => i).sort((a, b) => depth[a] - depth[b] || all[b].size - all[a].size || a - b)) {
      if (depth[i] > s.depth || (i && (!kept.has(all[i].parent) || all[i].size < s.smallest))) { cut++; continue; }
      if (kept.size >= MAX) { cut++; continue; }
      kept.add(i);
    }
    const to = new Map([...kept].sort((a, b) => a - b).map((old, i) => [old, i])), deepest = Math.max(0, ...depth);
    return {
      shape: "branches", kinds: inside ? CODE : PLACES,
      note: `${to.size.toLocaleString("en")} pieces, up to ${deepest} deep.${cut ? ` ${cut.toLocaleString("en")} finer ones left out.` : ""} Thicker means more lines.${inside ? "" : " Focus a file or function to see inside it."}`,
      nodes: [...to.keys()].map((old) => ({ ...all[old], parent: all[old].parent < 0 ? -1 : to.get(all[old].parent)! })),
    };
  },
});
