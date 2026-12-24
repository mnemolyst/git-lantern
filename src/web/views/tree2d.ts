import type { HierarchyCircularNode, HierarchyRectangularNode } from "d3-hierarchy";
import { type Scale, css, inkOn, scaleFor } from "../color.ts";
import { show } from "../format.ts";
import { state } from "../state.ts";
import { canvasView, fit } from "./canvas.ts";
import { type TreeNode, circles, nest, rects } from "./layout.ts";
import type { Env, Of, Target } from "./view.ts";

export function describe(d: Of<"tree">, n: TreeNode, size: number): Target {
  const lines = [`${d.size.label}: ${n.item || d.size.type === "number" ? show(size, d.size.type === "time" ? { ...d.size, type: "number" } : d.size) : ""}`];
  if (d.size.type === "time") lines.length = 0;
  if (n.item) {
    if (d.color.label !== d.size.label || d.color.change) lines.push(`${d.color.label}${d.color.change ? ", change" : ""}: ${show(n.item.color, d.color)}`);
    if (d.height.type === "number" && ![d.size.label, d.color.label].includes(d.height.label)) lines.push(`${d.height.label}: ${show(n.item.height, d.height)}`);
  }
  return { id: n.id, label: n.label, title: n.label || "Everything", lines };
}

export function tree2d(stage: HTMLElement, env: Env) {
  let data: Of<"tree">, root: TreeNode, scale: Scale;
  let boxes: HierarchyRectangularNode<TreeNode>[] = [], discs: HierarchyCircularNode<TreeNode>[] = [];
  return canvasView<Of<"tree">>(stage, env, {
    update(d) { data = d; root = nest(d.items); scale = scaleFor(d.color, d.items.map((i) => i.color)); env.legend(scale.legend); },
    draw(g, w, h) {
      boxes = []; discs = [];
      if (!root.children?.length && !root.item) {
        g.fillStyle = css("muted"); g.font = "13px system-ui"; g.textAlign = "center";
        g.fillText("Nothing to show here in this window", w / 2, h / 2); g.textAlign = "left";
        return;
      }
      const alpha = (n: TreeNode) => (env.lit(n.id, n.label) ? 1 : 0.25);
      if (data.layout === "bubble") {
        discs = circles(root, w, h).descendants();
        for (const n of discs) {
          const { item } = n.data;
          g.beginPath(); g.arc(n.x, n.y, n.r, 0, 7);
          g.globalAlpha = item ? alpha(n.data) : 1;
          if (item) { g.fillStyle = scale.of(item.color); g.fill(); }
          else { g.strokeStyle = css("line"); g.stroke(); }
          if (state.selected?.id === n.data.id) { g.lineWidth = 2; g.strokeStyle = css("text"); g.stroke(); g.lineWidth = 1; }
          if (item && n.r > 18) {
            g.fillStyle = inkOn(scale.of(item.color)); g.font = "11px system-ui"; g.textAlign = "center"; g.textBaseline = "middle";
            g.fillText(fit(g, n.data.name, n.r * 1.8), n.x, n.y);
          }
        }
        // Folder names last, so they sit on top of what they contain.
        g.globalAlpha = 1; g.font = "600 11px system-ui"; g.textAlign = "center"; g.textBaseline = "middle"; g.lineWidth = 3; g.strokeStyle = css("surface"); g.fillStyle = css("text");
        for (const n of discs) if (n.data.children && n.depth === 1 && n.r > 40) { const t = fit(g, n.data.name, n.r * 1.6); g.strokeText(t, n.x, n.y - n.r + 9); g.fillText(t, n.x, n.y - n.r + 9); }
        g.textAlign = "left"; g.lineWidth = 1;
        return;
      }
      boxes = rects(root, w, h, 17).descendants();
      g.textBaseline = "middle"; g.textAlign = "left";
      for (const n of boxes) {
        const bw = n.x1 - n.x0, bh = n.y1 - n.y0, { item } = n.data;
        if (bw < 0.5 || bh < 0.5) continue;
        if (item) {
          const fill = scale.of(item.color);
          g.globalAlpha = alpha(n.data);
          g.fillStyle = fill; g.beginPath(); g.roundRect(n.x0, n.y0, bw, bh, Math.min(3, bw / 4, bh / 4)); g.fill();
          if (bw > 34 && bh > 14) { g.fillStyle = inkOn(fill); g.font = "11px system-ui"; g.fillText(fit(g, n.data.name, bw - 8), n.x0 + 4, n.y0 + Math.min(10, bh / 2)); }
        } else if (n.depth) {
          g.globalAlpha = 1;
          g.fillStyle = css(n.depth % 2 ? "bg" : "surface"); g.beginPath(); g.roundRect(n.x0, n.y0, bw, bh, 3); g.fill();
          g.strokeStyle = css("line"); g.stroke();
          if (bw > 40 && bh > 34) { g.fillStyle = css("text"); g.font = "600 11px system-ui"; g.fillText(fit(g, n.data.name, bw - 8), n.x0 + 5, n.y0 + 9); }
        }
        if (state.selected?.id === n.data.id) { g.globalAlpha = 1; g.strokeStyle = css("text"); g.lineWidth = 2; g.strokeRect(n.x0 + 1, n.y0 + 1, bw - 2, bh - 2); g.lineWidth = 1; }
      }
      g.globalAlpha = 1;
    },
    spots: () => [...boxes.filter((b) => b.data.item).map((b) => ({ id: b.data.id, x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 })), ...discs.filter((c) => c.data.item).map((c) => ({ id: c.data.id, x: c.x, y: c.y }))],
    hit(x, y) {
      // Later entries are deeper, so search from the end.
      const n = boxes.findLast((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) ?? discs.findLast((c) => (x - c.x) ** 2 + (y - c.y) ** 2 <= c.r ** 2);
      return n && (n.depth || n.data.item) ? describe(data, n.data, n.value!) : null;
    },
  });
}
