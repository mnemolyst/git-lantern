import { css } from "../color.ts";
import { state } from "../state.ts";
import { canvasView, fit } from "./canvas.ts";
import { type Placed, settle } from "./force.ts";
import type { Env, Of } from "./view.ts";

export function graph2d(stage: HTMLElement, env: Env) {
  let G: ReturnType<typeof settle>;
  let directed = false;
  let drawn: { x: number; y: number; r: number; p: Placed }[] = [];
  return canvasView<Of<"graph">>(stage, env, {
    update(d) { directed = !!d.directed; G = settle(d, 2); env.legend(G.legend); },
    draw(g, w, h) {
      drawn = [];
      if (!G.nodes.length) return;
      const xs = G.nodes.map((n) => n.x), ys = G.nodes.map((n) => n.y);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const k = Math.min(1.6, (w - 90) / Math.max(1, x1 - x0), (h - 60) / Math.max(1, y1 - y0));
      const X = (x: number) => w / 2 + (x - (x0 + x1) / 2) * k, Y = (y: number) => h / 2 + (y - (y0 + y1) / 2) * k;
      const s = Math.max(0.45, Math.min(1, k));
      const on = (p: Placed) => env.lit(p.n.id, p.n.label);
      // With something selected, its direct partners stay lit too.
      const lit = new Set(G.nodes.filter(on));
      if (state.selected) for (const e of G.edges) { if (on(e.a)) lit.add(e.b); if (on(e.b)) lit.add(e.a); }
      const chosen = (e: (typeof G.edges)[number]) => !!state.selected && (on(e.a) || on(e.b));
      // Chosen links last, so they lie on top.
      for (const e of [...G.edges].sort((a, b) => Number(chosen(a)) - Number(chosen(b)))) {
        g.strokeStyle = css(chosen(e) ? "accent" : "muted");
        g.globalAlpha = chosen(e) ? 0.55 + 0.45 * e.weight : state.selected ? 0.08 : 0.25 + 0.5 * e.weight;
        g.lineWidth = 0.75 + 3 * e.weight; g.beginPath(); g.moveTo(X(e.a.x), Y(e.a.y)); g.lineTo(X(e.b.x), Y(e.b.y)); g.stroke();
        if (!directed) continue;
        const dx = X(e.b.x) - X(e.a.x), dy = Y(e.b.y) - Y(e.a.y), d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d, r = e.b.r * s + 1, tx = X(e.b.x) - ux * r, ty = Y(e.b.y) - uy * r, l = 5 + 3 * e.weight;
        g.fillStyle = g.strokeStyle; g.beginPath(); g.moveTo(tx, ty); g.lineTo(tx - ux * l - uy * l * 0.5, ty - uy * l + ux * l * 0.5); g.lineTo(tx - ux * l + uy * l * 0.5, ty - uy * l - ux * l * 0.5); g.fill();
      }
      drawn = G.nodes.map((p) => ({ p, x: X(p.x), y: Y(p.y), r: p.r * s }));
      for (const { p, x, y, r } of drawn) { g.globalAlpha = lit.has(p) ? 1 : 0.15; g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = p.color; g.fill(); g.lineWidth = 2; g.strokeStyle = css("surface"); g.stroke(); }
      g.globalAlpha = 1; g.font = "11px system-ui"; g.textAlign = "center"; g.textBaseline = "top"; g.lineWidth = 3; g.strokeStyle = css("surface"); g.fillStyle = css("text");
      const placed: number[][] = [];
      const free = (x: number, y: number, tw: number) => !placed.some(([a, b, c]) => Math.abs(c - y) < 13 && x - tw < b && x + tw > a);
      for (const { p, x, y, r } of [...drawn].sort((a, b) => Number(on(b.p)) - Number(on(a.p)) || b.r - a.r)) {
        if (!lit.has(p)) continue;
        const t = fit(g, p.n.name, 150), tw = g.measureText(t).width / 2;
        let tx = x, ty = y + r + 2;
        if (state.selected) {
          // The other ends must all be named: look further out until there's room, and draw a line back.
          const spots = [[x, ty], [x, y - r - 14], [x + r + tw + 4, y - 6], [x - r - tw - 4, y - 6]];
          for (let d = 14; d < 130; d += 14) spots.push([x, y + r + 2 + d], [x, y - r - 14 - d], [x + r + tw + d, y - 6 + d], [x - r - tw - d, y - 6 - d]);
          const spot = spots.map(([a, b]) => [Math.max(tw + 2, Math.min(w - tw - 2, a)), Math.max(2, Math.min(h - 14, b))]).find(([a, b]) => free(a, b, tw));
          if (spot) [tx, ty] = spot;
          if (Math.hypot(tx - x, ty + 6 - y) > r + tw + 16) { g.save(); g.lineWidth = 1; g.strokeStyle = css("muted"); g.beginPath(); g.moveTo(x, y); g.lineTo(tx, ty + 6); g.stroke(); g.restore(); }
        } else if (!free(tx, ty, tw)) continue;
        placed.push([tx - tw, tx + tw, ty]);
        g.strokeText(t, tx, ty); g.fillText(t, tx, ty);
      }
      g.lineWidth = 1;
    },
    spots: () => drawn.map((n) => ({ id: n.p.n.id, x: n.x, y: n.y })),
    hit(x, y) { const n = drawn.findLast((n) => (x - n.x) ** 2 + (y - n.y) ** 2 <= Math.max(8, n.r + 2) ** 2); return n ? G.info(n.p) : null; },
  });
}
