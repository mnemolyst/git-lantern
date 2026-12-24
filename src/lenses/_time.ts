import type { Ctx } from "../core/api.ts";
export { samples } from "../core/overtime.ts";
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
