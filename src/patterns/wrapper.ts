import { definePattern } from "../core/api.ts";
import { classes, ends, kindOf, list, parts, short } from "./_find.ts";

export default definePattern({
  id: "wrapper",
  name: "Wrapper",
  description: "Also called Adapter, Decorator or Proxy. One object holds another and passes calls on to it, either to change how it looks from outside or to add something on the way. When behaviour is surprising, check whether you're talking to the real thing or its wrapper.",
  find(s) {
    return classes(s).flatMap((c) => {
      const own = s.members(c);
      if (own.length < 2) return [];
      return ends(s, c, "out", "holds").filter((t) => kindOf(s, t) === "class" && t !== c).flatMap((inner) => {
        const theirs = new Set(s.members(inner)), on = own.filter((m) => ends(s, m, "out", "calls").some((x) => theirs.has(x)));
        const same = on.filter((m) => ends(s, m, "out", "calls").some((x) => theirs.has(x) && short(s, x) === short(s, m)));
        if (on.length < 2 || on.length < own.length * 0.4) return [];
        return [{ name: `${short(s, c)} around ${short(s, inner)}`, why: `${on.length} of its ${own.length} functions pass calls on to ${short(s, inner)}${same.length ? `, ${same.length} under the same name (${list(same.map((x) => short(s, x)), 2)})` : ""}`, parts: parts(["Wrapper", [c]], ["What's inside", [inner]], ["Passes calls on", on], ["Uses the wrapper", ends(s, c, "in", "creates", "takes")]) }];
      });
    });
  },
});
