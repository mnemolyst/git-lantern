import { css } from "./color.ts";
import { h, hideTip, showTip } from "./dom.ts";
import { ago, date, num } from "./format.ts";
import { on, post, set, state, store } from "./state.ts";

type Edit = [time: number, added: number, deleted: number, commit: number];
const AXIS = 18; // px kept for dates under the bars

/** The master timeline: every commit, with a window you can drag and resize. */
export async function timeline(root: HTMLElement) {
  const times = state.repo.commits.map((c) => c.time).sort((a, b) => a - b);
  const first = times[0], last = times[times.length - 1], span = Math.max(1, last - first);
  let even = false; // space by commit rather than by time
  let all: Edit[] = [], focus: Edit[] = [];
  let timer = 0;
  /** A metric drawn over all of history, in place of the bars. */
  let over: { x: number[]; values: number[]; unit: string } | null = null, turn = 0;

  const label = h("output");
  const canvas = h("canvas");
  const win = h("div", { class: "win", title: "Drag to move the window" });
  const grip = (which: "from" | "to", name: string) => h("div", { class: "grip", role: "slider", tabindex: 0, "aria-label": name, "data-which": which });
  const a = grip("from", "Window start"), b = grip("to", "Window end");
  const track = h("div", { class: "track" }, canvas, win, a, b);
  const play = h("button", { onclick: () => (timer ? stop() : start()) }, "Play");
  const spacing = h("button", { onclick: () => { even = !even; spacing.textContent = even ? "Space by time" : "Space by commit"; draw(); } }, "Space by commit");
  const show = h("select", { "aria-label": "What the timeline shows", title: "What the timeline shows", onchange: () => { store.put("timeline", show.value); measure(); } });
  const choices = () => {
    show.replaceChildren(h("option", { value: "" }, "Lines changed"), ...state.repo.metrics.filter((m) => m.type === "number" && m.id !== "equal").map((m) => h("option", { value: m.id }, m.name)));
    show.value = store.get<string>("timeline") ?? "";
    if (!show.value) show.value = "";
  };
  choices();
  root.append(h("div", { class: "row" }, label, show, play, spacing, h("button", { onclick: () => move(first, last) }, "All history")), track);

  // Position (0..1) <-> time, under either spacing.
  const rank = (t: number) => { let lo = 0, hi = times.length; while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < t) lo = m + 1; else hi = m; } return lo; };
  const toX = (t: number) => {
    if (!even || times.length < 2) return (t - first) / span;
    const i = rank(t);
    if (i <= 0) return 0;
    if (i >= times.length) return 1;
    return (i - 1 + (t - times[i - 1]) / Math.max(1, times[i] - times[i - 1])) / (times.length - 1);
  };
  const toT = (x: number) => {
    x = Math.max(0, Math.min(1, x));
    if (!even || times.length < 2) return Math.round(first + x * span);
    const at = x * (times.length - 1), i = Math.min(times.length - 2, Math.floor(at));
    return Math.round(times[i] + (at - i) * (times[i + 1] - times[i]));
  };
  const move = (from: number, to: number) => {
    from = Math.max(first, Math.min(last, from)); to = Math.max(first, Math.min(last, to));
    set({ window: { from: Math.min(from, to), to: Math.max(from, to) } });
  };

  function place() {
    const { from, to } = state.window, x0 = toX(from) * 100, x1 = toX(to) * 100;
    win.style.left = a.style.left = `${x0}%`;
    win.style.width = `${x1 - x0}%`;
    b.style.left = `${x1}%`;
    a.setAttribute("aria-valuetext", date(from)); b.setAttribute("aria-valuetext", date(to));
    a.setAttribute("aria-valuenow", String(Math.round(x0))); b.setAttribute("aria-valuenow", String(Math.round(x1)));
    const n = rank(to + 1) - rank(from);
    label.replaceChildren(`${date(from)} to ${date(to)} `, h("span", {}, `${ago(from, to)}, ${n} commit${n === 1 ? "" : "s"}`));
  }

  function draw() {
    const w = track.clientWidth, H = track.clientHeight, dpr = devicePixelRatio, base = H - AXIS;
    if (!w) return;
    canvas.width = w * dpr; canvas.height = H * dpr;
    canvas.style.width = `${w}px`; canvas.style.height = `${H}px`;
    const g = canvas.getContext("2d")!;
    g.scale(dpr, dpr);
    const BIN = 4, bins = Math.ceil(w / BIN) + 1;
    const sum = (edits: Edit[]) => { const s = new Float64Array(bins); for (const [t, x, y] of edits) s[Math.floor((toX(t) * (w - 1)) / BIN)] += x + y; return s; };
    const A = sum(all), F = sum(focus), max = Math.max(1, ...A);
    // Square root: one giant import shouldn't flatten everything else.
    const bar = (v: number) => (v ? Math.max(2, Math.sqrt(v / max) * (base - 4)) : 0);
    const narrowed = state.scope.id !== "repo" || !!state.filter || !!state.only;
    if (over) {
      const top = over.values.reduce((a, b) => Math.max(a, b), 0) || 1, X = (i: number) => toX(over!.x[i]) * w, Y = (v: number) => base - (v / top) * (base - 14);
      g.beginPath(); g.moveTo(X(0), base);
      over.values.forEach((v, i) => g.lineTo(X(i), Y(v)));
      g.lineTo(X(over.x.length - 1), base); g.closePath();
      g.globalAlpha = 0.25; g.fillStyle = css("accent"); g.fill(); g.globalAlpha = 1;
      g.beginPath(); over.values.forEach((v, i) => g.lineTo(X(i), Y(v)));
      g.strokeStyle = css("accent"); g.lineWidth = 2; g.lineJoin = "round"; g.stroke();
      g.fillStyle = css("muted"); g.font = "11px system-ui"; g.textBaseline = "top"; g.textAlign = "left"; g.fillText(`${num(top)} ${over.unit}`, 14, 1);
    } else for (let i = 0; i < bins; i++) {
      g.fillStyle = narrowed ? css("line") : css("accent");
      g.fillRect(i * BIN, base - bar(A[i]), BIN - 1, bar(A[i]));
      if (narrowed) { g.fillStyle = css("accent"); g.fillRect(i * BIN, base - bar(F[i]), BIN - 1, bar(F[i])); }
    }
    g.fillStyle = css("line"); g.fillRect(0, base, w, 1);
    g.fillStyle = css("muted"); g.font = "11px system-ui"; g.textBaseline = "bottom";
    const ticks = Math.max(1, Math.min(10, Math.floor(w / 130)));
    for (let i = 0; i <= ticks; i++) {
      g.textAlign = i === 0 ? "left" : i === ticks ? "right" : "center";
      g.fillText(date(toT(i / ticks)), (i / ticks) * w, H);
    }
    place();
  }

  function drag(el: HTMLElement, act: (dx: number, start: { from: number; to: number }) => void) {
    el.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault(); e.stopPropagation(); stop(); el.focus();
      el.setPointerCapture(e.pointerId);
      const x0 = e.clientX, start = { from: toX(state.window.from), to: toX(state.window.to) };
      const mv = (m: PointerEvent) => act((m.clientX - x0) / track.clientWidth, start);
      const up = () => { el.removeEventListener("pointermove", mv); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); };
      el.addEventListener("pointermove", mv); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    });
  }
  drag(a, (dx, s) => move(toT(Math.min(s.from + dx, s.to)), state.window.to));
  drag(b, (dx, s) => move(state.window.from, toT(Math.max(s.to + dx, s.from))));
  drag(win, (dx, s) => { const d = Math.max(-s.from, Math.min(1 - s.to, dx)); move(toT(s.from + d), toT(s.to + d)); });
  // Drag on bare track to draw a new window.
  track.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    stop();
    const r = track.getBoundingClientRect(), at = (m: PointerEvent) => toT((m.clientX - r.left) / r.width), t0 = at(e);
    track.setPointerCapture(e.pointerId);
    const mv = (m: PointerEvent) => { if (Math.abs(m.clientX - e.clientX) > 3) move(t0, at(m)); };
    const up = () => { track.removeEventListener("pointermove", mv); track.removeEventListener("pointerup", up); track.removeEventListener("pointercancel", up); };
    track.addEventListener("pointermove", mv); track.addEventListener("pointerup", up); track.addEventListener("pointercancel", up);
  });
  for (const el of [a, b]) el.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, PageDown: -10, PageUp: 10 }[e.key];
    if (!step) return;
    e.preventDefault();
    const which = el.dataset.which as "from" | "to", t = state.window[which];
    const i = step > 0 ? rank(t + 1) + step - 1 : rank(t) + step;
    const next = times[Math.max(0, Math.min(times.length - 1, i))];
    which === "from" ? move(Math.min(next, state.window.to), state.window.to) : move(state.window.from, Math.max(next, state.window.from));
  });
  track.addEventListener("pointermove", (e) => {
    if (e.buttons) return hideTip();
    const r = track.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
    if (over) {
      const t = toT(x), i = over.x.reduce((best, v, i) => (Math.abs(v - t) < Math.abs(over!.x[best] - t) ? i : best), 0);
      return showTip(e.clientX, r.top - 70, date(over.x[i]), [`${show.selectedOptions[0]?.textContent}: ${num(over.values[i])} ${over.unit}`]);
    }
    const near = all.filter(([t]) => Math.abs(toX(t) - x) * r.width < 4);
    if (!near.length) return hideTip();
    const lines = near.slice(-4).reverse().map(([, , , c]) => state.repo.commits[c].subject);
    if (near.length > 4) lines.push(`and ${near.length - 4} more`);
    showTip(e.clientX, r.top - 110, `${date(near[near.length - 1][0])}: ${num(near.reduce((s, n) => s + n[1] + n[2], 0))} lines changed`, lines);
  });
  track.addEventListener("pointerleave", hideTip);

  // Play: the window keeps its width and slides, or its end sweeps if it covers everything.
  function start() {
    let { from, to } = { from: toX(state.window.from), to: toX(state.window.to) };
    const full = to - from > 0.95, width = to - from;
    if (full) to = 0.02; else if (to > 0.995) { from = 0; to = width; }
    play.textContent = "Pause";
    timer = window.setInterval(() => {
      to = Math.min(1, to + 0.008);
      move(toT(full ? 0 : to - width), toT(to));
      if (to >= 1) stop();
    }, 180);
  }
  function stop() { clearInterval(timer); timer = 0; play.textContent = "Play"; }

  async function measure() {
    const mine = ++turn, metric = show.value;
    if (!metric) { over = null; draw(); return; }
    const got = await post<{ x: number[]; values: number[]; unit: string }>("/api/over", { metric, window: { from: first, to: last }, scope: state.scope.id, filter: state.filter, only: state.only ?? undefined }).catch(() => null);
    if (mine === turn) { over = got; draw(); }
  }

  async function load() {
    if (show.value) measure();
    const q = { window: state.window, scope: state.scope.id, filter: state.filter, only: state.only ?? undefined };
    if (!all.length) all = (await post<{ edits: Edit[] }>("/api/activity", { ...q, scope: "repo", filter: "", only: undefined })).edits;
    focus = q.scope === "repo" && !q.filter && !q.only ? all : (await post<{ edits: Edit[] }>("/api/activity", q)).edits;
    draw();
  }
  on((c) => { if (c.has("repo")) choices(); if (c.has("scope") || c.has("filter") || c.has("only")) load(); else if (c.has("theme")) draw(); else if (c.has("window")) place(); });
  new ResizeObserver(draw).observe(track);
  await load();
}
