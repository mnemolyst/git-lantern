import { h } from "../dom.ts";
import type { Env, Target, View } from "./view.ts";

/** A 2D canvas with hover, click, double-click and right-click wired up. */
export function canvasView<D>(stage: HTMLElement, env: Env, impl: {
  update(data: D): void;
  draw(g: CanvasRenderingContext2D, w: number, h: number): void;
  hit?(x: number, y: number): Target | null;
  move?(x: number, y: number, e: MouseEvent): void;
  leave?(): void;
  /** Where the items are, so Shift+drag can pick the ones in a box. */
  spots?(): { id: string; x: number; y: number }[];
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
  let boxed = false;
  if (impl.spots) canvas.addEventListener("pointerdown", (e) => {
    if (!e.shiftKey || e.button) return;
    e.preventDefault(); canvas.setPointerCapture(e.pointerId); env.untip();
    const [x0, y0] = at(e), frame = h("div", { class: "box" });
    let end = [x0, y0];
    stage.append(frame);
    const mv = (m: PointerEvent) => { const [x, y] = (end = [...at(m)]); Object.assign(frame.style, { left: `${Math.min(x, x0)}px`, top: `${Math.min(y, y0)}px`, width: `${Math.abs(x - x0)}px`, height: `${Math.abs(y - y0)}px` }); };
    const up = () => {
      canvas.removeEventListener("pointermove", mv); canvas.removeEventListener("pointerup", up); canvas.removeEventListener("pointercancel", up);
      frame.remove();
      const [x, y] = end;
      if (Math.hypot(x - x0, y - y0) < 5) return;
      boxed = true;
      const inside = impl.spots!().filter((s) => s.id && s.x >= Math.min(x, x0) && s.x <= Math.max(x, x0) && s.y >= Math.min(y, y0) && s.y <= Math.max(y, y0));
      env.pick([...new Set(inside.map((s) => s.id))]);
    };
    canvas.addEventListener("pointermove", mv); canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  });
  canvas.addEventListener("click", (e) => { if (boxed) { boxed = false; return; } const t = hit(e); if (t?.id && (e.ctrlKey || e.metaKey)) env.pick([t.id], true); else if (impl.hit) env.select(t?.id ? t : null); });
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
