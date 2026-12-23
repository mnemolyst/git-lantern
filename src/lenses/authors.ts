import { defineLens } from "../core/api.ts";
import { linesOverTime, samples } from "./_time.ts";

export default defineLens({
  id: "authors",
  name: "Lines by author",
  question: "Whose lines make up this code, and how has that shifted?",
  category: "People",
  shape: "series",
  compute(ctx) {
    const { commits, authors } = ctx.model;
    const x = samples(ctx);
    const by = linesOverTime(ctx, x, (c) => commits[c].author);
    // Global rank, not rank in this window, so people keep their colors.
    const top = ctx.repo.authorRank.slice(0, 7);
    const keys = top.map((a) => authors[a].name), values = top.map((a) => by.get(a) ?? x.map(() => 0));
    const rest = [...by].filter(([a]) => !top.includes(a));
    if (rest.length) { keys.push("Everyone else"); values.push(x.map((_, i) => rest.reduce((s, [, v]) => s + v[i], 0))); }
    return { shape: "series", x, keys, values, unit: "lines" };
  },
});
