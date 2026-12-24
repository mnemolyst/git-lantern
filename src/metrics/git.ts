import { defineMetric } from "../core/api.ts";
import { extension } from "../languages/index.ts";

const DAY = 86_400_000;
/** Goes by the words alone. For a better reading, ask a model and use its answers. */
export const soundsLikeFix = (subject: string) => /\b(fix(es|ed|ing)?|bug(s|fix)?|hotfix|crash(es|ed)?|regression|segfault|leak(s|ed)?|deadlock|race condition|broken|overflow)\b/i.test(subject) && !/\b(typos?|spelling|comments?|docs?|readme|changelog)\b/i.test(subject);
const authorNames = (ctx: any) => ctx.repo.authorRank.map((a: number) => ctx.model.authors[a].name);

export default [
  defineMetric({ id: "bytes", name: "File size", description: "Size in bytes. For a function, its share of the file.", kind: "state", type: "number", unit: "B",
    compute: (n) => (n.sym ? Math.round((n.state.size * (n.sym.end - n.sym.start)) / Math.max(1, n.state.lines)) : n.state.size) }),
  defineMetric({ id: "lines", name: "Lines", description: "Number of lines.", kind: "state", type: "number", unit: "lines",
    compute: (n) => (n.sym ? n.sym.end - n.sym.start : n.state.lines) }),
  defineMetric({ id: "equal", name: "Equal", description: "Everything the same size.", kind: "state", type: "number", compute: () => 1 }),
  defineMetric({ id: "churn", name: "Churn", description: "Lines added plus lines deleted.", kind: "activity", type: "number", unit: "lines",
    compute: (n, ctx) => ctx.edits(n).reduce((s, e) => s + e.added + e.deleted, 0) }),
  defineMetric({ id: "commits", name: "Commits", description: "How many commits changed it.", kind: "activity", type: "number", unit: "commits",
    compute: (n, ctx) => ctx.edits(n).length }),
  defineMetric({ id: "fixes", name: "Bug fixes", description: "Commits that changed it and whose message sounds like a fix.", kind: "activity", type: "number", unit: "commits",
    compute: (n, ctx) => ctx.edits(n).filter((e) => soundsLikeFix(ctx.model.commits[e.commit].subject)).length }),
  defineMetric({ id: "fix-share", name: "Share of bug fixes", description: "How much of the work on it sounds like fixing.", kind: "activity", type: "number", unit: "%", total: "mean",
    compute: (n, ctx) => { const e = ctx.edits(n); return e.length ? Math.round((100 * e.filter((x) => soundsLikeFix(ctx.model.commits[x.commit].subject)).length) / e.length) : null; } }),
  defineMetric({ id: "contributors", name: "Contributors", description: "How many people changed it.", kind: "activity", type: "number", total: "max", unit: "people",
    compute: (n, ctx) => new Set(ctx.edits(n).map((e) => e.author)).size }),
  defineMetric({ id: "last-changed", name: "Last changed", description: "When it was last touched, up to the end of the window.", kind: "state", type: "time",
    compute: (n, ctx) => ctx.allEdits(n).findLast((e) => e.time <= ctx.window.to)?.time ?? null }),
  defineMetric({ id: "file-type", name: "File type", description: "By file extension.", kind: "state", type: "category",
    compute: (n) => extension(n.state.path) || "(none)",
    categories: (ctx) => {
      const n = new Map<string, number>();
      for (const f of ctx.model.files) { const e = extension(f.states[0]?.path ?? "") || "(none)"; n.set(e, (n.get(e) ?? 0) + f.edits.length); }
      return [...n].sort((a, b) => b[1] - a[1]).map(([e]) => e);
    } }),
  defineMetric({ id: "top-author", name: "Top author", description: "Who wrote most of the lines that are there now.", kind: "state", type: "category",
    compute: (n, ctx) => {
      const by = new Map<number, number>();
      ctx.owners(n, (c, k) => { const a = ctx.model.commits[c].author; by.set(a, (by.get(a) ?? 0) + k); });
      const top = [...by].sort((a, b) => b[1] - a[1])[0];
      return top ? ctx.model.authors[top[0]].name : null;
    }, categories: authorNames }),
  defineMetric({ id: "age", name: "Average line age", description: "How long ago the average surviving line was written.", kind: "state", type: "number", total: "mean", unit: "days",
    compute: (n, ctx) => {
      let sum = 0, k = 0;
      ctx.owners(n, (c, m) => { sum += Math.max(0, ctx.window.to - ctx.model.commits[c].time) * m; k += m; });
      return k ? Math.round(sum / k / DAY) : null;
    } }),
  defineMetric({ id: "orphaned", name: "Orphaned lines", description: "Share of lines whose author made no commits in the 90 days before the window's end.", kind: "state", type: "number", total: "mean", unit: "%",
    compute: (n, ctx) => {
      const { commits } = ctx.model;
      let gone = 0, all = 0;
      ctx.owners(n, (c, k) => { all += k; if (!activeAuthors(ctx).has(commits[c].author)) gone += k; });
      return all ? Math.round((100 * gone) / all) : null;
    } }),
];

const active = new WeakMap<object, Set<number>>();
function activeAuthors(ctx: any): Set<number> {
  let s = active.get(ctx);
  if (!s) active.set(ctx, (s = new Set(ctx.model.commits.filter((c: any) => c.time <= ctx.window.to && c.time > ctx.window.to - 90 * DAY).map((c: any) => c.author))));
  return s!;
}
