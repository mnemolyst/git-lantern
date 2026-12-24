import type { Found, LinkKind, Structure } from "../core/api.ts";

export const MAX_PARTS = 24;
export const short = (s: Structure, id: string) => s.names.get(id)!.name.split("::").pop()!.replace(/#\d+$/, "");
export const kindOf = (s: Structure, id: string) => s.names.get(id)!.kind;
export const uniq = (ids: string[]) => [...new Set(ids)];
/** Ids at the other end of an item's links, busiest first. */
export function ends(s: Structure, id: string, way: "in" | "out", ...kinds: LinkKind[]): string[] {
  const n = new Map<string, number>();
  for (const l of way === "in" ? s.into(id) : s.out(id)) if (kinds.includes(l.kind)) { const x = way === "in" ? l.from : l.to; n.set(x, (n.get(x) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1]).map(([x]) => x);
}
export const functions = (s: Structure, ids: string[]) => ids.filter((x) => kindOf(s, x) === "function");
export const classes = (s: Structure) => [...s.names].filter(([, n]) => n.kind === "class").map(([id]) => id);
export const parts = (...groups: [role: string, ids: string[]][]): Found["parts"] => {
  const seen = new Set<string>();
  return groups.flatMap(([role, ids]) => ids.filter((id) => !seen.has(id) && !!seen.add(id)).slice(0, MAX_PARTS).map((id) => ({ id, role })));
};
export const list = (names: string[], max = 3) => (names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "");
