import { type Ctx, type Metric, defineLens } from "../core/api.ts";
import { overTime, samples } from "../core/overtime.ts";
import type { Question } from "../llm/asker.ts";
import { codeKey, codeSubject, questionMetrics, readable } from "../llm/metrics.ts";
import { batchSetting, jobFor, pose, runFor, summary } from "./_ask.ts";
import correlate from "./correlate.ts";
import map from "./map.ts";

const REBUILD = "How much is lost when it's explained in words and rebuilt from them?";
const about = (s: Record<string, any>): Partial<Question> => ({ about: "code", ...(s.way === "rebuild" ? { task: "rebuild", kind: "score", prompt: REBUILD } : {}) });
const ask = (ctx: Ctx, s: Record<string, any>) => pose(ctx, s, about(s));
const nodesOf = (ctx: Ctx, s: Record<string, any>) => (s.show === "layers" ? samples(ctx, s.moments).flatMap((to) => ctx.at({ from: ctx.window.from, to }).nodes()) : ctx.nodes()).filter(readable);

/** Scores as three bands, so they can be drawn as layers. */
const bands = (m: Metric): Metric => ({ ...m, type: "category", categories: () => ["0 to 3", "4 to 6", "7 to 10"], compute: (n, ctx) => { const v = m.compute(n, ctx); return v === null ? null : Number(v) <= 3 ? "0 to 3" : Number(v) <= 6 ? "4 to 6" : "7 to 10"; } });

export default defineLens({
  id: "ask-code",
  name: "Ask about the code",
  question: "Put any question to a model, file by file or function by function.",
  category: "Ask",
  shape: ["tree", "series", "points", "table"],
  needsSymbols: true,
  settings: {
    prompt: { type: "text", label: "Question about each file or function", default: "How hard would this be for a newcomer to understand?" },
    way: { type: "select", label: "How", default: "ask", options: { ask: "Ask the question", rebuild: "Explain and rebuild (ignores the question)" } },
    kind: { type: "select", label: "Kind of answer", default: "score", options: { score: "Score, 0 to 10", yesno: "Yes or no", choice: "One of these choices" } },
    choices: { type: "text", label: "Choices, separated by commas", default: "core logic, input and output, glue, tests, configuration" },
    show: { type: "select", label: "Show as", default: "map", options: { map: "Map", layers: "Layers over time", points: "Points, against a metric", table: "Table" } },
    against: { type: "metric", label: "Metric to compare with (points)", default: "complexity", numeric: true },
    moments: { type: "number", label: "Moments to ask about (layers)", default: 6, min: 2, max: 40, step: 1 },
    model: { type: "model", label: "Model", default: "" },
    batch: batchSetting,
  },
  presets: [
    { name: "What each file is for", question: "What role does each part play?", settings: { prompt: "What is this mainly?", kind: "choice" } },
    { name: "Hard to explain", question: "Which code can't be put into words? Explained, rebuilt from the explanation, and compared.", settings: { way: "rebuild" } },
    { name: "Hard to explain, or just complex?", question: "Is the code that's hard to put into words also the code with the most branches?", settings: { way: "rebuild", show: "points" } },
  ],
  async compute(ctx, s, metrics) {
    const { question, trouble } = await ask(ctx, s), nodes = nodesOf(ctx, s), answers = ctx.repo.ask!.answers(question), [metric] = questionMetrics(question);
    const what = nodes[0]?.sym ? nodes[0].kind : "file";
    const job = await jobFor(ctx, question, nodes.map((n) => codeSubject(ctx, n)), s.show === "layers" ? "version" : what, trouble, s.batch);
    const note = summary(nodes.map((n) => ({ answer: answers.get(codeKey(n)) })), question, s.show === "layers" ? "version" : what) || undefined;
    if (s.show === "points") return { ...await correlate.compute(ctx, { x: s.against, y: metric.type === "category" ? "lines" : metric, z: "lines", size: "lines", log: false, control: true }, metrics), job };
    if (s.show === "layers") return { ...await overTime(ctx, metric.type === "category" ? metric : bands(metric), metrics, samples(ctx, s.moments)), job, note };
    if (s.show === "map") return { ...await map.compute(ctx, { size: "lines", color: metric, height: metric.type === "category" ? "complexity" : metric, change: false, layout: "treemap" }, metrics), job, note };
    return {
      shape: "table", job, note,
      columns: [{ key: "name", label: what === "file" ? "File" : "Name", type: "text" }, { key: "answer", label: "Answer", type: question.kind === "score" ? "number" : "text" }, { key: "reason", label: "Why", type: "text" }, { key: "lines", label: "Lines", type: "number" }, { key: "file", label: "Where", type: "text" }],
      rows: nodes.map((n) => ({ n, a: answers.get(codeKey(n)) })).filter(({ a }) => a).sort((a, b) => Number(b.a!.value) - Number(a.a!.value) || 0).slice(0, 500)
        .map(({ n, a }) => ({ id: n.id, name: n.sym ? n.name : n.label, ...(n.sym ? { file: n.state.path } : {}), answer: a!.value ?? "no answer", reason: a!.reason, lines: n.sym ? n.sym.end - n.sym.start : n.state.lines })),
    };
  },
  async run(ctx, s, on) {
    const { question, trouble } = await ask(ctx, s);
    await runFor(ctx, question, nodesOf(ctx, s).map((n) => codeSubject(ctx, n)), on, trouble, s.batch);
  },
});
