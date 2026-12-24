import type { DockviewPanelApi, IContentRenderer } from "dockview-core";
import type { Setting, Shape } from "../core/api.ts";
import type { Granularity } from "../core/repo.ts";
import { h, hideTip, menu, popover, showTip } from "./dom.ts";
import { gallery, type Choice } from "./palette.ts";
import { focusOn, on, post, set, state } from "./state.ts";
import type { Env, View } from "./views/view.ts";
import { hasView, makeView } from "./views/index.ts";

export interface PanelParams {
  lens?: string;
  question?: string;
  settings?: Record<string, any>;
  view?: "2d" | "3d";
  /** Where to look: follow the shared focus, the whole repo, or one pinned thing. */
  pin?: "repo" | { id: string; label: string };
  granularity?: Granularity;
}
export const paramsOf = (c: Choice): PanelParams => ({ lens: c.lens, question: c.question, settings: c.settings });
type Split = (from: string, direction: "right" | "below") => void;

/** One tile. Empty, it offers the gallery; otherwise it shows a lens. */
export class LensPanel implements IContentRenderer {
  readonly element = h("div", { class: "panel" });
  private params: PanelParams = {};
  private api!: DockviewPanelApi;
  private view: View | null = null;
  private viewKey = "";
  private data: Shape | null = null;
  private ask: AbortController | null = null;
  private waiting = 0;
  private stale = false;
  private cleanup: (() => void)[] = [];
  private what = h("span", { class: "what" });
  private note = h("div", { class: "note", hidden: true });
  private job = h("div", { class: "job", hidden: true });
  private legend = h("div", { class: "legend" });
  private stage = h("div", { class: "stage" });
  private toggle = { "2d": h("button", { onclick: () => this.change({ view: "2d" }) }, "2D"), "3d": h("button", { onclick: () => this.change({ view: "3d" }) }, "3D") };

  constructor(private split: Split) {}

  init({ api, params }: { api: any; params: PanelParams }) {
    this.api = api;
    this.params = { ...params };
    this.element.addEventListener("contextmenu", (e) => {
      if (!this.params.lens) return;
      e.preventDefault();
      this.openSettings(e.clientX, e.clientY);
    });
    this.cleanup.push(on((c) => {
      if (c.has("theme")) { this.dropView(); this.draw(); }
      if (c.has("selected")) this.view?.select();
      if (c.has("window") || c.has("filter") || (c.has("scope") && !this.params.pin)) this.refresh();
    }));
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(this.stage);
    this.cleanup.push(() => ro.disconnect());
    const vis = api.onDidVisibilityChange((e: { isVisible: boolean }) => { if (e.isVisible && this.stale) this.refresh(); });
    this.cleanup.push(() => vis.dispose());
    this.build();
  }

  private get lens() { return state.repo.lenses.find((l) => l.id === this.params.lens); }

  private build() {
    if (!this.lens) {
      this.element.replaceChildren(gallery((c) => this.become(c)));
      return;
    }
    const button = (text: string, label: string, act: (e: MouseEvent) => void) => h("button", { title: label, "aria-label": label, onclick: act }, text);
    this.element.replaceChildren(
      h("div", { class: "bar" }, this.what, this.toggle["2d"], this.toggle["3d"],
        button("⚙", "Panel settings (or right-click the panel)", (e) => this.openSettings(e.clientX, e.clientY)),
        button("◫", "Split to the right", () => this.split(this.api.id, "right")), button("⊟", "Split below", () => this.split(this.api.id, "below"))),
      this.job, this.note, this.stage, this.legend);
    this.refresh(0);
  }

  become(c: Choice) {
    this.params = paramsOf(c);
    this.api.setTitle(c.title);
    this.save(); this.dropView(); this.build();
  }

  private save() {
    // Clear keys that were removed: dockview merges parameters.
    this.api.updateParameters({ pin: undefined, view: undefined, granularity: undefined, ...this.params });
  }
  change(p: Partial<PanelParams>) {
    this.params = { ...this.params, ...p };
    this.save();
    if (Object.keys(p).join() === "view") this.draw(); else this.refresh(0);
  }

  /** Ask the server again, soon. Calls while dragging the timeline collapse into one. */
  refresh(delay = 90) {
    if (!this.lens) return;
    if (!this.api.isVisible) { this.stale = true; return; }
    this.stale = false;
    clearTimeout(this.waiting);
    this.waiting = window.setTimeout(() => this.load(), delay);
  }

