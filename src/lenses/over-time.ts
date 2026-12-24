import { type Ctx, defineLens } from "../core/api.ts";
import { type Split, overTime, samples } from "../core/overtime.ts";

const moments = (ctx: Ctx, s: Record<string, any>) => samples(ctx, Math.max(2, Math.min(120, s.moments)));

export default defineLens({
  id: "over-time",
  name: "A metric over time",
  question: "How has this changed?",
  category: "Time",
  shape: "series",
  settings: {
    metric: { type: "metric", label: "Metric", default: "complexity" },
    split: { type: "select", label: "Split by", default: "folder", options: { none: "Nothing, one total", folder: "Folder", item: "File or function" } },
    moments: { type: "number", label: "Moments to measure", default: 40, min: 2, max: 120, step: 1 },
  },
  presets: [
    { name: "Where the work went", question: "Which parts got the attention, and when?", settings: { metric: "churn", split: "folder" } },
    { name: "Code by file type", question: "What has this been written in over the years?", settings: { metric: "file-type" } },
    { name: "How old the code is", question: "Is this code being renewed, or settling?", settings: { metric: "age" } },
  ],
  async compute(ctx, s, metrics) {
    const metric = metrics.get(s.metric);
    if (metric.type === "time") return { shape: "series", x: samples(ctx, 2), keys: [], values: [], unit: "", note: "Dates can't be added up. Pick another metric." };
    return overTime(ctx, metric, metrics, moments(ctx, s), s.split as Split);
  },
  versions: (ctx, s) => moments(ctx, s).flatMap((to) => ctx.at({ from: ctx.window.from, to }).nodes()),
});
