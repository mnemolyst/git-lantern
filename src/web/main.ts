import type { DockviewApi } from "dockview-core";
import { createDockview, themeDark, themeLight } from "dockview-core/dist/dockview-core.js";
import { h, menu, popover } from "./dom.ts";
import { type Choice, choices, gallery, palette } from "./palette.ts";
import { LensPanel, type PanelParams, paramsOf } from "./panel.ts";
import { type RepoInfo, commitAnswers, focusOn, on, post, reloadMetrics, set, state, store } from "./state.ts";
import { timeline } from "./timeline.ts";

const $ = (id: string) => document.getElementById(id)!;

async function ready() {
  const box = $("loading");
  const bar = h("progress", { max: 1 }), text = h("div");
  box.append(text, bar);
  while (true) {
    const s: any = await (await fetch("/api/status")).json();
    if (s.error) { box.replaceChildren(h("div", {}, `Couldn't read this repository: ${s.error}`)); return false; }
    if (s.ready) break;
    text.textContent = s.phase;
    bar.value = s.done;
    await new Promise((r) => setTimeout(r, 200));
  }
  box.remove();
  return true;
}

let dock: DockviewApi;
let made = 0;
const panelId = () => `p${Date.now().toString(36)}${made++}`;
const themeOf = () => (state.theme === "dark" ? themeDark : themeLight);

function open(title: string, params: PanelParams, position?: any) {
  return dock.addPanel({ id: panelId(), component: "lens", title, params, position });
}
/** Fill the active panel if it's empty; otherwise open a tile beside it. */
function add(c: Choice) {
  const here = dock.activePanel;
  const params = paramsOf(c);
  if (here && !(here.params as PanelParams | undefined)?.lens) { open(c.title, params, { referencePanel: here.id, direction: "within" }); here.api.close(); }
  else open(c.title, params, here && { referencePanel: here.id, direction: "right" });
}
function defaultLayout() {
  dock.clear();
  const all = choices(state.repo), pick = (title: string) => { const c = all.find((x) => x.title === title)!; return [c.title, paramsOf(c)] as const; };
  const map = open(...pick("Codebase map"));
  const hot = open(...pick("Hotspots"), { referencePanel: map.id, direction: "right" });
  open(...pick("Code age strata"), { referencePanel: hot.id, direction: "below" });
  const grow = open(...pick("Functions that only grow"), { referencePanel: map.id, direction: "below" });
  open(...pick("Change coupling"), { referencePanel: grow.id, direction: "within" });
  grow.api.setActive();
  map.api.group.api.setSize({ height: innerHeight * 0.5, width: innerWidth * 0.58 });
}

function crumbs() {
  const { scope } = state;
  const parts: [string, string][] = [["repo", "Whole repository"]];
  const [path, sym] = scope.kind === "repo" ? ["", ""] : scope.label.split(" › ");
  const segs = path && scope.kind !== "pattern" ? path.split("/") : [];
  if (scope.kind === "pattern") parts.push([scope.id, scope.label]);
  segs.forEach((s, i) => parts.push([i === segs.length - 1 && scope.fid !== undefined ? `f${scope.fid}` : `d:${segs.slice(0, i + 1).join("/")}`, s]));
  if (sym) parts.push([scope.id, sym]);
  $("crumbs").replaceChildren(...parts.flatMap(([id, name], i) => [i ? "/" : "", h("button", { title: `Focus on ${name}`, onclick: () => focusOn(id) }, name)]).filter(Boolean));
}