  private request() {
    const { pin, granularity, settings } = this.params;
    return { window: state.window, scope: pin === "repo" ? "repo" : pin?.id ?? state.scope.id, granularity, settings, filter: state.filter };
  }

  /** The line that says what slow work is left, with its Run or Stop button. */
  private showJob() {
    const job = this.data?.job;
    this.job.hidden = !job?.label;
    if (!job) return;
    const send = async (path: string, body: object) => {
      try { await post(path, body); } catch (e) { this.job.textContent = (e as Error).message; return; }
      this.refresh(150);
    };
    const act = (on: boolean) => send(`/api/run/${this.params.lens}`, { ...this.request(), on });
    this.job.replaceChildren(h("span", {}, job.label), job.allow ? h("button", { onclick: () => send("/api/allow", { provider: job.allow, allow: true }) }, "Allow for this repository") : job.running ? h("button", { onclick: () => act(false) }, "Stop") : job.canRun ? h("button", { onclick: () => act(true) }, job.action ?? "Run") : "");
  }

  /** `quiet` is for checking on work in progress: nothing the user did, so nothing should flicker. */
  private async load(quiet = false) {
    this.ask?.abort();
    const ask = (this.ask = new AbortController());
    if (!quiet) this.stage.classList.add("busy");
    const began = performance.now();
    const { pin } = this.params;
    try {
      const data = await post<Shape & { partial?: boolean; progress?: number }>(`/api/lens/${this.params.lens}`, this.request(), ask.signal);
      this.data = data;
      this.what.textContent = pin === "repo" ? "Whole repository" : pin ? `Pinned: ${pin.label}` : this.params.question ?? this.lens!.question;
      this.note.textContent = [data.partial ? `Still reading functions and classes (${Math.floor((data.progress ?? 0) * 100)}%), so this is incomplete.` : "", data.note ?? ""].filter(Boolean).join(" ");
      this.note.hidden = !this.note.textContent;
      this.showJob();
      // Slow answers are asked for less often, so checking doesn't hold up the work itself.
      if (data.partial || data.job?.running) this.waiting = window.setTimeout(() => this.load(true), Math.max(1500, 5 * (performance.now() - began)));
      this.draw();
    } catch (e) {
      if (ask.signal.aborted) return;
      this.dropView();
      this.data = null;
      this.legend.replaceChildren();
      this.stage.replaceChildren(h("div", { class: "message" }, `This lens couldn't run: ${(e as Error).message}`));
    }
    if (this.ask === ask) this.stage.classList.remove("busy");
  }

  private draw() {
    if (!this.data || !this.lens) return;
    const mode = this.params.view === "3d" && hasView(this.data.shape, "3d") ? "3d" : "2d";
    for (const m of ["2d", "3d"] as const) {
      this.toggle[m].hidden = !hasView(this.data.shape, "3d");
      this.toggle[m].setAttribute("aria-pressed", String(m === mode));
    }
    const key = `${this.data.shape}:${mode}`;
    if (key !== this.viewKey) {
      this.dropView();
      this.stage.replaceChildren();
      try { this.view = makeView(this.data.shape, mode, this.stage, this.env); this.viewKey = key; }
      catch (e) { this.stage.replaceChildren(h("div", { class: "message" }, `Couldn't start the ${mode.toUpperCase()} view: ${(e as Error).message}`)); return; }
    }
    this.view!.update(this.data);
    this.resize();
  }
  private resize() { const { clientWidth: w, clientHeight: H } = this.stage; if (w && H) this.view?.resize(w, H); }
  private dropView() { this.view?.destroy(); this.view = null; this.viewKey = ""; hideTip(); }

