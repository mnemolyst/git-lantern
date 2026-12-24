import type { Ctx, Metric, Node } from "../core/api.ts";
import { type Question, type Subject, questionId } from "./asker.ts";

const MAX_CHARS = 6000;

/** The same text gets the same key, in any file and at any time. */
export const codeKey = (n: Node) => `c:${n.sym?.hash ?? n.state.blob}`;
export const codeSubject = (ctx: Ctx, n: Node): Subject => ({
  key: codeKey(n), size: Math.min(MAX_CHARS, Math.round((n.state.size * (n.sym ? n.sym.end - n.sym.start : n.state.lines)) / Math.max(1, n.state.lines))) + 80,
  async text() {
    const all = (await ctx.repo.source(n.state)).split("\n").slice(n.sym?.start ?? 0, n.sym?.end).join("\n");
    // The start and the end say more than the middle.
    const body = all.length > MAX_CHARS ? `${all.slice(0, MAX_CHARS * 0.7)}\n[${all.length - MAX_CHARS} characters left out]\n${all.slice(-MAX_CHARS * 0.3)}` : all;
    return `${n.kind === "file" ? "File" : n.kind === "class" ? "Class" : "Function"}: ${n.label}\n\n${body}`;
  },
});
/** Data files and binaries have nothing to say, and long ones cost the most. */
export const readable = (n: Node) => n.state.lines > 0 && n.state.size < 1_000_000;

/** Answers as ordinary metrics, usable in every lens. */
export function questionMetrics(q: Question): Metric[] {
  const id = questionId(q), short = q.prompt.trim().replace(/\s+/g, " "), name = short.length > 48 ? `${short.slice(0, 47)}…` : short;
  const base = { question: q, description: `${short} (answered by ${q.model})` };
  const answer = (key: string, ctx: Ctx) => ctx.repo.ask?.answers(q).get(key)?.value ?? null;
  const categories = () => (q.kind === "yesno" ? ["yes", "no"] : q.choices ?? []);
  if (q.about === "code") {
    const one = (n: Node, ctx: Ctx) => answer(codeKey(n), ctx);
    if (q.kind === "score") return [{ ...base, id, name, kind: "state", type: "number", total: "mean", needsSymbols: true, compute: one }];
    return [{ ...base, id, name, kind: "state", type: "category", needsSymbols: true, compute: one, categories }];
  }
  const all = (n: Node, ctx: Ctx) => ctx.edits(n).map((e) => answer(ctx.model.commits[e.commit].sha, ctx)).filter((v) => v !== null);
  if (q.kind === "score") return [{ ...base, id, name: `${name} (average)`, kind: "activity", type: "number", total: "mean", compute: (n, ctx) => { const v = all(n, ctx); return v.length ? v.reduce((s: number, x) => s + Number(x), 0) / v.length : null; } }];
  if (q.kind === "yesno") return [
    { ...base, id, name: `${name} (share of commits)`, kind: "activity", type: "number", unit: "%", total: "mean", compute: (n, ctx) => { const v = all(n, ctx); return v.length ? Math.round((100 * v.filter((x) => x === "yes").length) / v.length) : null; } },
    { ...base, id: `${id}-n`, name: `${name} (commits)`, kind: "activity", type: "number", unit: "commits", compute: (n, ctx) => all(n, ctx).filter((x) => x === "yes").length },
  ];
  return [{ ...base, id, name: `${name} (most often)`, kind: "activity", type: "category", categories, compute: (n, ctx) => {
    const by = new Map<string, number>();
    for (const v of all(n, ctx)) by.set(String(v), (by.get(String(v)) ?? 0) + 1);
    return [...by].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  } }];
}
