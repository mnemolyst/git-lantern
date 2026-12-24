import { definePattern } from "../core/api.ts";
import { classes, ends, functions, list, parts, short, uniq } from "./_find.ts";

const UP = /(incr|inc|add|retain|grab|hold).*ref(s|count|erences?)?$|^retain$|^ref$/i, DOWN = /(decr|dec|drop|release|put|free).*ref(s|count|erences?)?$|^release$|^unref$/i;

export default definePattern({
  id: "sharing",
  name: "Counted sharing",
  description: "Also called reference counting. An object keeps count of who is still using it, and goes away when the last one lets go. Every place that takes hold must let go exactly once: miss one and memory leaks, do it twice and the program crashes.",
  find(s) {
    return classes(s).flatMap((c) => {
      const near = functions(s, uniq([...s.members(c), ...ends(s, c, "in", "takes")])), down = near.filter((f) => DOWN.test(short(s, f))), up = near.filter((f) => UP.test(short(s, f)) && !down.includes(f));
      if (!up.length || !down.length) return [];
      const callers = (l: string[]) => uniq(l.flatMap((f) => functions(s, ends(s, f, "in", "calls"))));
      return [{ name: short(s, c), why: `${list(up.map((f) => short(s, f)))} take${up.length === 1 ? "s" : ""} hold, ${list(down.map((f) => short(s, f)))} let${down.length === 1 ? "s" : ""} go`, parts: parts(["What's shared", [c]], ["Takes hold", up], ["Lets go", down], ["Uses both", callers(up).filter((x) => callers(down).includes(x))]) }];
    });
  },
});
