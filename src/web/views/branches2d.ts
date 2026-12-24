import { css } from "../color.ts";
import { type Branches, grow } from "./branches.ts";
import { canvasView, fit } from "./canvas.ts";
import type { Env } from "./view.ts";

/** A tree drawn flat, growing upward. Branches leave in the order they're written, left to right. */
export function branches2d(stage: HTMLElement, env: Env) {
  let d: Branches, T: ReturnType<typeof grow>, p: { x0: number; y0: number; x1: number; y1: number }[] = [], shown: typeof p = [];
  return canvasView<Branches>(stage, env, {
    update(x) {
      d = x; T = grow(d); p = [];
      env.legend(T.legend);
      // Each piece gets a slice of its parent's fan, as wide as what hangs off it.
      const fan = d.nodes.map(() => ({ a: -Math.PI / 2, w: 2.6 }));
      d.nodes.forEach((n, i) => {
        const at = n.parent < 0 ? { x: 0, y: 0 } : { x: p[n.parent].x1, y: p[n.parent].y1 }, { a, w } = fan[i], long = (n.parent < 0 ? 0.7 : 1) * 0.8 ** T.depth[i] * (0.6 + 0.6 * Math.min(1, T.leaves[i] / Math.max(1, T.leaves[0]) * 4));
        p.push({ x0: at.x, y0: at.y, x1: at.x + Math.cos(a) * long, y1: at.y + Math.sin(a) * long });
        // Square roots keep one huge child from squeezing the rest into a line.
        const share = T.kids[i].map((k) => Math.sqrt(T.leaves[k])), sum = share.reduce((s, x) => s + x, 0), wide = T.kids[i].length > 1 ? Math.max(Math.min(w, 2.6), Math.min(1.5, 0.35 * T.kids[i].length)) : 0;
        let from = a - wide / 2;
        T.kids[i].forEach((k, j) => { const part = (wide * share[j]) / sum; fan[k] = { a: from + part / 2 + (wide ? 0 : 0.18 * (T.depth[i] % 2 ? 1 : -1)), w: Math.max(0.5, part * 1.6) }; from += part; });
      });
    },
    draw(g, w, h) {
      shown = [];
      if (!p.length) return;
      const xs = p.flatMap((b) => [b.x0, b.x1]), ys = p.flatMap((b) => [b.y0, b.y1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const k = Math.min((w - 60) / Math.max(0.1, x1 - x0), (h - 40) / Math.max(0.1, y1 - y0)), X = (x: number) => w / 2 + (x - (x0 + x1) / 2) * k, Y = (y: number) => h - 20 - (y1 - y) * k;
      shown = p.map((b) => ({ x0: X(b.x0), y0: Y(b.y0), x1: X(b.x1), y1: Y(b.y1) }));
      g.lineCap = "round";
      const lit = d.nodes.map((n) => env.lit(n.id ?? "", n.label)), trunk = Math.min(16, w / 30);
      // Thin ones first, so the trunk lies on top.
      for (let i = shown.length - 1; i >= 0; i--) {
        const b = shown[i];
        g.globalAlpha = lit[i] ? 1 : 0.15; g.strokeStyle = T.color[i]; g.lineWidth = Math.max(1, trunk * T.thick[i]);
        g.beginPath(); g.moveTo(b.x0, b.y0); g.lineTo(b.x1, b.y1); g.stroke();
        if (!T.kids[i].length) { g.fillStyle = T.color[i]; g.beginPath(); g.arc(b.x1, b.y1, Math.max(1.5, trunk * T.thick[i] * 0.7), 0, 7); g.fill(); }
      }
      g.globalAlpha = 1; g.font = "11px system-ui"; g.textAlign = "center"; g.textBaseline = "middle"; g.lineWidth = 3; g.strokeStyle = css("surface"); g.fillStyle = css("text");
      const taken: number[][] = [];
      for (const i of d.nodes.map((_, i) => i).sort((a, b) => T.depth[a] - T.depth[b] || d.nodes[b].size - d.nodes[a].size).slice(0, 400)) {
        if (!lit[i]) continue;
        const t = fit(g, d.nodes[i].name, 130), tw = g.measureText(t).width / 2, x = Math.max(tw + 2, Math.min(w - tw - 2, shown[i].x1)), y = Math.max(8, Math.min(h - 8, shown[i].y1 - (T.kids[i].length ? 0 : 10)));
        if (taken.some(([a, b, c]) => Math.abs(c - y) < 14 && x - tw < b + 4 && x + tw > a - 4)) continue;
        taken.push([x - tw, x + tw, y]);
        g.strokeText(t, x, y); g.fillText(t, x, y);
      }
    },
    spots: () => shown.map((b, i) => ({ id: d.nodes[i].id ?? "", x: b.x1, y: b.y1 })),
    hit(x, y) {
      let best = 7, at = -1;
      shown.forEach((b, i) => {
        const dx = b.x1 - b.x0, dy = b.y1 - b.y0, t = Math.max(0, Math.min(1, ((x - b.x0) * dx + (y - b.y0) * dy) / (dx * dx + dy * dy || 1))), far = Math.hypot(b.x0 + t * dx - x, b.y0 + t * dy - y);
        if (far < best) { best = far; at = i; }
      });
      return at < 0 ? null : T.info(at);
    },
  });
}
