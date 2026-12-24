import { definePattern } from "../core/api.ts";
import { functions, list, parts, short, uniq } from "./_find.ts";

const SIGNS_UP = /^on[A-Z_]|subscribe|listen|observe|regist|(add|set|create|install|attach).*(handler|callback|cb|hook|event|listener|proc)|(add|set|create).*(timer|watch)/i;

export default definePattern({
  id: "observer",
  name: "Sign up to be called back",
  description: "Also called Observer, or callbacks. Code hands over a function to be called when something happens. The two sides don't need to know about each other, which also means the call is easy to miss when reading: nothing calls the function by name.",
  find(s) {
    const by = new Map<string, { handler: string; where: string }[]>();
    for (const id of s.names.keys()) {
      const out = s.out(id), handed = out.filter((l) => l.kind === "passes");
      if (!handed.length) continue;
      for (const call of out) {
        if (call.kind !== "calls" || !SIGNS_UP.test(short(s, call.to))) continue;
        for (const h of handed) if (h.line >= call.line && h.line <= call.line + 2 && h.to !== call.to) { const l = by.get(call.to) ?? []; l.push({ handler: h.to, where: id }); by.set(call.to, l); }
      }
    }
    return [...by].flatMap(([sign, l]) => {
      const handlers = functions(s, uniq(l.map((x) => x.handler)));
      if (handlers.length < 2) return [];
      return [{ name: short(s, sign), why: `${list(handlers.map((h) => short(s, h)))} are handed to ${short(s, sign)} to be called later`, parts: parts(["Takes sign-ups", [sign]], ["Gets called back", handlers], ["Signs them up", uniq(l.map((x) => x.where))]) }];
    });
  },
});
