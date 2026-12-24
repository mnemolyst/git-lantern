import { defineMetric, type Ctx, type Node } from "../core/api.ts";

const functions = (n: Node, ctx: Ctx) => (n.sym ? [n.sym] : ctx.repo.symbols(n.state).filter((s) => s.kind === "function"));

export default [
  defineMetric({ id: "complexity", name: "Complexity", description: "Paths through the code (cyclomatic). A file is the sum of its functions.", kind: "state", type: "number", needsSymbols: true,
    compute: (n, ctx) => { const f = functions(n, ctx); return f.length ? f.reduce((s, x) => s + x.complexity, 0) : null; } }),
  defineMetric({ id: "branches", name: "Branches", description: "ifs, loops and cases: roughly, how many special cases it handles.", kind: "state", type: "number", needsSymbols: true,
    compute: (n, ctx) => { const f = functions(n, ctx); return f.length ? f.reduce((s, x) => s + x.branches, 0) : null; } }),
  defineMetric({ id: "longest-function", name: "Longest function", description: "Lines in the longest function.", kind: "state", type: "number", total: "max", unit: "lines", needsSymbols: true,
    compute: (n, ctx) => { const f = functions(n, ctx); return f.length ? Math.max(...f.map((s) => s.end - s.start)) : null; } }),
  defineMetric({ id: "parameters", name: "Most parameters", description: "Parameters taken by the function with the most.", kind: "state", type: "number", total: "max", needsSymbols: true,
    compute: (n, ctx) => { const f = functions(n, ctx); return f.length ? Math.max(...f.map((s) => s.params)) : null; } }),
];
