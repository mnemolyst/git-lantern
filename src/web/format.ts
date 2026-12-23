import type { Axis } from "../core/api.ts";

export const num = (n: number) => (Math.abs(n) >= 10_000 ? Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n) : Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(n));
export const date = (t: number) => new Date(t).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
export function show(v: number | string | null, a: Axis): string {
  if (v === null) return "none";
  if (a.type === "time") return date(Number(v));
  if (typeof v === "string") return v;
  const s = a.unit === "B" ? (Math.abs(v) >= 1e6 ? `${num(v / 1e6)} MB` : Math.abs(v) >= 1e3 ? `${num(v / 1e3)} kB` : `${v} B`) : a.unit === "%" ? `${num(v)}%` : a.unit ? `${num(v)} ${Math.abs(v) === 1 ? (a.unit === "people" ? "person" : a.unit.replace(/s$/, "")) : a.unit}` : num(v);
  return a.change && v > 0 ? `+${s}` : s;
}
export const ago = (a: number, b: number) => {
  const d = Math.round((b - a) / 86_400_000);
  return d < 1 ? "under a day" : d < 60 ? `${d} day${d === 1 ? "" : "s"}` : d < 730 ? `${Math.round(d / 30.4)} months` : `${num(d / 365.25)} years`;
};
