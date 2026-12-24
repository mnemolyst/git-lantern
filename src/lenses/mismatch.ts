import { type Ctx, defineLens } from "../core/api.ts";
import { extension, languageOf } from "../languages/index.ts";
import { aside } from "./_structure.ts";

interface Touched { path: string; added: number; deleted: number }
const byModel = new WeakMap<object, Map<number, Touched[]>>();
/** What each commit changed, across the whole repository. */
function touched(ctx: Ctx) {
  let m = byModel.get(ctx.model);
  if (!m) {
    byModel.set(ctx.model, (m = new Map()));
    const { commits } = ctx.model;
    for (const f of ctx.model.files) for (const e of f.edits) {
      // The name it had around then, not the one it has now.
      const st = f.states.findLast((s) => s.pos <= commits[e.commit].landed) ?? f.states[0], l = m.get(e.commit), t = { path: st?.path ?? "", added: e.added, deleted: e.deleted };
      if (l) l.push(t); else m.set(e.commit, [t]);
    }
  }
  return m;
}
const PROSE = new Set("md rst txt adoc html".split(" "));
const isCode = (p: string) => !!languageOf(p) || (!PROSE.has(extension(p)) && /\.(go|rs|java|rb|tcl|sh|lua|php|cs|swift|kt|scala|m|mm|pl|r|jl|ex|hs|ml|zig|vue|svelte)$/.test(p));

/** Why a message doesn't fit what the commit did, or null. Goes by plain rules, so each reason can be checked. */
export function doubt(subject: string, files: Touched[], names: Set<string>): string | null {
  const size = (l: Touched[]) => l.reduce((n, f) => n + f.added + f.deleted, 0), code = files.filter((f) => isCode(f.path)), lines = size(code);
  const small = /\b(typos?|spelling|white\s?space|indent(ation)?|comments?|minor|tiny|trivial|small)\b/i.exec(subject);
  if (small && lines > 200) return `Says “${small[0].toLowerCase()}”, but changes ${lines.toLocaleString("en")} lines of code`;
  if (/^(docs?|documentation|readme)\b|\bupdate (the )?(docs|readme|documentation)\b/i.test(subject) && lines > 50) return `Says it's documentation, but changes ${lines.toLocaleString("en")} lines of code`;
  const real = code.filter((f) => !aside(f.path));
  if (/^(tests?|add tests?)\b[:(\s]/i.test(subject) && size(real) > 50 && size(real) > lines / 2) return `Says it's about tests, but mostly changes other code (${size(real).toLocaleString("en")} lines)`;
  if (/^(\W*\w+(\([^)]*\))?:\s*)?(refactor(ing|ed)?|rename[ds]?|clean\s?up|reorgani[sz]e)\b/i.test(subject) && !/\b(add|new|support|implement)/i.test(subject)) { const a = code.reduce((n, f) => n + f.added, 0), d = code.reduce((n, f) => n + f.deleted, 0); if (a > 200 && a > d * 4) return `Says it only reshapes code, but adds ${a.toLocaleString("en")} lines and removes ${d.toLocaleString("en")}`; }
  const words = subject.replace(/^\w+(\([^)]*\))?:\s*/, "").trim().split(/\s+/).filter(Boolean);
  if (lines > 100 && (words.length < 2 || /^(wip|updates?|changes?|stuff|misc|more|fix(es)?|tmp|test)(\s+(stuff|things|code|again|files?|changes?|updates?))?[.!]*$/i.test(words.join(" ")))) return `Says almost nothing about ${lines.toLocaleString("en")} changed lines of code`;
  const named = [...subject.matchAll(/\b[\w-]+\.(?:c|h|cc|cpp|hpp|py|ts|tsx|js|go|rs|java|rb|tcl|sh|lua)\b/g)].map((m) => m[0]).filter((n) => names.has(n));
  const has = new Set(files.map((f) => f.path.split("/").pop()!));
  if (named.length && !/^(merge|revert)/i.test(subject) && named.every((n) => !has.has(n))) return `Names ${named[0]}, but doesn't change it`;
  return null;
}

export default defineLens({
  id: "mismatch",
  name: "Messages that don't match",
  question: "Which commits say one thing and do another?",
  category: "Risk",
  shape: "table",
  compute(ctx) {
    const { commits, authors, files } = ctx.model, by = touched(ctx), names = new Set(files.flatMap((f) => f.states.length ? [f.states[f.states.length - 1].path.split("/").pop()!] : []));
    const edits = ctx.scopeEdits().filter((e) => e.time >= ctx.window.from && e.time <= ctx.window.to).reverse();
    const rows = edits.flatMap((e) => {
      const c = commits[e.commit], t = by.get(e.commit) ?? [], why = c.merge ? null : doubt(c.subject, t, names);
      return why ? [{ time: c.time, subject: c.subject, why, lines: t.reduce((n, f) => n + f.added + f.deleted, 0), author: authors[c.author].name, sha: c.sha.slice(0, 8) }] : [];
    });
    return {
      shape: "table", rows: rows.slice(0, 500), note: `${rows.length} of ${edits.length} commits look off. These are simple rules; “Ask about each commit: Honest messages?” reads the diffs.`,
      columns: [{ key: "time", label: "When", type: "time" }, { key: "subject", label: "Message", type: "text" }, { key: "why", label: "What doesn't fit", type: "text" }, { key: "lines", label: "Lines", type: "number" }, { key: "author", label: "Author", type: "text" }, { key: "sha", label: "Commit", type: "text" }],
    };
  },
});
