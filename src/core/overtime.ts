/** Draws any metric over time: for the panel, the timeline, and answers about code. */
import type { Metric, MetricReader, Shape } from "./api.ts";
import type { Ctx, Node } from "./repo.ts";

/** Evenly spaced moments across the window. */
export function samples(ctx: Ctx, n = 80): number[] {
  const from = Math.max(ctx.window.from, ctx.model.posTime[0]);
  const { to } = ctx.window;
  return to <= from ? [to] : Array.from({ length: n }, (_, i) => Math.round(from + ((to - from) * i) / Math.max(1, n - 1)));
}

export type Split = "none" | "folder" | "item";
const TOP = 7;

/**
 * One value per group at each moment. Categories become layers of lines of code.
 * An activity metric counts what happened since the moment before.
 */
export async function overTime(ctx: Ctx, metric: Metric, reader: MetricReader, x: number[], split: Split = "none"): Promise<Extract<Shape, { shape: "series" }>> {
  const kinds = metric.type === "category", how = kinds ? "sum" : metric.total ?? "sum";
  const groupOf = (n: Node, v: unknown) => {
    if (kinds) return String(v);
    if (split === "item") return n.name;
    if (split === "none") return metric.name;
    const deep = ctx.scope.dir ? ctx.scope.dir.split("/").length - 1 : 0;
    return n.path[deep] ?? "(files here)";
  };
  const acc = new Map<string, { sum: Float64Array; weight: Float64Array }>();
  let paused = performance.now();
  for (let i = 0; i < x.length; i++) {
    const at = ctx.at({ from: i ? x[i - 1] + 1 : Math.min(ctx.window.from, x[0]), to: x[i] }), nodes = at.nodes();
    const values = reader.read(metric, nodes, at);
    nodes.forEach((n, k) => {
      const v = values[k];
      if (v === null) return;
      const key = groupOf(n, v), lines = n.sym ? n.sym.end - n.sym.start : n.state.lines, y = kinds ? lines : Number(v);
      let a = acc.get(key);
      if (!a) acc.set(key, (a = { sum: new Float64Array(x.length), weight: new Float64Array(x.length) }));
      if (how === "max") a.sum[i] = Math.max(a.sum[i], y);
      else if (how === "mean") { a.sum[i] += y * lines; a.weight[i] += lines; }
      else a.sum[i] += y;
    });
    // Long histories take a moment, and other panels are waiting too.
    if (performance.now() - paused > 40) { await Bun.sleep(0); paused = performance.now(); }
  }
  const done = [...acc].map(([key, a]) => ({ key, values: Array.from(a.sum, (s, i) => (how === "mean" ? (a.weight[i] ? s / a.weight[i] : 0) : s)), weight: a.weight }));
  const most = (v: number[]) => v.reduce((a, b) => Math.max(a, b), 0);
  const order = kinds ? metric.categories?.(ctx) : undefined;
  done.sort((a, b) => (order ? order.indexOf(a.key) - order.indexOf(b.key) : most(b.values) - most(a.values)));
  const shown = done.length > TOP + 1 ? done.slice(0, TOP) : done, rest = done.slice(shown.length);
  if (rest.length && how === "sum") shown.push({ key: "Everything else", values: x.map((_, i) => rest.reduce((s, r) => s + r.values[i], 0)), weight: rest[0].weight });
  return {
    shape: "series", x, keys: shown.map((s) => s.key), values: shown.map((s) => s.values), unit: kinds ? "lines" : metric.unit ?? "", stacked: how === "sum",
    note: rest.length && how !== "sum" ? `Showing the ${TOP} highest of ${done.length}.` : undefined,
  };
}
