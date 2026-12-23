import { defineLens } from "../core/api.ts";
import { linesOverTime, samples } from "./_time.ts";

export default defineLens({
  id: "strata",
  name: "Code age strata",
  question: "How much code from each era is still alive?",
  category: "Time",
  shape: "series",
  settings: { by: { type: "select", label: "Layer by", default: "auto", options: { auto: "Automatic", week: "Week", month: "Month", quarter: "Quarter", year: "Year" } } },
  compute(ctx, s) {
    const { commits, posTime } = ctx.model;
    const x = samples(ctx);
    const days = (posTime[posTime.length - 1] - posTime[0]) / 86_400_000;
    const by = s.by !== "auto" ? s.by : days < 60 ? "week" : days < 300 ? "month" : days < 900 ? "quarter" : "year";
    const bucket = (t: number) => {
      const d = new Date(t), y = d.getUTCFullYear(), m = d.getUTCMonth();
      if (by === "year") return Date.UTC(y, 0);
      if (by === "quarter") return Date.UTC(y, m - (m % 3));
      if (by === "month") return Date.UTC(y, m);
      return Date.UTC(y, m, d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    };
    const label = (t: number) => {
      const d = new Date(t), y = d.getUTCFullYear();
      return by === "year" ? `${y}` : by === "quarter" ? `${y} Q${1 + Math.floor(d.getUTCMonth() / 3)}` : d.toISOString().slice(0, by === "month" ? 7 : 10);
    };
    const layers = [...linesOverTime(ctx, x, (c) => bucket(commits[c].time))].sort((a, b) => a[0] - b[0]);
    return { shape: "series", x, keys: layers.map(([t]) => label(t)), values: layers.map(([, v]) => v), unit: "lines", ordered: true };
  },
});
