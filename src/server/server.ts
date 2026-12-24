import { SymbolCache, answersDb, loadModel, toolsDb } from "../core/cache.ts";
import { loadRegistry } from "../core/registry.ts";
import { Ctx, Repo, parseScope, suggestFilter } from "../core/repo.ts";
import type { Lens } from "../core/api.ts";
import { ToolRunner, givesFindings } from "../core/tools.ts";
import { overTime, samples } from "../core/overtime.ts";
import { commitSubjects, jobFor, runFor } from "../lenses/_ask.ts";
import { Asker, type Question, questionId } from "../llm/asker.ts";
import { codeSubject, questionMetrics, readable } from "../llm/metrics.ts";
import { claude } from "../llm/claude.ts";
import { type Provider, ollama } from "../llm/provider.ts";
import index from "../web/index.html";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

export async function serve(root: string, head: string, port: number, log: (s: string) => void = () => {}, providers: Provider[] = [ollama(), claude()]) {
  const registry = await loadRegistry();
  let repo: Repo | null = null;
  let status: { phase: string; done: number; error?: string } = { phase: "Reading history", done: 0 };

  const load = async () => {
    const model = await loadModel(root, head, (d, t) => { status = { phase: "Reading history", done: t ? d / t : 0 }; });
    const r = new Repo(model, new SymbolCache());
    r.ask = new Asker(root, providers, answersDb());
    const learn = (q: Question) => { for (const m of questionMetrics(q)) registry.metrics.set(m.id, m); };
    r.ask.asked().forEach(learn);
    r.ask.onAsk = learn;
    r.patterns = registry.patterns;
    r.tools = new ToolRunner(root, registry.tools, toolsDb());
    repo = r;
    log(`${model.commits.length} commits, ${model.files.length} files, ${model.authors.length} ${model.authors.length === 1 ? "author" : "authors"}`);
    if (model.shallow) log("This is a shallow clone, so history is cut off. `git fetch --unshallow` gets the rest.");
    status = { phase: "Reading functions and classes", done: 0 };
    await r.parseAll((d, t) => { status = { phase: "Reading functions and classes", done: d / t }; });
    status = { phase: "", done: 1 };
  };
  load().catch((e) => { status = { phase: "", done: 0, error: String(e.message ?? e) }; log(`Failed: ${e.stack ?? e}`); });

  const json = (x: unknown, code = 200) => Response.json(x as any, { status: code, headers: { "Cache-Control": "no-store" } });
  const guard = (h: (req: Request, repo: Repo) => unknown) => async (req: Request) => {
    // The page can read a private codebase: refuse other sites and DNS rebinding.
    const url = new URL(req.url), origin = req.headers.get("origin");
    const host = (req.headers.get("host") ?? "").replace(/:\d+$/, "");
    if (!LOCAL.has(host) || (origin && origin !== `http://${req.headers.get("host")}`)) return json({ error: "Only available from this computer" }, 403);
    if (req.method === "POST" && !req.headers.get("content-type")?.startsWith("application/json")) return json({ error: "Expected JSON" }, 415);
    if (!repo) return json({ error: status.error ?? "Still loading" }, 503);
    try { return json(await h(req, repo)); }
    catch (e) { log(`${url.pathname}: ${(e as Error).stack}`); return json({ error: (e as Error).message }, 500); }
  };
  /** Commits a model answered a certain way, for "only bug fixes" and the like. */
  const commitsBy = (r: Repo, only: { question: string; answer: string }): Set<number> | undefined => {
    const q = registry.metrics.get(only.question)?.question;
    if (!q) return undefined;
    const answers = r.ask!.answers(q), [, op, n] = /^(>=|<=)(\d+)$/.exec(only.answer) ?? [];
    const fits = (v: unknown) => (op ? v !== null && (op === ">=" ? Number(v) >= Number(n) : Number(v) <= Number(n)) : String(v) === only.answer);
    return new Set(r.model.commits.filter((c) => { const a = answers.get(c.sha); return a && fits(a.value); }).map((c) => c.id));
  };
  const ctxOf = (r: Repo, b: any) => new Ctx(r, b.window, b.scope, b.granularity, b.filter, { among: b.among, commits: b.only ? commitsBy(r, b.only) : undefined });
  const describe = () => [...registry.metrics.values()].map(({ compute, categories, ...m }) => m);

  /** The lens named in the URL, and its settings with defaults filled in. */
  const lensRequest = async (req: Request) => {
    const id = decodeURIComponent(new URL(req.url).pathname.split("/").pop()!);
    const lens = registry.lenses.get(id);
    if (!lens) throw new Error(`No lens called "${id}"`);
    const body: any = await req.json();
    const defaults = Object.fromEntries(Object.entries(lens.settings ?? {}).map(([k, v]) => [k, v.default]));
    return { lens, body, settings: { ...defaults, ...body.settings } as Record<string, any> };
  };

  /** Outside tools whose results this lens is about to use. */
  const toolsFor = (r: Repo, lens: Lens, settings: Record<string, any>) => [...new Set(Object.entries(lens.settings ?? {}).flatMap(([k, v]) =>
    v.type === "metric" ? [registry.metrics.get(settings[k])?.tool] : v.type === "tool" ? [r.tools!.findingsTool(settings[k])] : []).filter((t) => t !== undefined))];

  /** Questions whose answers a panel is about to use as a metric, and what they'd be asked about. */
  const questionsFor = (lens: Lens, settings: Record<string, any>, ctx: Ctx) => {
    const found = new Map(Object.entries(lens.settings ?? {}).flatMap(([k, v]) => { const q = v.type === "metric" ? registry.metrics.get(settings[k])?.question : undefined; return q ? [[questionId(q), q] as const] : []; }));
    return [...found.values()].map((q) => q.about === "code"
      ? { q, noun: "version", subjects: (lens.versions?.(ctx, settings) ?? ctx.nodes()).filter(readable).map((n) => codeSubject(ctx, n)) }
      : { q, noun: "commit", subjects: commitSubjects(ctx, q.detail) });
  };

  return Bun.serve({
    port, hostname: "127.0.0.1", idleTimeout: 60,
    development: process.env.GIT_LANTERN_DEV ? { hmr: true } : false,
    routes: {
      "/": index,
      "/api/status": () => json({ ...status, ready: !!repo, symbols: !!repo?.symbolsReady }),
      "/api/repo": guard((_req, r) => ({
        name: r.model.name, id: Bun.hash(r.model.root).toString(36), shallow: r.model.shallow, filter: suggestFilter(r),
        commits: r.model.commits.map((c) => ({ id: c.id, time: c.time, author: c.author, subject: c.subject })),
        authors: r.model.authors.map((a) => a.name),
        metrics: describe(),
        tools: [...registry.tools.values()].map((t) => ({ id: t.id, name: t.name, findings: givesFindings(t) })),
        patterns: [...registry.patterns.values()].map((p) => ({ id: p.id, name: p.name })),
        lenses: [...registry.lenses.values()].map(({ compute, run, ...l }) => ({ ...l, runs: !!run })),
      })),
      "/api/metrics": guard(describe),
      "/api/forget": { POST: guard(async (req, r) => {
        const id = String(((await req.json()) as any).question);
        r.ask!.forget(id);
        registry.metrics.delete(id); registry.metrics.delete(`${id}-n`);
        return { ok: true };
      }) },
      "/api/brief": { POST: guard(async (req, r) => {
        const b: any = await req.json(), pos = r.posAt(b.window.to), ids = [...new Set((b.ids as string[]).flatMap((id) => parseScope(r, id, r.posAt(b.window.to)).parts ?? [id]))].slice(0, 500);
        const lines = ids.map((id) => {
          const s = parseScope(r, id, pos), state = s.fid === undefined ? null : r.stateAt(s.fid, pos), y = s.sym && state ? r.symbols(state).find((y) => y.name === s.sym) : undefined;
          return s.kind === "repo" ? "" : y ? `- ${state!.path}:${y.start + 1}-${y.end} (${y.kind} ${y.name})` : `- ${s.dir ?? s.label}`;
        }).filter(Boolean);
        const c = r.model.commits[r.model.mainline[Math.max(0, pos)]];
        return { text: `${b.title ? `${b.title}\n\n` : ""}In ${r.model.name}, as of commit ${c.sha.slice(0, 12)}:\n${lines.join("\n")}\n` };
      }) },
      "/api/over": { POST: guard(async (req, r) => {
        const b: any = await req.json(), metric = registry.metrics.get(String(b.metric));
        if (!metric || metric.type !== "number") throw new Error("That can't be drawn on the timeline.");
        if (metric.tool) await r.tools!.ready(metric.tool);
        const ctx = ctxOf(r, b), out = await overTime(ctx, metric, registry.reader, samples(ctx, Math.max(2, Math.min(200, b.moments ?? 80))));
        return { x: out.x, values: out.values[0] ?? out.x.map(() => 0), unit: out.unit };
      }) },
      "/api/activity": { POST: guard(async (req, r) => {
        const ctx = ctxOf(r, await req.json());
        return { scope: ctx.scope, edits: ctx.scopeEdits().map((e) => [e.time, e.added, e.deleted, e.commit]) };
      }) },
      "/api/search": { POST: guard(async (req, r) => {
        const b: any = await req.json();
        const q = String(b.q).toLowerCase().trim();
        const pos = r.posAt(b.window.to);
        const hits: { id: string; kind: string; name: string; where: string; score: number }[] = [];
        const dirs = new Set<string>();
        const add = (id: string, kind: string, name: string, where: string) => {
          const n = name.toLowerCase(), at = n.indexOf(q);
          if (at >= 0) hits.push({ id, kind, name, where, score: (n === q ? 0 : at === 0 ? 1 : 2) + n.length / 1000 });
        };
        for (const { fid, state } of r.snapshot(pos)) {
          const parts = state.path.split("/"), name = parts.pop()!;
          for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
          add(`f${fid}`, "file", name, parts.join("/"));
          for (const s of r.symbols(state)) add(`f${fid}:${s.name}`, s.kind, s.name, state.path);
        }
        for (const d of dirs) add(`d:${d}`, "dir", d, "");
        return hits.sort((a, b) => a.score - b.score).slice(0, 40);
      }) },
      "/api/models": guard((_req, r) => r.ask!.models()),
      "/api/allow": { POST: guard(async (req, r) => {
        const b: any = await req.json();
        r.ask!.setAllowed(String(b.provider), b.allow === true);
        return { ok: true };
      }) },
      "/api/run/:id": { POST: guard(async (req, r) => {
        const { lens, body, settings } = await lensRequest(req);
        const ctx = ctxOf(r, { ...body, scope: lens.wholeRepo ? "repo" : body.scope }), tools = toolsFor(r, lens, settings);
        if (lens.run) await lens.run(ctx, settings, !!body.on);
        else if (tools.length) await r.tools!.run(ctx, tools, !!settings.change, !!body.on);
        else if (questionsFor(lens, settings, ctx).length) for (const { q, subjects } of questionsFor(lens, settings, ctx)) await runFor(ctx, q, subjects, !!body.on);
        else throw new Error(`"${lens.name}" has nothing to run`);
        return { ok: true };
      }) },
      "/api/lens/:id": { POST: guard(async (req, r) => {
        const { lens, body: b, settings } = await lensRequest(req);
        const usesSymbols = lens.needsSymbols || (b.granularity !== "file" && /:/.test(b.scope ?? "")) || ["function", "class"].includes(b.granularity)
          || Object.entries(lens.settings ?? {}).some(([k, v]) => v.type === "metric" && registry.metrics.get(settings[k])?.needsSymbols);
        const ctx = ctxOf(r, { ...b, scope: lens.wholeRepo ? "repo" : b.scope }), tools = toolsFor(r, lens, settings);
        for (const t of tools) await r.tools!.ready(t);
        const data = await lens.compute(ctx, settings, registry.reader);
        if (tools.length) data.job ??= await r.tools!.job(ctx, tools, !!settings.change);
        if (!data.job) for (const { q, noun, subjects } of questionsFor(lens, settings, ctx)) { const job = await jobFor(ctx, q, subjects, noun); if (!data.job || job.running || (job.canRun && !data.job.running)) data.job = job; }
        return { ...data, partial: usesSymbols && !r.symbolsReady, progress: r.symbolProgress };
      }) },
    },
    fetch: () => json({ error: "Not found" }, 404),
  });
}
