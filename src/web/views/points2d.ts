import { css } from "../color.ts";
import { show } from "../format.ts";
import { state } from "../state.ts";
import { axisScale } from "./axis.ts";
import { canvasView, fit } from "./canvas.ts";
import type { Env, Of, Target } from "./view.ts";

type D = Of<"points">;
export const pointInfo = (d: D, i: D["items"][number], z = false): Target => ({ id: i.id, label: i.label, title: i.label, lines: [`${d.x.label}: ${show(i.x, d.x)}`, `${d.y.label}: ${show(i.y, d.y)}`, ...(z ? [`${d.z.label}: ${show(i.z, d.z)}`] : []), `${d.size.label}: ${show(i.size, d.size)}`] });

export function points2d(stage: HTMLElement, env: Env) {
  let d: D;
  let dots: { x: number; y: number; r: number; i: D["items"][number] }[] = [];
  return canvasView<D>(stage, env, {
    update(x) { d = { ...x, items: [...x.items].sort((a, b) => b.size - a.size) }; env.legend([]); },
    draw(g, w, h) {
      dots = [];
      if (!d.items.length) return;
      const L = 60, B = 36, T = 12, R = 14, pw = w - L - R, ph = h - T - B;
      const X = axisScale(d.x, d.items.map((i) => i.x), d.log), Y = axisScale(d.y, d.items.map((i) => i.y), d.log);
      g.font = "11px system-ui"; g.strokeStyle = css("line"); g.fillStyle = css("muted"); g.lineWidth = 1;
      let lastX = -99;
      g.textBaseline = "top"; g.textAlign = "center";
      for (const t of X.ticks) { const x = L + X.at(t) * pw; if (x - lastX < 36) continue; lastX = x; g.beginPath(); g.moveTo(x, T); g.lineTo(x, T + ph); g.stroke(); g.fillText(X.text(t), x, T + ph + 4); }
      let lastY = 1e9;
      g.textBaseline = "middle"; g.textAlign = "right";
      for (const t of Y.ticks) { const y = T + (1 - Y.at(t)) * ph; if (lastY - y < 16) continue; lastY = y; g.beginPath(); g.moveTo(L, y); g.lineTo(L + pw, y); g.stroke(); g.fillText(Y.text(t), L - 5, y); }
      g.fillStyle = css("text"); g.textBaseline = "bottom"; g.fillText(`${d.x.label} →`, w - R, h - 2);
      g.save(); g.translate(9, T); g.rotate(-Math.PI / 2); g.textAlign = "right"; g.textBaseline = "middle"; g.fillText(`${d.y.label} →`, 0, 0); g.restore();
      const most = Math.max(1, ...d.items.map((i) => i.size));
      dots = d.items.map((i) => ({ i, x: L + X.at(i.x) * pw, y: T + (1 - Y.at(i.y)) * ph, r: 4 + 12 * Math.sqrt(Math.max(0, i.size) / most) }));
      for (const p of dots) {
        const on = env.lit(p.i.id, p.i.label);
        g.beginPath(); g.arc(p.x, p.y, p.r, 0, 7);
        g.globalAlpha = on ? 0.75 : 0.12; g.fillStyle = css("accent"); g.fill();
        g.globalAlpha = 1; g.lineWidth = 1.5; g.strokeStyle = state.selected && on ? css("text") : css("surface"); g.stroke();
      }
      // Name the ones furthest toward the top right, skipping any that would collide.
      const placed: [number, number, number][] = [];
      const score = (p: (typeof dots)[number]) => X.at(p.i.x) + Y.at(p.i.y) + (state.selected && env.lit(p.i.id, p.i.label) ? 9 : 0);
      g.textBaseline = "middle"; g.lineWidth = 3; g.strokeStyle = css("surface"); g.fillStyle = css("text");
      for (const p of [...dots].sort((a, b) => score(b) - score(a)).slice(0, 25)) {
        if (placed.length >= 8) break;
        const text = fit(g, p.i.name, 170), tw = g.measureText(text).width;
        const right = p.x + p.r + 4 + tw < w, x0 = right ? p.x + p.r + 4 : p.x - p.r - 4 - tw;
        if (x0 < L || placed.some(([a, b, y]) => Math.abs(y - p.y) < 14 && x0 < b && x0 + tw > a)) continue;
        placed.push([x0, x0 + tw, p.y]);
        g.textAlign = "left"; g.strokeText(text, x0, p.y); g.fillText(text, x0, p.y);
      }
      g.lineWidth = 1;
    },
    spots: () => dots.map((p) => ({ id: p.i.id, x: p.x, y: p.y })),
    hit(x, y) {
      const p = dots.findLast((p) => (x - p.x) ** 2 + (y - p.y) ** 2 <= Math.max(8, p.r + 2) ** 2);
      return p ? pointInfo(d, p.i) : null;
    },
  });
}
