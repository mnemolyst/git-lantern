import { definePattern } from "../core/api.ts";
import { classes, ends, functions, kindOf, list, parts, short } from "./_find.ts";

export default definePattern({
  id: "builder",
  name: "Builder",
  description: "Something complicated is put together step by step, then finished with one last call. It keeps half-made objects out of the rest of the code, and saves functions from needing a dozen arguments.",
  find(s) {
    return classes(s).flatMap((c) => {
      const all = s.members(c), end = all.filter((m) => /^(build|finish|finali[sz]e|to_?(string|query|request))$/i.test(short(s, m)));
      const steps = all.filter((m) => !end.includes(m) && (ends(s, m, "out", "gives").includes(c) || /^(with|set|add|append)(_|[A-Z]|$)/.test(short(s, m))));
      if (!end.length || steps.length < 2 || (!/builder/i.test(short(s, c)) && !/^(build|finish)/i.test(short(s, end[0])))) return [];
      return [{ name: short(s, c), why: `Steps such as ${list(steps.map((x) => short(s, x)))}, then ${short(s, end[0])}`, parts: parts(["Builder", [c]], ["Step", steps], ["Last step", end], ["What's built", ends(s, end[0], "out", "gives", "creates").filter((t) => t !== c && kindOf(s, t) === "class")], ["Uses the builder", functions(s, ends(s, c, "in", "creates"))]) }];
    });
  },
});