  private env: Env = {
    legend: (els) => this.legend.replaceChildren(...els),
    tip: (e, title, lines) => showTip(e.clientX, e.clientY, title, lines),
    untip: hideTip,
    select: (item) => set({ selected: item && state.selected?.id !== item.id ? { id: item.id, label: item.label } : null }),
    focus: (id) => { focusOn(id); },
    menu: (e, item) => {
      e.preventDefault(); e.stopPropagation();
      const path = item.label.split(" › ")[0];
      // The filter splits on spaces and reads globs, so "?" stands in for awkward characters.
      const without = (p: string) => set({ filter: `${state.filter} !${p.replace(/[\s[\]{}!]/g, "?")}`.trim() });
      menu({ x: e.clientX, y: e.clientY }, item.label, [
        ["Focus on this", () => focusOn(item.id)],
        ["Pin this panel to it", () => this.change({ pin: { id: item.id, label: item.label } })],
        [item.id.startsWith("d:") ? "Hide this folder everywhere" : "Hide this file everywhere", () => without(item.id.startsWith("d:") ? `${path}/**` : path)],
        ["Copy path", () => { navigator.clipboard.writeText(path); }],
        ["Panel settings", () => this.openSettings(e.clientX, e.clientY)],
      ]);
    },
  };

  private openSettings(x: number, y: number) {
    const lens = this.lens!;
    const metrics = state.repo.metrics;
    const row = (label: string, el: HTMLElement) => h("label", {}, label, el);
    const select = (value: string, options: Record<string, string>, change: (v: string) => void) => {
      const s = h("select", { onchange: () => change(s.value) }, ...Object.entries(options).map(([v, t]) => h("option", { value: v }, t)));
      s.value = value;
      return s;
    };
    const put = (k: string, v: any) => this.change({ settings: { ...this.params.settings, [k]: v } });
    const field = ([k, f]: [string, Setting]) => {
      const v = this.params.settings?.[k] ?? f.default;
      if (f.type === "bool") { const c = h("input", { type: "checkbox", checked: v, onchange: () => put(k, c.checked) }); return row(f.label, c); }
      if (f.type === "number") {
        const i = h("input", { type: "number", value: v, min: f.min, max: f.max, step: f.step, onchange: () => { if (i.value !== "" && i.checkValidity()) put(k, Number(i.value)); else i.reportValidity(); } });
        return row(f.label, i);
      }
      if (f.type === "text") {
        const t = h("textarea", { rows: f.default.length > 40 ? 3 : 1, onchange: () => put(k, t.value) });
        t.value = v;
        return h("label", { class: "wide" }, f.label, t);
      }
      if (f.type === "model") {
        const s = select(v, { "": "First available", ...(v ? { [v]: v } : {}) }, (x) => put(k, x));
        fetch("/api/models").then((r) => r.json()).then((names: any) => { if (Array.isArray(names)) s.append(...names.filter((n) => n.id !== v).map((n) => h("option", { value: n.id }, n.label)));
          const mine = Array.isArray(names) && names.find((n) => n.id === v);
          if (mine) s.selectedOptions[0].textContent = mine.label; });
        return row(f.label, s);
      }
      const options = f.type === "tool" ? { "": "First available", ...Object.fromEntries(state.repo.tools.filter((t) => t.findings).map((t) => [t.id, t.name])) } : f.type === "select" ? f.options : Object.fromEntries(metrics.filter((m) => !f.numeric || m.type !== "category").map((m) => [m.id, m.name]));
      return row(f.label, select(v, options, (x) => put(k, x)));
    };
    const { pin } = this.params;
    const common = [
      row("Look at", select(pin === "repo" ? "repo" : pin ? "pin" : "follow", { follow: "The shared focus", repo: "The whole repository", pin: pin && pin !== "repo" ? pin.label : `Pin: ${state.scope.label}` }, (v) =>
        this.change({ pin: v === "follow" ? undefined : v === "repo" ? "repo" : { id: state.scope.id, label: state.scope.label } }))),
      row("Level of detail", select(this.params.granularity ?? "auto", { auto: "Automatic", file: "Files", class: "Classes", function: "Functions" }, (v) => this.change({ granularity: v as Granularity }))),
    ];
    const close = popover(h("div", { class: "pop form", role: "dialog", "aria-label": "Panel settings" },
      h("h2", {}, this.api.title ?? lens.name), ...Object.entries(lens.settings ?? {}).map(field), h("hr"), ...common, h("hr"),
      h("button", { onclick: () => { close(); this.params = {}; this.api.updateParameters({ lens: undefined, question: undefined, settings: undefined, pin: undefined, view: undefined, granularity: undefined }); this.api.setTitle("New panel"); this.dropView(); this.data = null; this.build(); } }, "Change to another lens")), { x, y });
  }

  dispose() { this.ask?.abort(); clearTimeout(this.waiting); this.dropView(); for (const f of this.cleanup) f(); }
}
