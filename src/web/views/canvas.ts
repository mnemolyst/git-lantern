import { h } from "../dom.ts";
import type { Env, Target, View } from "./view.ts";

/** A 2D canvas with hover, click, double-click and right-click wired up. */
export function canvasView<D>(stage: HTMLElement, env: Env, impl: {
  update(data: D): void;
  draw(g: CanvasRenderingContext2D, w: number, h: number): void;
  hit?(x: number, y: number): Target | null;
  move?(x: number, y: number, e: MouseEvent): void;
  leave?(): void;
}): View & { redraw(): void } {
  const canvas = h("canvas");
  stage.append(canvas);
  let w = 0, H = 0, over: string | null = null;
  const redraw = () => {
    if (!w) return;
    const g = canvas.getContext("2d")!, dpr = devicePixelRatio;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, H);
    impl.draw(g, w, H);
  };
  const at = (e: MouseEvent) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
  const hit = (e: MouseEvent) => impl.hit?.(...at(e)) ?? null;
  canvas.addEventListener("pointermove", (e) => {
    const t = hit(e);
    canvas.style.cursor = t?.id ? "pointer" : "";
    if (t) env.tip(e, t.title, t.lines); else if (over !== null) env.untip();
    over = t ? t.title : null;
    impl.move?.(...at(e), e);
  });
  canvas.addEventListener("pointerleave", () => { env.untip(); impl.leave?.(); });
  canvas.addEventListener("click", (e) => { const t = hit(e); if (impl.hit) env.select(t?.id ? t : null); });
  canvas.addEventListener("dblclick", (e) => { const t = hit(e); if (t?.id) env.focus(t.id); });
  canvas.addEventListener("contextmenu", (e) => { const t = hit(e); if (t?.id) env.menu(e, t); });
  return {
    redraw,
    update: (d) => impl.update(d as D),
    resize(nw, nh) {
      w = nw; H = nh;
      canvas.width = w * devicePixelRatio; canvas.height = H * devicePixelRatio;
      canvas.style.width = `${w}px`; canvas.style.height = `${H}px`;
      redraw();
    },
    select: redraw,
    destroy() { canvas.remove(); },
  };
}

/** Shorten text to fit, or return "" if hardly any would. */
export function fit(g: CanvasRenderingContext2D, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  let n = Math.floor((text.length * max) / g.measureText(text).width);
  while (n > 2 && g.measureText(text.slice(0, n) + "…").width > max) n--;
  return n > 2 ? text.slice(0, n) + "…" : "";
}
