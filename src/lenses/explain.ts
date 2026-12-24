import { type Ctx, type Structure, defineLens } from "../core/api.ts";
import { extension, languageOf } from "../languages/index.ts";
import { DATA, nodeOf } from "../core/repo.ts";
import type { Question, Subject } from "../llm/asker.ts";
import { codeSubject } from "../llm/metrics.ts";
import { jobFor, pose, runFor } from "./_ask.ts";
import { aside, describe, importance, pending } from "./_structure.ts";

const MAX_CHARS = 6000;
const READERS: Record<string, string> = {
  outsider: "Write for someone curious who doesn't program. Avoid technical words, explain any you can't avoid, and compare with everyday things where that helps.",
  programmer: "Write for a programmer who has never seen this project. Explain the project's own words when you first use them.",
  maintainer: "Write for an experienced programmer who is about to change this, or to direct someone who will. Point out what it assumes, what it affects elsewhere, and what could break.",
};
const TASKS: Record<string, string> = {
  code: "Explain what this code is for, how it works, and how it fits with the code around it. Say first why it exists.",
  place: "Explain what this part of the project is for, what its main pieces are, and how they work together. Say first what it's for.",
  window: "Tell the story of what happened here during this period: the main lines of work, in order of importance, and what they changed for the people who use or work on it. All of these commits are finished and merged, so call something unfinished only if a message says so. Group related commits rather than listing them.",
};