async function main() {
  if (!(await ready())) return;
  const repo: RepoInfo = await (await fetch("/api/repo")).json();
  const times = repo.commits.map((c) => c.time);
  state.repo = repo;
  const from = times.reduce((a, b) => Math.min(a, b)), to = times.reduce((a, b) => Math.max(a, b));
  const saved = store.get<any>("view");
  const theme = saved?.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  set({ window: saved?.window?.from >= from && saved.window.to <= to ? saved.window : { from, to }, scope: { kind: "repo", id: "repo", label: repo.name }, filter: saved?.filter ?? repo.filter, theme });
  document.documentElement.dataset.theme = theme;
  document.title = `${repo.name}: git-lantern`;
  $("repo").textContent = repo.name;
  ($("filter") as HTMLInputElement).value = state.filter;
  crumbs();

  const split = (id: string, direction: "right" | "below", params: PanelParams = {}) => { open("New panel", params, { referencePanel: id, direction }); };
  dock = createDockview($("dock"), { createComponent: () => new LensPanel(split), theme: themeOf() });
  const layout = store.get<any>("layout");
  try { if (layout) dock.fromJSON(layout); } catch { dock.clear(); }
  if (!dock.panels.length) defaultLayout();
  let saving = 0;
  dock.onDidLayoutChange(() => { clearTimeout(saving); saving = window.setTimeout(() => store.put("layout", dock.toJSON()), 300); });

  const only = $("only") as HTMLSelectElement;
  const showOnly = () => {
    const list = commitAnswers();
    only.hidden = !list.length;
    only.replaceChildren(h("option", { value: "" }, "All commits"), ...list.map((q) => { const g = h("optgroup", { label: q.name }); g.append(...q.answers.map(([v, t]) => h("option", { value: JSON.stringify({ question: q.id, answer: v }) }, `Only: ${t}`))); return g; }));
    only.value = state.only ? JSON.stringify(state.only) : "";
    if (state.only && !only.value) { only.value = ""; set({ only: null }); }
  };
  only.onchange = () => set({ only: only.value ? JSON.parse(only.value) : null });
  if (saved?.only) set({ only: saved.only });
  showOnly();
  const forget = () => {
    const seen = new Map(state.repo.metrics.filter((m) => m.question).map((m) => [m.id.replace(/-n$/, ""), m.description]));
    menu({ x: innerWidth / 2 - 150, y: innerHeight / 4 }, "Questions", seen.size ? [...seen].map(([id, name]) => [name, async () => { await post("/api/forget", { question: id }); await reloadMetrics(); }]) : [["No questions have been asked yet", () => {}]]);
  };

  let saveView = 0;
  on((c) => {
    if (c.has("scope")) crumbs();
    if (c.has("repo") || c.has("only")) showOnly();
    if (c.has("filter")) ($("filter") as HTMLInputElement).value = state.filter;
    clearTimeout(saveView);
    saveView = window.setTimeout(() => store.put("view", { window: state.window, filter: state.filter, only: state.only, theme: state.theme }), 300);
  });
  const flip = () => {
    const theme = state.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    set({ theme });
    dock.updateOptions({ theme: themeOf() });
  };
  const find = () => palette(add, [["Whole repository", () => focusOn("repo")], ["Clear the filter", () => set({ filter: "" })], ["Reset the layout", defaultLayout],
    ["Stop sending this repository to Claude", async () => { await post("/api/allow", { provider: "anthropic", allow: false }); set({ filter: state.filter }); }], ["Remove a question from the lists", forget], ["Switch light or dark", flip]]);
  $("theme").onclick = flip;
  $("find").onclick = find;
  $("add").onclick = () => { const close = popover(h("div", { class: "pop sheet", role: "dialog", "aria-label": "Add a lens" }, gallery((c) => { close(); add(c); }))); };
  let typing = 0;
  $("filter").oninput = (e) => { clearTimeout(typing); const v = (e.target as HTMLInputElement).value; typing = window.setTimeout(() => set({ filter: v }), 250); };
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); find(); }
    if (e.key === "Escape" && state.selected) set({ selected: null });
  });
  await timeline($("timeline"));
}
main().catch((e) => { document.body.append(h("div", { class: "message" }, `Something went wrong: ${e.message}`)); throw e; });
