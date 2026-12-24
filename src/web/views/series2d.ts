import { category, css, sequential } from "../color.ts";
import { h } from "../dom.ts";
import { date, num } from "../format.ts";
import { axisScale } from "./axis.ts";
import { canvasView } from "./canvas.ts";
import type { Env, Of } from "./view.ts";

type D = Of<"series">;
/** Ordered layers (like dates) share one ramp; people and kinds get distinct colors. */
export const seriesColor = (d: D, i: number) => (d.ordered ? sequential(0.15 + (0.85 * i) / Math.max(1, d.keys.length - 1)) : category(i));
export function seriesLegend(d: D) {
  const sw = (i: number) => h("span", {}, h("i", { style: { background: seriesColor(d, i) } }), d.keys[i]);
  if (!d.ordered) return d.keys.map((_, i) => i).filter((i) => d.values[i].some((v) => v > 0)).map(sw);
  if (d.keys.length < 2) return d.keys.map((_, i) => sw(i));
  return [h("span", {}, `${d.label ?? "Written"}: `, d.keys[0], h("span", { class: "ramp", style: { background: `linear-gradient(90deg, ${d.keys.map((_, i) => seriesColor(d, i)).join()})` } }), d.keys[d.keys.length - 1])];
}

export function series2d(stage: HTMLElement, env: Env) {
  let d: D, at = -1, geo = { L: 48, pw: 1 };
  const view = canvasView<D>(stage, env, {
    update(x) { d = x; at = -1; if (!d.x.length) d = { ...d, x: [0] }; env.legend(seriesLegend(d)); },
    draw(g, w, H) {
      const L = 48, B = 20, T = 8, pw = w - L - 10, ph = H - T - B, n = d.x.length;
      geo = { L, pw };
      const lines = d.stacked === false, total = lines ? d.values.flat() : d.x.map((_, i) => d.values.reduce((s, v) => s + v[i], 0));
      const Y = axisScale({ label: "", type: "number" }, total, false);
      const px = (i: number) => L + (n > 1 ? (i / (n - 1)) * pw : 0), py = (v: number) => T + (1 - Y.at(v)) * ph;
      g.font = "11px system-ui"; g.fillStyle = css("muted"); g.strokeStyle = css("line"); g.textAlign = "right"; g.textBaseline = "middle";
      for (const t of Y.ticks) { g.beginPath(); g.moveTo(L, py(t)); g.lineTo(L + pw, py(t)); g.stroke(); g.fillText(Y.text(t), L - 5, py(t)); }
      const low = d.x.map(() => 0);
      if (lines) d.values.forEach((v, k) => {
        g.beginPath(); g.lineWidth = 2; g.lineJoin = "round"; g.strokeStyle = seriesColor(d, k);
        for (let i = 0; i < n; i++) g.lineTo(px(i), py(v[i]));
        g.stroke(); g.lineWidth = 1;
      });
      else d.values.forEach((v, k) => {
        g.beginPath();
        for (let i = 0; i < n; i++) g.lineTo(px(i), py(low[i] + v[i]));
        for (let i = n - 1; i >= 0; i--) g.lineTo(px(i), py(low[i]));
        g.closePath(); g.fillStyle = seriesColor(d, k); g.fill();
        // A thin line of background keeps neighbours apart.
        g.strokeStyle = css("surface"); g.lineWidth = 1; g.stroke();
        for (let i = 0; i < n; i++) low[i] += v[i];
      });
      g.fillStyle = css("muted"); g.textBaseline = "bottom"; g.textAlign = "left"; g.fillText(date(d.x[0]), L, H - 2);
      if (n > 1) { g.textAlign = "right"; g.fillText(date(d.x[n - 1]), L + pw, H - 2); }
      if (at >= 0) { g.fillStyle = css("text"); g.fillRect(px(at), T, 1, ph); }
    },
    move(x, _y, e) {
      const n = d.x.length;
      const next = Math.max(0, Math.min(n - 1, Math.round(((x - geo.L) / geo.pw) * (n - 1))));
      const rows = d.keys.map((k, i) => [k, d.values[i][next]] as const).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
      const total = rows.reduce((s, [, v]) => s + v, 0);
      env.tip(e, date(d.x[next]), [...(d.stacked === false || rows.length < 2 ? [] : [`Total: ${num(total)} ${d.unit}`]), ...rows.slice(0, 8).map(([k, v]) => `${k}: ${num(v)}${d.stacked === false || rows.length < 2 ? ` ${d.unit}` : ` (${Math.round((100 * v) / total)}%)`}`), ...(rows.length > 8 ? [`and ${rows.length - 8} more`] : [])]);
      if (next !== at) { at = next; view.redraw(); }
    },
    leave() { at = -1; view.redraw(); },
  });
  return view;
}
