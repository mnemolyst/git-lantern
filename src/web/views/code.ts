import type { Axis } from "../../core/api.ts";
import { scaleFor } from "../color.ts";
import { h } from "../dom.ts";
import { date } from "../format.ts";
import type { Env, Of, View } from "./view.ts";

/** Source with a colored margin showing who wrote each line, or when. */
export function code(stage: HTMLElement, env: Env): View {
  const box = h("div", { class: "scroll" });
  stage.append(box);
  let title = "";
  return {
    update(x) {
      const d = x as Of<"code">;
      if (!d.lines.length) { box.replaceChildren(h("div", { class: "message" }, d.note ?? "Nothing to show.")); env.legend([]); return; }
      const byAuthor = d.by === "author";
      const axis: Axis = byAuthor ? { label: "Author", type: "category", categories: d.authors } : { label: "Written", type: "time" };
      const value = (c: number) => (byAuthor ? d.commits[c]?.author : d.commits[c]?.time) ?? null;
      const scale = scaleFor(axis, d.owners.map(value));
      env.legend(scale.legend);
      const list = h("div", { class: "code" }, ...d.lines.map((text, i) => h("div", { "data-c": d.owners[i] }, h("i", { style: { background: scale.of(value(d.owners[i])) } }), h("span", {}, String(d.start + i)), text || " ")));
      list.addEventListener("pointermove", (e) => {
        const c = d.commits[Number((e.target as HTMLElement).closest<HTMLElement>("[data-c]")?.dataset.c)];
        if (c) env.tip(e, c.subject, [`${c.author}, ${date(c.time)}`, c.sha]); else env.untip();
      });
      list.addEventListener("pointerleave", () => env.untip());
      box.replaceChildren(list);
      if (d.title !== title) box.scrollTop = 0;
      title = d.title;
    },
    resize() {}, select() {}, destroy() { box.remove(); },
  };
}
