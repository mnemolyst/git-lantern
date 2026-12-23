import type { Ctx } from "../core/api.ts";

/** Evenly spaced moments across the window, for drawing change over time. */
export function samples(ctx: Ctx, n = 80): number[] {
  const from = Math.max(ctx.window.from, ctx.model.posTime[0]);
  const { to } = ctx.window;
  return to <= from ? [to] : Array.from({ length: n }, (_, i) => Math.round(from + ((to - from) * i) / (n - 1)));
}

/** Count the scope's lines at each moment, split by a property of the commit that wrote them. */
export function linesOverTime(ctx: Ctx, x: number[], keyOf: (commit: number) => number): Map<number, number[]> {
  const out = new Map<number, number[]>();
  let last = -2;
  x.forEach((t, i) => {
    const pos = ctx.repo.posAt(t);
    if (pos === last) { for (const v of out.values()) v[i] = v[i - 1]; return; }
    last = pos;
    for (const v of out.values()) v[i] = 0;
    if (pos >= 0) ctx.eachLine(pos, (c, k) => {
      const key = keyOf(c);
      let v = out.get(key);
      if (!v) out.set(key, (v = x.map(() => 0)));
      v[i] += k;
    });
  });
  return out;
}
