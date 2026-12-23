import { defineLens } from "../core/api.ts";
import { askSettings, gather, run, summary } from "./_ask.ts";

const { kind: _, choices: __, ...settings } = askSettings("How risky is this change? Consider how much could break and how hard it would be to notice.", "score");

export default defineLens({
  id: "score",
  name: "Score commits over time",
  question: "Have a local model score each commit, and watch the scores move.",
  category: "Ask",
  shape: "points",
  settings,
  presets: [
    { name: "Message quality over time", question: "Are the commit messages getting better or worse?", settings: { prompt: "How completely and accurately does the commit message describe the diff?" } },
  ],
  async compute(ctx, s) {
    const { question, rows, job } = await gather(ctx, { ...s, kind: "score", choices: "" });
    const lines = { label: "Lines changed", type: "number" as const, unit: "lines" };
    return {
      shape: "points", log: false, job,
      note: summary(rows, question) || undefined,
      // No id: a commit isn't something that can be focused.
      items: rows.filter((r) => typeof r.answer?.value === "number").map((r) => ({
        id: "", name: r.subject, label: `${r.subject}: ${r.answer!.reason}`, path: [], x: r.time, y: Number(r.answer!.value), z: Math.log10(1 + r.added + r.deleted), size: r.added + r.deleted,
      })),
      x: { label: "When", type: "time" }, y: { label: "Score", type: "number" }, z: { label: "Lines changed (powers of 10)", type: "number" }, size: lines,
    };
  },
  run: (ctx, s, on) => run(ctx, { ...s, kind: "score", choices: "" }, on),
});
