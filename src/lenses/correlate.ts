import { type Metric, defineLens } from "../core/api.ts";

export default defineLens({
  id: "correlate",
  name: "Compare two metrics",
  question: "Do these two things go together?",
  category: "Relations",
  shape: "points",
  settings: {
    x: { type: "metric", label: "Across", default: "churn", numeric: true },
    y: { type: "metric", label: "Up", default: "complexity", numeric: true },
    z: { type: "metric", label: "Depth (3D)", default: "age", numeric: true },
    size: { type: "metric", label: "Dot size", default: "lines", numeric: true },
    log: { type: "bool", label: "Logarithmic axes", default: true },
    control: { type: "bool", label: "Discount for sheer size", default: true },
  },
  presets: [
    { name: "Hotspots", question: "What is both complicated and constantly changing?", settings: { x: "commits", y: "complexity", z: "lines" } },
    { name: "Do complicated files break more?", question: "Does complexity go with bug fixes, beyond what size explains?", settings: { x: "complexity", y: "fixes", z: "churn" } },
    { name: "Old but busy", question: "Is old code left alone, or still being reworked?", settings: { x: "age", y: "churn", z: "complexity" } },
  ],
  compute(ctx, s, metrics) {
    const nodes = ctx.nodes();
    const [xs, ys, zs, sizes] = [s.x, s.y, s.z, s.size].map((id) => metrics.read(id, nodes, ctx));
    const lines = metrics.read("lines", nodes, ctx).map(Number);
    const keep = nodes.map((_, i) => i).filter((i) => xs[i] !== null && ys[i] !== null);
    const col = (v: any[]) => keep.map((i) => Number(v[i] ?? 0));
    const axis = (m: Metric) => ({ label: m.name, type: m.type, unit: m.unit });
    const rx = ranks(col(xs)), ry = ranks(col(ys)), rl = ranks(col(lines));
    const raw = pearson(rx, ry), viaSize = [pearson(rx, rl), pearson(ry, rl)];
    const denom = Math.sqrt((1 - viaSize[0] ** 2) * (1 - viaSize[1] ** 2));
    const partial = denom > 1e-6 ? (raw - viaSize[0] * viaSize[1]) / denom : NaN;
    const r = s.control && s.x !== "lines" && s.y !== "lines" ? partial : raw;
    let note = keep.length < 8 ? `Only ${keep.length} to compare, too few to say.` : Number.isNaN(r) ? "Size alone explains this." : `${words(r)} (rank correlation ${r.toFixed(2)}${r === partial ? `, or ${raw.toFixed(2)} before discounting size` : ""}, ${keep.length} compared).`;
    if (keep.length < nodes.length) note += ` ${nodes.length - keep.length} left out: no value for one of the axes.`;
    return {
      shape: "points", log: s.log, note,
      items: keep.map((i) => ({ id: nodes[i].id, name: nodes[i].name, label: nodes[i].label, path: nodes[i].path, x: Number(xs[i]), y: Number(ys[i]), z: Number(zs[i] ?? 0), size: Number(sizes[i] ?? 0) })),
      x: axis(metrics.get(s.x)), y: axis(metrics.get(s.y)), z: axis(metrics.get(s.z)), size: axis(metrics.get(s.size)),
    };
  },
});

const words = (r: number) => { const a = Math.abs(r); return a < 0.2 ? "Little or no link" : `${a < 0.4 ? "Weak" : a < 0.7 ? "Moderate" : "Strong"} ${r > 0 ? "link: they rise together" : "opposite link: one rises as the other falls"}`; };

/** Ranks with ties averaged, so one huge file can't dominate. */
export function ranks(v: number[]): number[] {
  const order = v.map((_, i) => i).sort((a, b) => v[a] - v[b]);
  const out = new Array(v.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && v[order[j + 1]] === v[order[i]]) j++;
    for (let k = i; k <= j; k++) out[order[k]] = (i + j) / 2;
    i = j + 1;
  }
  return out;
}
export function pearson(a: number[], b: number[]): number {
  const n = a.length, ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; ab += x * y; aa += x * x; bb += y * y; }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}
