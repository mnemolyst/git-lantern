import { h, popover } from "./dom.ts";
import { type RepoInfo, focusOn, post, state } from "./state.ts";

/** Understanding first, digging after. */
const ORDER = ["Structure", "Shape", "Time", "Ask", "Risk", "Relations", "People", "Code"];
export interface Choice { lens: string; title: string; question: string; category: string; settings: Record<string, any> }

/** Every lens and preset, from one list, for both the gallery and the palette. */
export const choices = (repo: RepoInfo): Choice[] => repo.lenses.flatMap((l) => [
  { lens: l.id, title: l.name, question: l.question, category: l.category, settings: {} },
  ...(l.presets ?? []).map((p) => ({ lens: l.id, title: p.name, question: p.question, category: l.category, settings: p.settings })),
]);

/** One card per lens. Its ready-made variations sit inside the card, since they're the same lens with other settings. */
export function gallery(pick: (c: Choice) => void, title?: string): HTMLElement {
  const lenses = Map.groupBy(choices(state.repo), (c) => c.lens), groups = new Map([...Map.groupBy([...lenses.values()], (l) => l[0].category)].sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b)));
  const card = ([base, ...rest]: Choice[]) => h("section", { class: "lens" },
    h("button", { class: "main", onclick: () => pick(base) }, h("b", {}, base.title), h("span", {}, base.question)),
    rest.length > 0 && h("div", { class: "variations", role: "group", "aria-label": `Variations of ${base.title}` }, h("small", {}, "Or start with"), ...rest.map((c) => h("button", { title: c.question, onclick: () => pick(c) }, c.title))));
  const el = h("div", { class: "gallery" }, title && h("p", {}, title));
  for (const [cat, list] of groups) el.append(h("h3", {}, cat), h("div", { class: "cards" }, ...list.map(card)));
  return el;
}

interface Row { label: string; detail: string; tag: string; run(): void }

export function palette(add: (c: Choice) => void, commands: [string, () => void][]) {
  const input = h("input", { placeholder: "Find a file or function to focus, or a lens to add", "aria-label": "Search", role: "combobox", "aria-expanded": true, "aria-controls": "palette-list" });
  const list = h("ul", { role: "listbox", id: "palette-list" });
  const close = popover(h("div", { class: "pop palette", role: "dialog", "aria-label": "Find" }, input, list));
  let rows: Row[] = [], at = 0, turn = 0;
  const pick = (r?: Row) => { if (r) { close(); r.run(); } };
  const draw = () => {
    list.replaceChildren(...rows.map((r, i) => h("li", { role: "option", "aria-selected": i === at, onclick: () => pick(r) }, r.label, h("small", {}, r.detail), h("em", {}, r.tag))));
    list.children[at]?.scrollIntoView({ block: "nearest" });
  };
  const search = async () => {
    const mine = ++turn, q = input.value.toLowerCase().trim();
    const hit = (s: string) => q.split(/\s+/).every((w) => s.toLowerCase().includes(w));
    const fixed: Row[] = [
      ...choices(state.repo).filter((c) => hit(`add ${c.title} ${c.question}`)).map((c) => ({ label: c.title, detail: c.question, tag: "Add lens", run: () => add(c) })),
      ...commands.filter(([l]) => hit(l)).map(([label, run]) => ({ label, detail: "", tag: "Command", run })),
    ];
    rows = fixed; at = 0; draw();
    if (q.length < 2) return;
    const found = await post<{ id: string; kind: string; name: string; where: string }[]>("/api/search", { q, window: state.window });
    if (mine !== turn) return;
    const tag: Record<string, string> = { dir: "Folder", file: "File", class: "Class", function: "Function" };
    rows = [...found.map((f) => ({ label: f.name, detail: f.where, tag: tag[f.kind], run: () => focusOn(f.id) })), ...fixed];
    draw();
  };
  input.addEventListener("input", search);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") at = Math.min(rows.length - 1, at + 1);
    else if (e.key === "ArrowUp") at = Math.max(0, at - 1);
    else if (e.key === "Enter") return pick(rows[at]);
    else return;
    e.preventDefault(); draw();
  });
  search();
}
