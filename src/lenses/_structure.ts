import type { Ctx, LinkKind, Shape, Structure } from "../core/api.ts";

/** What to return while the code is still being read. The panel asks again by itself. */
export const pending = <S extends Shape>(ctx: Ctx, empty: S): S => ({ ...empty, pending: ctx.repo.structure.progress });

const WORDS: Record<LinkKind, [one: string, many: string]> = {
  calls: ["call", "calls"], creates: ["creates it", "creates it"], takes: ["takes it", "takes it"], gives: ["returns it", "returns it"], holds: ["holds it", "holds it"], uses: ["mentions it", "mentions it"],
  extends: ["extends it", "extends it"], reads: ["read", "reads"], writes: ["change", "changes"], passes: ["hands it on", "hands it on"], lists: ["lists it", "lists it"], imports: ["import", "imports"],
};
export const describe = (n: Map<LinkKind, number>) => [...n].sort((a, b) => b[1] - a[1]).map(([k, c]) => (/ it$/.test(WORDS[k][0]) ? `${WORDS[k][0]}${c > 1 ? ` in ${c} places` : ""}` : k === "passes" ? `hands it on${c > 1 ? ` in ${c} places` : ""}` : `${c} ${WORDS[k][c === 1 ? 0 : 1]}`)).join(", ");

/** Tests and other people's code are rarely where understanding starts. */
export const aside = (path: string) => /(^|\/)(tests?|testing|spec|__tests__|deps|vendor|third[_-]party|external|node_modules|examples?|benchmarks?|fixtures)\//i.test(path) || /[._-](test|spec)\.\w+$|(^|\/)test_[^/]*$/i.test(path);

/** How much the rest of the code leans on each file, directly or not: PageRank over its links. */
export function importance(s: Structure, fids: Set<number>): Map<number, number> {
  const ids = [...fids], at = new Map(ids.map((f, i) => [f, i])), weights = ids.map(() => new Map<number, number>());
  for (const l of s.links) {
    const a = at.get(s.names.get(l.from)!.fid), b = at.get(s.names.get(l.to)!.fid);
    if (a !== undefined && b !== undefined && a !== b) weights[a].set(b, (weights[a].get(b) ?? 0) + 1);
  }
  let rank = ids.map(() => 1 / Math.max(1, ids.length));
  for (let turn = 0; turn < 40; turn++) {
    const next = ids.map(() => 0.15 / ids.length);
    let loose = 0;
    weights.forEach((out, a) => {
      // The hundredth call says less than the first.
      let sum = 0;
      for (const n of out.values()) sum += Math.log1p(n);
      if (!sum) { loose += rank[a]; return; }
      for (const [b, n] of out) next[b] += (0.85 * rank[a] * Math.log1p(n)) / sum;
    });
    rank = next.map((v) => v + (0.85 * loose) / ids.length);
  }
  return new Map(ids.map((f, i) => [f, rank[i]]));
}
