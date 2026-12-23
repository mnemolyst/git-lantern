import { css } from "../color.ts";
import { related, state } from "../state.ts";
import { canvasView, fit } from "./canvas.ts";
import { type Placed, settle } from "./force.ts";
import type { Env, Of } from "./view.ts";

export function graph2d(stage: HTMLElement, env: Env) {
  let G: ReturnType<typeof settle>;
  let drawn: { x: number; y: number; r: number; p: Placed }[] = [];
  return canvasView<Of<"graph">>(stage, env, {
    update(d) { G = settle(d, 2); env.legend(G.legend); },
    draw(g, w, h) {
      drawn = [];
      if (!G.nodes.length) return;
      const xs = G.nodes.map((n) => n.x), ys = G.nodes.map((n) => n.y);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const k = Math.min(1.6, (w - 90) / Math.max(1, x1 - x0), (h - 60) / Math.max(1, y1 - y0));
      const X = (x: number) => w / 2 + (x - (x0 + x1) / 2) * k, Y = (y: number) => h / 2 + (y - (y0 + y1) / 2) * k;
      const s = Math.max(0.45, Math.min(1, k));
      const on = (p: Placed) => related(p.n.id, p.n.label);
      // With something selected, its direct partners stay lit too.
      const lit = new Set(G.nodes.filter(on));
      if (state.selected) for (const e of G.edges) { if (on(e.a)) lit.add(e.b); if (on(e.b)) lit.add(e.a); }
      g.strokeStyle = css("muted");
      for (const e of G.edges) {
        g.globalAlpha = !state.selected || on(e.a) || on(e.b) ? 0.25 + 0.5 * e.weight : 0.05;
        g.lineWidth = 0.75 + 3 * e.weight; g.beginPath(); g.moveTo(X(e.a.x), Y(e.a.y)); g.lineTo(X(e.b.x), Y(e.b.y)); g.stroke();
      }
      drawn = G.nodes.map((p) => ({ p, x: X(p.x), y: Y(p.y), r: p.r * s }));
      for (const { p, x, y, r } of drawn) { g.globalAlpha = lit.has(p) ? 1 : 0.15; g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = p.color; g.fill(); g.lineWidth = 2; g.strokeStyle = css("surface"); g.stroke(); }
      g.globalAlpha = 1; g.font = "11px system-ui"; g.textAlign = "center"; g.textBaseline = "top"; g.lineWidth = 3; g.strokeStyle = css("surface"); g.fillStyle = css("text");
      const placed: number[][] = [];
      for (const { p, x, y, r } of [...drawn].sort((a, b) => b.r - a.r)) {
        if (!lit.has(p)) continue;
        const t = fit(g, p.n.name, 150), tw = g.measureText(t).width / 2, ty = y + r + 2;
        if (placed.some(([a, b, c]) => Math.abs(c - ty) < 13 && x - tw < b && x + tw > a)) continue;
        placed.push([x - tw, x + tw, ty]);
        g.strokeText(t, x, ty); g.fillText(t, x, ty);
      }
      g.lineWidth = 1;
    },
    hit(x, y) { const n = drawn.findLast((n) => (x - n.x) ** 2 + (y - n.y) ** 2 <= Math.max(8, n.r + 2) ** 2); return n ? G.info(n.p) : null; },
  });
}
