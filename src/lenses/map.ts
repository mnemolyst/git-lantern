import { type Axis, type Metric, defineLens } from "../core/api.ts";

export default defineLens({
  id: "map",
  name: "Codebase map",
  question: "What is this project made of, and where are the big pieces?",
  category: "Shape",
  shape: "tree",
  settings: {
    size: { type: "metric", label: "Size", default: "lines", numeric: true },
    color: { type: "metric", label: "Color", default: "churn" },
    height: { type: "metric", label: "Height (3D)", default: "complexity", numeric: true },
    change: { type: "bool", label: "Color by change over the window", default: false },
    layout: { type: "select", label: "2D layout", default: "treemap", options: { treemap: "Treemap", bubble: "Bubbles" } },
  },
  presets: [
    { name: "Who wrote it", question: "Whose code is where?", settings: { color: "top-author" } },
    { name: "Recently touched", question: "Where has work been happening lately?", settings: { color: "last-changed" } },
    { name: "File types", question: "What kinds of files are here?", settings: { color: "file-type", size: "bytes" } },
    { name: "What grew", question: "Which parts grew or shrank in this window?", settings: { color: "lines", change: true } },
    { name: "Bug magnets", question: "Which code keeps needing fixes?", settings: { color: "fixes" } },
    { name: "Knowledge at risk", question: "Which code was written by people who have gone quiet?", settings: { color: "orphaned" } },
  ],
  compute(ctx, s, metrics) {
    const nodes = ctx.nodes();
    const sizes = metrics.read(s.size, nodes, ctx), colors = metrics.read(s.color, nodes, ctx, s.change), heights = metrics.read(s.height, nodes, ctx);
    // Times can't be used as an area directly: scale them so the newest is biggest.
    const isTime = metrics.get(s.size).type === "time";
    const times = isTime ? sizes.filter((x) => x !== null).map(Number) : [];
    const lo = Math.min(...times), hi = Math.max(...times);
    const area = (v: any) => (v === null ? 0 : isTime ? 1 + (99 * (v - lo)) / Math.max(1, hi - lo) : Math.max(0, Number(v)));
    const axis = (m: Metric, change = false): Axis => ({ label: m.name, type: m.type, unit: m.unit, change: change && m.type === "number", categories: m.categories?.(ctx) });
    return {
      shape: "tree", layout: s.layout,
      items: nodes.map((n, i) => ({ id: n.id, name: n.name, label: n.label, path: n.path, size: area(sizes[i]), color: colors[i], height: heights[i] === null ? null : area(heights[i]) })),
      size: axis(metrics.get(s.size)), color: axis(metrics.get(s.color), s.change), height: axis(metrics.get(s.height)),
    };
  },
});
