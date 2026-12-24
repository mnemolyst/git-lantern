import { definePattern } from "../core/api.ts";
import { parts, short } from "./_find.ts";

export default definePattern({
  id: "states",
  name: "State machine",
  description: "Something is always in one of a few states, and what happens next depends on which. The states and the moves between them are the real design, so draw them out before changing anything here.",
  find(s) {
    const by = new Map<string, { id: string; cases: number }[]>();
    for (const [id, n] of s.names) if (n.kind === "function") for (const [, what] of s.noted(id, "switch")) {
      const m = /^(\d+) (.*)$/.exec(what), on = m && /([A-Za-z_]\w*)\W*$/.exec(m[2])?.[1];
      if (!m || !on || Number(m[1]) < 3 || !/state|status|phase|stage|mode\b/i.test(on)) continue;
      const key = on.toLowerCase(), l = by.get(key) ?? [];
      l.push({ id, cases: Number(m[1]) }); by.set(key, l);
    }
    return [...by].map(([on, l]) => {
      l.sort((a, b) => b.cases - a.cases);
      return { name: on, why: `${short(s, l[0].id)} handles ${l[0].cases} cases of “${on}”${l.length > 1 ? `, and ${l.length - 1} other function${l.length === 2 ? "" : "s"} also choose${l.length === 2 ? "s" : ""} by it` : ""}`, parts: parts(["Decides by the state", l.map((x) => x.id)]) };
    });
  },
});
