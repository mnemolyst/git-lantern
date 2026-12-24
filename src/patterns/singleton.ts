import { definePattern } from "../core/api.ts";
import { classes, ends, functions, kindOf, parts, short } from "./_find.ts";

export default definePattern({
  id: "singleton",
  name: "Single shared instance",
  description: "Also called Singleton. There is exactly one of something, and everything uses the same one. Handy for settings and overall state; the price is that any of its users can affect the others.",
  find(s) {
    const out = [];
    for (const g of s.globals.values()) {
      const users = functions(s, ends(s, g.id, "in", "reads", "writes")), changers = functions(s, ends(s, g.id, "in", "writes"));
      const [type] = ends(s, g.id, "out", "creates", "holds").filter((t) => kindOf(s, t) === "class");
      if (users.length < 5 || !changers.length || (!type && users.length < 10)) continue;
      // More than one, and it isn't single.
      const others = !type ? [] : ends(s, type, "in", "creates").filter((x) => x !== g.id);
      if (others.length > 1) continue;
      out.push({ name: g.name, why: `One ${type ? short(s, type) : "shared object"}, used by ${users.length} functions and changed by ${changers.length} of them`, parts: parts(["The instance", [g.id]], ["Its type", type ? [type] : []], ["Changes it", changers], ["Reads it", users]) });
    }
    for (const c of classes(s)) {
      const get = s.members(c).filter((m) => /^(get_?)?(shared|default|the|current)?_?(instance|shared)$/i.test(short(s, m)));
      if (get.length) out.push({ name: short(s, c), why: `${short(s, get[0])}() hands out one shared ${short(s, c)}`, parts: parts(["Its type", [c]], ["Hands it out", get], ["Uses it", ends(s, get[0], "in", "calls")]) });
    }
    return out;
  },
});