interface Facts { title: string; subject: Subject; task: keyof typeof TASKS; shown: { heading: string; text: string }[]; links: { id: string; name: string; note: string }[] }
/** Models like to add markdown, asked or not. */
const plain = (s: string) => s.replace(/\*\*|^#+ /gm, "").replace(/^\s*[-*] /gm, "• ");
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[shortened]` : s);
const nameOf = (f: Structure, id: string) => { const n = f.names.get(id)!; return n.sym || n.kind === "global" ? `${n.name} (${n.path})` : n.path; };
const many = (n: number, one: string) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;
const facts = (title: string, task: string, shown: Facts["shown"], links: Facts["links"]): Facts => {
  const text = cut(`${title}\n\n${shown.map((b) => `${b.heading}:\n${b.text}`).join("\n\n")}`, MAX_CHARS);
  return { title, task, shown, links, subject: { key: `x:${Bun.hash(text).toString(36)}`, size: text.length, text: async () => text } };
};

/** Who uses something and what it uses, strongest first. */
function around(fits: Structure, id: string) {
  const group = (links: { other: string; kind: any }[]) => {
    const by = new Map<string, Map<any, number>>();
    for (const l of links) { const m = by.get(l.other) ?? new Map(); m.set(l.kind, (m.get(l.kind) ?? 0) + 1); by.set(l.other, m); }
    return [...by].sort((a, b) => [...b[1].values()].reduce((x, y) => x + y) - [...a[1].values()].reduce((x, y) => x + y)).slice(0, 12);
  };
  const isFile = fits.names.get(id)?.kind === "file", mine = (x: string) => x === id || x.startsWith(`${id}:`);
  const at = (x: string) => (isFile ? fits.fileOf(x) : x), all = isFile ? fits.links : [...fits.out(id), ...fits.into(id)];
  return {
    uses: group(all.filter((l) => mine(l.from) && !mine(l.to)).map((l) => ({ other: at(l.to), kind: l.kind }))),
    used: group(all.filter((l) => mine(l.to) && !mine(l.from)).map((l) => ({ other: at(l.from), kind: l.kind }))),
  };
}

async function gather(ctx: Ctx, fits: Structure, about: string): Promise<Facts | null> {
  const { scope, model } = ctx, { commits, authors } = model;
  if (about === "window") {
    const edits = ctx.scopeEdits().filter((e) => e.time >= ctx.window.from && e.time <= ctx.window.to).reverse();
    if (!edits.length) return null;
    const day = (t: number) => new Date(t).toISOString().slice(0, 10), said = edits.map((e) => commits[e.commit]).filter((c) => !c.merge);
    // Too many to send: take them evenly, so the start of the window counts as much as the end.
    const step = Math.max(1, said.length / 90), some = Array.from({ length: Math.min(90, said.length) }, (_, i) => said[Math.floor(i * step)]);
    const changed = ctx.by("file").nodes().map((n) => ({ n, lines: ctx.edits(n).reduce((s, e) => s + e.added + e.deleted, 0) })).filter((x) => x.lines).sort((a, b) => b.lines - a.lines).slice(0, 15);
    const who = new Map<number, number>();
    for (const c of said) who.set(c.author, (who.get(c.author) ?? 0) + 1);
    return facts(`${scope.kind === "repo" ? model.name : scope.label}, from ${day(Math.max(ctx.window.from, edits[edits.length - 1].time))} to ${day(Math.min(ctx.window.to, edits[0].time))}`, "window", [
      { heading: "In numbers", text: `${many(edits.length, "commit")} by ${many(who.size, "person").replace("persons", "people")}, ${many(edits.reduce((s, e) => s + e.added, 0), "line")} added and ${many(edits.reduce((s, e) => s + e.deleted, 0), "line")} removed` },
      { heading: "Most changed files", text: changed.map((x) => `${x.n.label}: ${many(x.lines, "line")}`).join("\n") },
      { heading: some.length < said.length ? `${some.length} of the ${said.length} commit messages, newest first` : "Commit messages, newest first", text: some.map((c) => `${day(c.time)} ${c.subject.slice(0, 110)}`).join("\n") },
    ], changed.map((x) => ({ id: x.n.id, name: x.n.label, note: `${many(x.lines, "line")} changed` })));
  }
  if (scope.fid !== undefined) {
    const state = ctx.repo.stateAt(scope.fid, ctx.pos), sym = state && scope.sym ? ctx.repo.symbols(state).find((y) => y.name === scope.sym) : undefined;
    if (!state || (scope.sym && !sym)) return null;
    const node = nodeOf(scope.fid, state, sym), code = codeSubject(ctx, node), { uses, used } = around(fits, scope.id);
    const list = (l: typeof uses) => l.map(([id, k]) => `${nameOf(fits, id)}: ${describe(k)}`).join("\n");
    const shown = [{ heading: "Uses", text: list(uses) }, { heading: "Used by", text: list(used) }].filter((b) => b.text);
    const body = cut(await code.text(), 4600), context = cut(shown.map((b) => `${b.heading}:\n${b.text}`).join("\n\n"), MAX_CHARS - body.length), text = `From the project ${model.name}.\n${body}\n\n${context}`;
    return { title: scope.label, task: "code", shown, links: [...uses, ...used].map(([id, k]) => ({ id, name: fits.names.get(id)!.name, note: describe(k) })), subject: { key: `x:${Bun.hash(text).toString(36)}`, size: text.length, text: async () => text } };
  }
  // A folder, a pattern or everything: what's in it, and what matters most.
  const files = [...new Map(ctx.by("file").nodes().map((n) => [n.fid, n])).values()].filter((n) => !DATA.has(extension(n.label)));
  if (!files.length) return null;
  const base = scope.dir ?? "", rank = importance(fits, new Set(files.map((n) => n.fid)));
  const main = files.filter((n) => languageOf(n.label) && (scope.kind !== "repo" || !aside(n.label))).filter((n) => fits.files.get(n.fid)?.syms.length).sort((a, b) => rank.get(b.fid)! - rank.get(a.fid)!).slice(0, 14);
  const known = (fid: number) => fits.files.get(fid)!.syms.map((y) => ({ y, n: fits.into(`f${fid}:${y.name}`).length })).sort((a, b) => b.n - a.n).slice(0, 5).map((x) => x.y.name).join(", ");
  const dirs = new Map<string, { files: number; lines: number }>();
  for (const n of files) { const rest = n.label.slice(base.length).split("/"), d = rest.length > 1 ? `${rest[0]}/` : "(files directly here)", x = dirs.get(d) ?? { files: 0, lines: 0 }; x.files++; x.lines += n.state.lines; dirs.set(d, x); }
  const readme = files.find((n) => n.label.startsWith(base) && /^readme\b[^/]*$/i.test(n.label.slice(base.length)));
  // Badges, pictures and tags take up room and say nothing.
  const intro = readme ? (await ctx.repo.source(readme.state)).replace(/!?\[!\[[^\n]*|<[^>]+>|!\[[^\]]*\]\([^)]*\)/g, "").replace(/\n{3,}/g, "\n\n").trim() : "";
  return facts(scope.kind === "repo" ? `The project ${model.name}` : `${scope.kind === "dir" ? "Folder " : ""}${scope.label} in the project ${model.name}`, "place", [
    ...(intro ? [{ heading: "Start of its README", text: cut(intro, 1800) }] : []),
    ...(dirs.size > 1 ? [{ heading: "What's in it", text: [...dirs].sort((a, b) => b[1].lines - a[1].lines).slice(0, 15).map(([d, x]) => `${d}: ${many(x.files, "file")}, ${many(x.lines, "line")}`).join("\n") }] : []),
    ...(main.length ? [{ heading: "Files the rest leans on most, with what they define", text: main.map((n) => `${n.label.slice(base.length)}${known(n.fid) ? `: ${known(n.fid)}` : ""}`).join("\n") }] : []),
  ], main.map((n) => ({ id: `f${n.fid}`, name: n.label, note: known(n.fid) })));
}

const ask = async (ctx: Ctx, s: Record<string, any>, fits: Structure) => {
  const found = await gather(ctx, fits, s.about);
  const { question, trouble } = await pose(ctx, { ...s, kind: "text", prompt: `${TASKS[found?.task ?? "place"]} ${READERS[s.reader]} Use at most ${s.reader === "outsider" ? 150 : 220} words.` }, { about: found?.task === "code" ? "code" : "facts" } satisfies Partial<Question>);
  return { found, question, trouble };
};

export default defineLens({
  id: "explain",
  name: "In plain words",
  question: "What is this, and why is it here?",
  category: "Ask",
  shape: "text",
  needsSymbols: true,
  settings: {
    about: { type: "select", label: "Explain", default: "focus", options: { focus: "What the focus is and does", window: "What happened to it in this window" } },
    reader: { type: "select", label: "Written for", default: "programmer", options: { outsider: "Someone who doesn't program", programmer: "A programmer new to this project", maintainer: "Someone about to change it" } },
    model: { type: "model", label: "Model", default: "" },
  },
  presets: [
    { name: "What happened here?", question: "What was going on in this window?", settings: { about: "window" } },
    { name: "Before you change it", question: "What does this assume, what does it affect, and what could break?", settings: { reader: "maintainer" } },
    { name: "For non-programmers", question: "What is this, without the jargon?", settings: { reader: "outsider" } },
  ],
  async compute(ctx, s) {
    const fits = ctx.structure();
    if (!fits) return pending(ctx, { shape: "text", title: "", blocks: [], links: [] });
    const { found, question, trouble } = await ask(ctx, s, fits);
    if (!found) return { shape: "text", title: "", blocks: [], links: [], note: s.about === "window" ? "Nothing happened here in this window." : "Nothing here to explain at the end of this window." };
    const answer = ctx.repo.ask!.answers(question).get(found.subject.key);
    return {
      shape: "text", title: found.title, job: await jobFor(ctx, question, [found.subject], "explanation", trouble), links: found.links,
      note: answer ? undefined : "A model can put this into words. Until then, here is what it would go by.",
      blocks: [
        ...(answer ? [{ text: typeof answer.value === "string" ? plain(answer.value) : `The model gave no usable answer. ${answer.reason}` }, { text: `Written by ${question.model} from the facts below${found.task === "code" ? " and the code" : ""}. It can be wrong.`, small: true }] : []),
        ...found.shown.map((b) => ({ ...b, small: true })),
      ],
    };
  },
  async run(ctx, s, on) {
    const fits = await ctx.repo.structure.wait(ctx.pos);
    if (!fits) return;
    const { found, question, trouble } = await ask(ctx, s, fits);
    if (found) await runFor(ctx, question, [found.subject], on, trouble);
  },
});
