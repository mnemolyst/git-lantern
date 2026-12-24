import { definePattern } from "../core/api.ts";
import { classes, ends, functions, list, parts, short, uniq } from "./_find.ts";

export default definePattern({
  id: "factory",
  name: "Factory",
  description: "A function whose job is to make a certain kind of object, so that nobody else needs to know how. Often paired with one that takes the object apart again. To change how something is set up, look here first.",
  find(s) {
    return classes(s).flatMap((type) => {
      const makers = functions(s, ends(s, type, "in", "creates")), gives = new Set(ends(s, type, "in", "gives"));
      const factories = makers.filter((m) => !m.startsWith(`${type}::`) && ends(s, m, "in", "calls").length >= 2 && (gives.has(m) || (!s.out(m).some((l) => l.kind === "gives") && !/\.(c|h|cc|cpp|hpp)$/.test(s.names.get(m)!.path) && /(^|[a-z_])(create|make|new|build|alloc)/i.test(short(s, m)))));
      if (!factories.length) return [];
      const frees = functions(s, ends(s, type, "in", "takes")).filter((f) => /free|destroy|dispose|release|delete/i.test(short(s, f)));
      const users = uniq(factories.flatMap((f) => functions(s, ends(s, f, "in", "calls"))));
      return [{ name: short(s, type), why: `${list(factories.map((f) => short(s, f)))} make${factories.length === 1 ? "s" : ""} it for ${users.length} other functions`, parts: parts(["What's made", [type]], ["Makes it", factories], ["Takes it apart", frees], ["Asks for one", users]) }];
    });
  },
});
