type Child = Node | string | null | undefined | false;
type Props = Record<string, any>;

/** Build an element. Text is always inserted as text, so repository contents can't inject markup. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") Object.assign(el.style, v);
    else if (k === "value" || k === "checked") (el as any)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  el.append(...children.filter((c): c is Node | string => !!c || c === ""));
  return el;
}

let closeOpen: (() => void) | null = null;

/** Show a floating element until Escape or a click outside. */
export function popover(el: HTMLElement, at?: { x: number; y: number }, onclose?: () => void) {
  closeOpen?.();
  const back = document.activeElement as HTMLElement | null;
  document.body.append(el);
  if (at) {
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(6, Math.min(at.x, innerWidth - r.width - 6))}px`;
    el.style.top = `${Math.max(6, Math.min(at.y, innerHeight - r.height - 6))}px`;
  }
  const down = (e: Event) => { if (!el.contains(e.target as Node)) close(); };
  const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  const close = () => {
    if (closeOpen !== close) return;
    closeOpen = null;
    el.remove();
    removeEventListener("pointerdown", down, true);
    removeEventListener("keydown", key, true);
    onclose?.();
    if (back?.isConnected) back.focus();
  };
  closeOpen = close;
  addEventListener("pointerdown", down, true);
  addEventListener("keydown", key, true);
  el.querySelector<HTMLElement>("input,select,button")?.focus();
  return close;
}

export function menu(at: { x: number; y: number }, title: string, items: [string, () => void][]) {
  const el = h("div", { class: "pop menu", role: "menu", "aria-label": title }, ...items.map(([label, act]) => h("button", { role: "menuitem", onclick: () => { close(); act(); } }, label)));
  el.addEventListener("keydown", (e) => {
    const all = [...el.querySelectorAll("button")], i = all.indexOf(document.activeElement as any);
    if (e.key === "ArrowDown") all[(i + 1) % all.length].focus();
    if (e.key === "ArrowUp") all[(i - 1 + all.length) % all.length].focus();
  });
  const close = popover(el, at);
}

const tip = () => document.getElementById("tip")!;
export function showTip(x: number, y: number, title: string, lines: string[] = []) {
  const t = tip();
  t.replaceChildren(h("b", {}, title), ...lines.map((l) => h("div", {}, l)));
  t.hidden = false;
  const r = t.getBoundingClientRect();
  t.style.left = `${x + 14 + r.width > innerWidth ? Math.max(4, x - r.width - 10) : x + 14}px`;
  t.style.top = `${Math.max(4, Math.min(y + 14, innerHeight - r.height - 4))}px`;
}
export const hideTip = () => { tip().hidden = true; };
