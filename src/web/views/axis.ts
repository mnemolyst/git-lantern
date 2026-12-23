import type { Axis } from "../../core/api.ts";
import { date, num } from "../format.ts";

/** Maps values to 0..1, on a log or plain scale, with round-number ticks. */
export function axisScale(axis: Axis, values: number[], log: boolean) {
  const time = axis.type === "time";
  log &&= !time && Math.min(...values) >= 0;
  let lo = time ? Math.min(...values) : Math.min(0, ...values), hi = Math.max(...values, time ? -Infinity : 1);
  if (hi <= lo) hi = lo + 1;
  const f = log ? Math.log1p : (v: number) => v;
  if (!time) hi = log ? hi * 1.15 : hi + (hi - lo) * 0.05;
  const at = (v: number) => (f(v) - f(lo)) / (f(hi) - f(lo));
  const ticks: number[] = [];
  if (log) for (const v of [0, 1, 3, 10, 30, 100, 300, 1e3, 3e3, 1e4, 3e4, 1e5, 1e6, 1e7]) { if (v <= hi) ticks.push(v); }
  else {
    const raw = (hi - lo) / 5, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].find((s) => s * p >= raw)! * p;
    for (let v = time ? lo : Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  }
  return { at, ticks, text: (v: number) => (time ? date(v) : num(v)) };
}
