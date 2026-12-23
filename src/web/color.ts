import type { Axis } from "../core/api.ts";
import { h } from "./dom.ts";
import { show } from "./format.ts";
import { state } from "./state.ts";

// Validated for color-blind separation in this order. Don't reorder or extend: an eighth-plus category becomes "Other".
const CATEGORY = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef"],
};
const RAMP = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];
const LESS = { light: ["#efefef", "#84b9f3", "#1b64be"], dark: ["#383838", "#2370cd", "#84b9f3"] };
const MORE = { light: ["#efefef", "#f2a0a0", "#c22f31"], dark: ["#383838", "#b33a3b", "#f59a9a"] };

export const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
export const category = (i: number) => CATEGORY[state.theme][i] ?? css("muted");
/** Low values sit close to the background in both themes. */
const ramp = () => (state.theme === "dark" ? [...RAMP].reverse() : RAMP);

function mix(stops: string[], t: number): string {
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
  const p = (s: string, k: number) => parseInt(s.slice(1 + k * 2, 3 + k * 2), 16);
  return "#" + [0, 1, 2].map((k) => Math.round(p(stops[i], k) * (1 - f) + p(stops[i + 1], k) * f).toString(16).padStart(2, "0")).join("");
}
export const sequential = (t: number) => mix(ramp(), t);

/** Black or white, whichever reads better on this fill. */
export function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? "#111111" : "#ffffff";
}

export interface Scale { of(v: number | string | null): string; legend: HTMLElement[] }

export function scaleFor(axis: Axis, values: (number | string | null)[]): Scale {
  const empty = css("empty");
  const swatch = (color: string, label: string) => h("span", {}, h("i", { style: { background: color } }), label);
  const none = values.some((v) => v === null) ? [swatch(empty, "No value")] : [];
  if (axis.type === "category") {
    const order = axis.categories ?? [...new Set(values.filter((v) => v !== null))] as string[];
    const at = new Map(order.map((c, i) => [c, i]));
    const present = new Set(values);
    const top = order.slice(0, 7).filter((c) => present.has(c));
    const more = order.slice(7).some((c) => present.has(c));
    return {
      of: (v) => (v === null ? empty : category(at.get(String(v)) ?? 99)),
      legend: [...top.map((c) => swatch(category(at.get(c)!), c)), ...(more ? [swatch(css("muted"), "Other")] : []), ...none],
    };
  }
  const nums = values.filter((v) => v !== null).map(Number);
  if (axis.change) {
    const m = Math.max(1, ...nums.map(Math.abs)), t = (v: number) => Math.log1p(Math.abs(v)) / Math.log1p(m);
    const { theme } = state;
    const stops = [...[...LESS[theme]].reverse(), ...MORE[theme].slice(1)];
    return {
      of: (v) => (v === null ? empty : mix((Number(v) < 0 ? LESS : MORE)[theme], t(Number(v)))),
      legend: [h("span", {}, `${axis.label}, change:`), h("span", {}, show(-m, axis), h("span", { class: "ramp", style: { background: `linear-gradient(90deg, ${stops.join()})` } }), show(m, axis)), ...none],
    };
  }
  // Start at the 5th percentile so a few tiny values don't use up the light end.
  const sorted = [...nums].sort((a, b) => a - b);
  const lo = axis.type === "time" ? sorted[0] : sorted[Math.floor(sorted.length * 0.05)] ?? 0, hi = Math.max(sorted[sorted.length - 1] ?? 0, axis.type === "time" ? 0 : lo);
  if (nums.length && lo === hi) return { of: (v) => (v === null ? empty : sequential(0.5)), legend: [h("span", {}, `${axis.label}: ${show(lo, axis)}`), ...none] };
  // Code metrics are heavily skewed; a log ramp keeps the small ones apart.
  const t = axis.type === "time" ? (v: number) => (hi > lo ? (v - lo) / (hi - lo) : 1) : (v: number) => (Math.log1p(Math.max(0, v)) - Math.log1p(lo)) / (Math.log1p(hi) - Math.log1p(lo));
  return {
    of: (v) => (v === null ? empty : sequential(t(Number(v)))),
    legend: nums.length ? [h("span", {}, `${axis.label}:`), h("span", {}, show(lo, axis), h("span", { class: "ramp", style: { background: `linear-gradient(90deg, ${ramp().join()})` } }), show(hi, axis)), ...none] : none,
  };
}
