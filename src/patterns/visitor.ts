import { definePattern } from "../core/api.ts";
import { classes, ends, list, parts, short } from "./_find.ts";

export default definePattern({
  id: "visitor",
  name: "Visitor",
  description: "A set of functions, one for each kind of thing, that get called while walking through a structure. It keeps what is done to the things apart from the things themselves, so new jobs can be added without touching them.",
  find(s) {
    return classes(s).flatMap((c) => {
      const visits = s.members(c).filter((m) => /^visit./i.test(short(s, m)));
      if (visits.length < 2) return [];
      const accept = [...s.names].filter(([, n]) => n.kind === "function" && /(^|::)accept$/i.test(n.name)).map(([id]) => id);
      return [{ name: short(s, c), why: `Has ${visits.length} functions such as ${list(visits.map((v) => short(s, v)), 2)}`, parts: parts(["Visitor", [c]], ["Handles one kind of thing", visits], ["Lets the visitor in", accept.filter((a) => ends(s, a, "out", "takes", "calls").some((x) => x === c || visits.includes(x)))], ["Kind of visitor", ends(s, c, "in", "extends")]) }];
    });
  },
});
