import { definePattern } from "../core/api.ts";
import { classes, ends, functions, kindOf, list, parts, short, uniq } from "./_find.ts";

export default definePattern({
  id: "strategy",
  name: "Swappable behaviour",
  description: "Also called Strategy, or an interface with several implementations. The same job can be done in different ways, and the code using it doesn't care which. To add a new way, add another variant; the users stay as they are.",
  find(s) {
    return classes(s).flatMap((type) => {
      const slots = s.noted(type, "callback").map(([, n]) => n);
      // C: a struct of function pointers, filled in once for each variant.
      const filled = ends(s, type, "in", "creates").filter((g) => kindOf(s, g) === "global" && ends(s, g, "out", "lists").length > 0);
      if (slots.length && filled.length >= 2) return [{
        name: short(s, type), why: `${filled.length} variants fill in ${slots.length === 1 ? slots[0] : `its ${slots.length} functions, such as ${list(slots, 2)}`}`,
        parts: parts(["What every variant offers", [type]], ["Variant", filled], ["Does a variant's work", uniq(filled.flatMap((g) => functions(s, ends(s, g, "out", "lists"))))], ["Uses one, whichever it is", functions(s, ends(s, type, "in", "takes", "uses"))]),
      }];
      // TypeScript: functions that each return their own version of an interface.
      const make = functions(s, ends(s, type, "in", "gives"));
      if (slots.length && make.length >= 2 && /\.[cm]?tsx?$/.test(s.names.get(type)!.path) && !s.members(type).length) return [{ name: short(s, type), why: `${list(make.map((m) => short(s, m)))} each return their own ${list(uniq(slots), 2)}`, parts: parts(["What every variant offers", [type]], ["Variant", make], ["Uses one, whichever it is", functions(s, ends(s, type, "in", "takes", "uses", "holds"))]) }];
      // Objects: several classes that provide the same methods under a shared base.
      const kids = ends(s, type, "in", "extends"), names = (c: string) => s.members(c).map((m) => short(s, m));
      const shared = uniq(kids.flatMap(names)).filter((n) => !/^(__init__|constructor|setUp|tearDown|test.*)$/.test(n) && kids.filter((k) => names(k).includes(n)).length >= 2);
      if (kids.length < 2 || !shared.length) return [];
      return [{ name: short(s, type), why: `${list(kids.map((k) => short(s, k)))} each have their own ${list(shared)}`, parts: parts(["What every variant offers", [type]], ["Variant", kids], ["Uses one, whichever it is", functions(s, ends(s, type, "in", "takes", "holds"))]) }];
    });
  },
});
