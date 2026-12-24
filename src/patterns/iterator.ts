import { definePattern } from "../core/api.ts";
import { classes, ends, functions, list, parts, short, uniq } from "./_find.ts";

const STEP = /(^|[a-z_])(next|prev(ious)?|seek|advance)([A-Z_]|$)|^__next__$/i;

export default definePattern({
  id: "iterator",
  name: "Iterator",
  description: "An object that remembers a place in a collection and hands out its items one at a time. Code can go through the collection without knowing how it's stored. Watch for collections that change while someone is part-way through.",
  find(s) {
    return classes(s).flatMap((c) => {
      const own = s.members(c), takes = functions(s, ends(s, c, "in", "takes")), step = uniq([...own, ...takes]).filter((f) => STEP.test(short(s, f)));
      if (!step.length || (!/iter|cursor|scanner|walker/i.test(short(s, c)) && !step.some((f) => /__next__$/.test(f)))) return [];
      const open = uniq([...functions(s, ends(s, c, "in", "gives")), ...takes.filter((f) => /init|start|get.*iter|rewind|open/i.test(short(s, f)))]);
      return [{ name: short(s, c), why: `${list(step.map((f) => short(s, f)))} move${step.length === 1 ? "s" : ""} it along`, parts: parts(["Remembers the place", [c]], ["Moves along", step], ["Starts one", open], ["Goes through the items", uniq(step.flatMap((f) => functions(s, ends(s, f, "in", "calls"))))]) }];
    });
  },
});
