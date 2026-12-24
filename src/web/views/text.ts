import { h } from "../dom.ts";
import type { Env, Of, View } from "./view.ts";

/** Words to read, with the things they're about listed underneath. */
export function text(stage: HTMLElement, env: Env): View {
  const box = h("div", { class: "scroll prose" });
  stage.append(box);
  let last = "";
  const marks = () => { for (const b of box.querySelectorAll<HTMLElement>("[data-id]")) b.classList.toggle("on", env.lit(b.dataset.id!, b.dataset.label!) && !env.lit("\0", "\0")); };
  return {
    update(x) {
      const d = x as Of<"text">, key = JSON.stringify([d.title, d.blocks, d.links]);
      // Checking for an answer shouldn't disturb someone who's reading or selecting.
      if (key === last) return;
      last = key;
      env.legend([]);
      box.replaceChildren(
        d.title ? h("h2", {}, d.title) : "",
        ...d.blocks.flatMap((b) => [b.heading ? h("h3", {}, b.heading) : "", ...(b.small ? [h("div", { class: "facts" }, b.text)] : b.text.split(/\n{2,}/).map((p) => h("p", {}, p.trim())))]),
        d.links.length ? h("h3", {}, "Look closer") : "",
        h("div", { class: "variations" }, ...d.links.map((l) => h("button", { "data-id": l.id, "data-label": l.name, title: `${l.name}${l.note ? `: ${l.note}` : ""}\nDouble-click to focus`, onclick: () => env.select({ id: l.id, label: l.name }), ondblclick: () => env.focus(l.id), oncontextmenu: (e: MouseEvent) => env.menu(e, { id: l.id, label: l.name }) }, l.name))));
      box.scrollTop = 0;
      marks();
    },
    resize() {}, select: marks, destroy() { box.remove(); },
  };
}
