import { type Ctx, defineLens } from "../core/api.ts";
import { askSettings, gather, run, summary } from "./_ask.ts";
import { linesOverTime, samples } from "./_time.ts";
import correlate from "./correlate.ts";
import map from "./map.ts";
import { questionMetrics } from "../llm/metrics.ts";
import type { Question } from "../llm/asker.ts";

export default defineLens({
  id: "ask",
  name: "Ask about each commit",
  question: "Put any question to a model, commit by commit.",
  category: "Ask",
  shape: ["table", "tree", "series", "points"],
  settings: {
    ...askSettings("Does this commit fix a bug?", "yesno"),
    show: { type: "select", label: "Show as", default: "table", options: { table: "Table of commits", map: "Map of the code they changed", layers: "Lines they wrote, over time", points: "Points, against a metric" } },
    against: { type: "metric", label: "Metric to compare with (points)", default: "complexity", numeric: true },
    only: { type: "text", label: "Show only this answer (blank for all)", default: "" },
  },
  presets: [
    { name: "Bug fixes", question: "Which commits fixed something that was broken?", settings: { only: "yes" } },
    { name: "Bug magnets, by a model", question: "Which code keeps needing fixes?", settings: { show: "map" } },
    { name: "Kinds of work", question: "What kind of work was each commit?", settings: { prompt: "What kind of work is this commit, mainly?", kind: "choice" } },
    { name: "Honest messages?", question: "Do the commit messages match what was really done?", settings: { prompt: "How completely and accurately does the commit message describe the diff?", kind: "score" } },
  ],
  async compute(ctx, s, metrics) {
    const { question, rows, job } = await gather(ctx, s);
    if (s.show !== "table") {
      const found = questionMetrics(question), metric = found[found.length - 1], note = summary(rows, question) || undefined;
      if (s.show === "map") return { ...await map.compute(ctx, { size: "lines", color: metric, height: metric.type === "category" ? "churn" : metric, change: false, layout: "treemap" }, metrics), job, note };
      if (s.show === "points") return { ...await correlate.compute(ctx, { x: s.against, y: metric.type === "category" ? "commits" : metric, z: "churn", size: "lines", log: false, control: true }, metrics), job };
      return { ...byAnswer(ctx, question), job, note };
    }
    const only = String(s.only).trim().toLowerCase();
    const shown = only ? rows.filter((r) => String(r.answer?.value ?? "").toLowerCase() === only) : rows;
    const { commits, authors } = ctx.model;
    return {
      shape: "table", job,
      note: [summary(rows, question), shown.length > 500 ? `Showing the latest 500 of ${shown.length}.` : ""].filter(Boolean).join(" ") || undefined,
      columns: [
        { key: "time", label: "When", type: "time" }, { key: "answer", label: "Answer", type: "text" }, { key: "subject", label: "Message", type: "text" },
        { key: "reason", label: "Why", type: "text" }, { key: "author", label: "Author", type: "text" }, { key: "sha", label: "Commit", type: "text" },
      ],
      rows: shown.slice(0, 500).map((r) => ({
        time: r.time, answer: !r.answer ? "" : r.answer.value === null ? "no answer" : String(r.answer.value), subject: r.subject,
        reason: r.answer?.reason ?? "", author: authors[commits[r.commit].author].name, sha: r.sha.slice(0, 8),
      })),
    };
  },
  run,
});

/** Living lines, layered by the answer for the commit that wrote them. */
function byAnswer(ctx: Ctx, q: Question) {
  const answers = ctx.repo.ask!.answers(q), x = samples(ctx), { commits } = ctx.model;
  const keys = [...(q.kind === "yesno" ? ["yes", "no"] : q.kind === "score" ? ["0 to 3", "4 to 6", "7 to 10"] : q.choices ?? []), "Not answered"];
  const by = linesOverTime(ctx, x, (c) => {
    const v = answers.get(commits[c].sha)?.value;
    if (v === undefined || v === null) return keys.length - 1;
    return q.kind === "score" ? (Number(v) <= 3 ? 0 : Number(v) <= 6 ? 1 : 2) : keys.indexOf(String(v));
  });
  return { shape: "series" as const, x, keys, values: keys.map((_, i) => by.get(i) ?? x.map(() => 0)), unit: "lines" };
}
