import { definePattern } from "../core/api.ts";
import { ends, functions, kindOf, list, parts, short } from "./_find.ts";

export default definePattern({
  id: "dispatch",
  name: "Table of handlers",
  description: "Also called a dispatch or command table. A list pairs names or numbers with functions, and one place looks up which to run. Adding a feature means adding a line to the table, and the table is the best list there is of what the program can do.",
  find(s) {
    return [...s.globals.keys()].flatMap((g) => {
      const handlers = functions(s, ends(s, g, "out", "lists")), type = ends(s, g, "out", "creates").find((t) => kindOf(s, t) === "class");
      if (handlers.length < 6 || (type && s.noted(type, "callback").length > 3)) return [];
      return [{ name: short(s, g), why: `Lists ${handlers.length} functions, such as ${list(handlers.map((h) => short(s, h)), 2)}`, parts: parts(["The table", [g]], ["Looks things up in it", functions(s, ends(s, g, "in", "reads", "writes"))], ["Handler", handlers]) }];
    });
  },
});
