import { defineLens, eachRun } from "../core/api.ts";

const MAX_LINES = 5000;

export default defineLens({
  id: "source",
  name: "Source",
  question: "What does the code say, and when was each line written?",
  category: "Code",
  shape: "code",
  settings: { color: { type: "select", label: "Mark lines by", default: "age", options: { age: "Age", author: "Author" } } },
  async compute(ctx, s) {
    const { scope, repo, model } = ctx;
    const empty = (note: string) => ({ shape: "code" as const, by: s.color, title: "", start: 1, lines: [], owners: [], commits: {}, authors: [], note });
    if (scope.fid === undefined) return empty("Focus a file, class or function to read it here.");
    const state = repo.stateAt(scope.fid, ctx.pos);
    if (!state) return empty("This file didn't exist at the end of the window.");
    const sym = scope.sym ? repo.symbols(state).find((y) => y.name === scope.sym) : undefined;
    if (scope.sym && !sym) return empty("This didn't exist at the end of the window.");
    if (!state.lines) return empty("This file has no text to show.");
    const start = sym?.start ?? 0, end = Math.min(sym?.end ?? state.lines, start + MAX_LINES);
    const lines = (await repo.source(state)).split("\n").slice(start, end);
    const owners: number[] = [];
    const commits: Record<number, any> = {};
    eachRun(state.runs, start, end, (c, k) => {
      const x = model.commits[c];
      commits[c] = { sha: x.sha.slice(0, 8), author: model.authors[x.author].name, time: x.time, subject: x.subject };
      for (let i = 0; i < k && owners.length < MAX_LINES; i++) owners.push(c);
    });
    return { shape: "code", by: s.color, title: scope.label, start: start + 1, lines, owners, commits, authors: repo.authorRank.map((a) => model.authors[a].name), note: (sym?.end ?? state.lines) - start > MAX_LINES ? `Showing the first ${MAX_LINES} lines.` : undefined };
  },
});
