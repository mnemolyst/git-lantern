import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { SymbolCache } from "../src/core/cache.ts";
import { indexRepo } from "../src/core/indexer.ts";
import { overTime, samples } from "../src/core/overtime.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { Ctx, type Limits, Repo } from "../src/core/repo.ts";
import { Asker, type Question, commitSubject, questionId } from "../src/llm/asker.ts";
import { claude } from "../src/llm/claude.ts";
import { codeSubject, questionMetrics } from "../src/llm/metrics.ts";
import type { Provider } from "../src/llm/provider.ts";
import { lines, makeRepo } from "./helpers.ts";

let r: Awaited<ReturnType<typeof makeRepo>>, repo: Repo, reg: Awaited<ReturnType<typeof loadRegistry>>;
const all = { from: Date.UTC(2024, 0, 1), to: Date.UTC(2024, 1, 1) };
const ctx = (limits: Limits = {}, scope = "repo", g: any = "auto") => new Ctx(repo, all, scope, g, "", limits);
const fid = (path: string) => repo.snapshot(repo.model.mainline.length - 1).find((s) => s.state.path === path)!.fid;
const seen: string[] = [];
const local: Provider = { id: "local", destination: "this computer", models: async () => ["m"], ask: async (_m, _s, p) => { seen.push(p); return { json: { reason: "because", value: p.includes("score") || p.includes("Score") ? 8 : /fix/i.test(p) ? "yes" : "no" } }; } };
const settled = async (a: Asker, q: Question) => { while (a.status(q).running) await Bun.sleep(2); };

beforeAll(async () => {
  r = await makeRepo();
  await r.commit("Ann", "start", { "src/a.ts": lines("export function one() {", "  return 1;", "}", "export function two() { return 2; }"), "lib/b.ts": lines("export const b = () => 1;") });
  await r.commit("Bob", "fix one", { "src/a.ts": lines("export function one() {", "  if (x) return 0;", "  return 1;", "}", "export function two() { return 2; }") });
  await r.commit("Ann", "more", { "lib/b.ts": lines("export const b = () => 2;", "export const c = 3;") });
  repo = new Repo(await indexRepo(r.root), new SymbolCache(":memory:"));
  await repo.parseAll();
  reg = await loadRegistry();
  repo.ask = new Asker(r.root, [local], new Database(":memory:"));
});
afterAll(() => r.cleanup());

test("looks only at the items it's handed", () => {
  const a = fid("src/a.ts"), names = (l: Limits, g = "auto") => ctx(l, "repo", g).nodes().map((n) => n.name);
  expect(names({ among: [`f${a}`] })).toEqual(["a.ts"]);
  expect(names({ among: [`f${a}:one`] })).toEqual(["one"]);
  expect(names({ among: [`f${a}:one`] }, "file")).toEqual(["a.ts"]);
  expect(names({ among: ["d:lib"] }, "function")).toEqual(["b"]);
  expect(names({ among: [] })).toEqual([]);
  let n = 0;
  ctx({ among: [`f${a}:one`] }).eachLine(2, (_c, k) => { n += k; });
  expect(n).toBe(4);
  expect(ctx({ among: [`f${a}:two`] }).scopeEdits()).toHaveLength(1);
  expect(ctx({ among: [`f${a}`] }).scopeEdits()).toHaveLength(2);
});
test("counts only the commits it's told to", () => {
  const fix = new Set([repo.model.commits.find((c) => c.subject === "fix one")!.id]), c = ctx({ commits: fix });
  expect(c.scopeEdits().map((e) => e.added)).toEqual([1]);
  expect(reg.reader.read("commits", c.nodes(), c)).toEqual([0, 1]);
  let n = 0;
  c.eachLine(2, (_c, k) => { n += k; });
  expect(n).toBe(1);
  expect(ctx().scopeEdits()).toHaveLength(3); // and leaves other questions alone
});

test("turns answers about commits into metrics", async () => {
  const q: Question = { prompt: "Is it a fix?", kind: "yesno", detail: "message", model: "m" }, heard: string[] = [];
  repo.ask!.onAsk = (q) => heard.push(q.prompt);
  // The prompt itself has the word in it, so answer from the message alone.
  local.ask = async (_m, _s, p) => ({ json: { reason: "", value: p.includes("fix one") ? "yes" : "no" } });
  repo.ask!.start(q, repo.model.commits.map((c) => commitSubject(r.root, c, "message"))); await settled(repo.ask!, q);
  expect(heard).toEqual(["Is it a fix?"]);
  expect(repo.ask!.asked()).toEqual([q]);
  const [share, count] = questionMetrics(q), c = ctx(), n = c.nodes();
  expect(n.map((x) => x.name)).toEqual(["b.ts", "a.ts"]);
  expect(reg.reader.read(share, n, c)).toEqual([0, 50]);
  expect(reg.reader.read(count, n, c)).toEqual([0, 1]);
  repo.ask!.forget(questionId(q));
  expect(repo.ask!.asked()).toEqual([]);
  expect(repo.ask!.answers(q).size).toBe(3);
});
test("asks about each version of a function once, wherever it turns up", async () => {
  const q: Question = { prompt: "Score it", kind: "score", detail: "diff", about: "code", model: "m" }, shown: string[] = [];
  local.ask = async (_m, _s, p) => { shown.push(p); return { json: { reason: "", value: 8 } }; };
  const at = (day: number) => { const c = new Ctx(repo, { from: all.from, to: Date.UTC(2024, 0, day, 13) }, "repo", "function"); return c.nodes().map((n) => codeSubject(c, n)); };
  repo.ask!.start(q, [...at(2), ...at(3), ...at(4)]); await settled(repo.ask!, q);
  expect(shown).toHaveLength(5); // one twice, two once, b twice
  expect(shown.find((s) => s.includes("› one"))).toContain("export function one() {\n");
  const c = ctx({}, "repo", "function");
  expect(reg.reader.read(questionMetrics(q)[0], c.nodes(), c)).toEqual([8, 8, 8]);
});
test("explains, rebuilds and compares, and adds up the price", async () => {
  const q: Question = { prompt: "Lost?", kind: "score", detail: "diff", about: "code", model: "m", task: "rebuild" }, steps: string[] = [];
  local.ask = async (_m, _s, p, schema) => { steps.push(p); return { json: "reason" in (schema as any).properties ? { reason: "drops the check", value: 3 } : { value: `step ${steps.length}` }, cost: 0.01 }; };
  const c = ctx({}, "repo", "function");
  repo.ask!.start(q, [codeSubject(c, c.nodes()[0])]); await settled(repo.ask!, q);
  expect(steps[1]).toBe("step 1");
  expect(steps[2]).toContain("Copy:\nstep 2");
  expect([...repo.ask!.answers(q).values()]).toEqual([{ value: 7, reason: "drops the check" }]);
  expect(repo.ask!.status(q).spent).toBeCloseTo(0.03);
});

test("adds a metric up over time", async () => {
  const c = ctx(), x = samples(c, 32), read = (id: string, split?: any) => overTime(c, reg.metrics.get(id)!, reg.reader, x, split);
  const total = await read("lines");
  expect(total.values).toHaveLength(1);
  expect(total.values[0].at(-1)).toBe(7);
  expect((await read("lines", "folder")).keys.sort()).toEqual(["lib", "src"]);
  expect((await read("churn")).values[0].reduce((a, b) => a + b, 0)).toBe(ctx().scopeEdits().reduce((s, e) => s + e.added + e.deleted, 0));
  expect(await read("top-author")).toMatchObject({ keys: ["Ann"], unit: "lines" });
  expect((await read("age")).stacked).toBe(false);
});

test("sends a batch, survives a restart, and collects at half price", async () => {
  const sent: any[] = [];
  let ended = false;
  const message = (value: string) => ({ id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ reason: "r", value }) }], usage: { input_tokens: 1000, output_tokens: 100 } });
  const batch = (): object => ({ id: "msgbatch_1", type: "message_batch", processing_status: ended ? "ended" : "in_progress", results_url: `http://127.0.0.1:${api.port}/v1/messages/batches/msgbatch_1/results` });
  const api: { port?: number; stop(now: boolean): unknown } = Bun.serve({ port: 0, async fetch(req): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path.endsWith("/results")) return new Response(sent[0].requests.slice(0, 2).map((x: any) => JSON.stringify({ custom_id: x.custom_id, result: { type: "succeeded", message: message("yes") } })).join("\n") + `\n${JSON.stringify({ custom_id: "2", result: { type: "expired" } })}\n`, { headers: { "Content-Type": "application/x-jsonl" } });
    if (req.method === "POST") sent.push(await req.json());
    return Response.json(batch());
  } });
  const db = new Database(":memory:"), service = () => claude({ apiKey: "test", baseURL: `http://127.0.0.1:${api.port}`, maxRetries: 0 });
  const q: Question = { prompt: "Fix?", kind: "yesno", detail: "message", model: "anthropic:claude-haiku-5-5" }, subjects = repo.model.commits.map((c) => commitSubject(r.root, c, "message"));
  const a = new Asker(r.root, [local, service()], db);
  await expect(a.startBatch(q, subjects)).rejects.toThrow("hasn't been allowed");
  a.setAllowed("anthropic", true);
  await a.startBatch(q, subjects);
  expect(sent).toHaveLength(1);
  expect(sent[0].requests).toHaveLength(3);
  expect(sent[0].requests[0].custom_id).toMatch(/^[\w-]{1,64}$/);
  expect(sent[0].requests[0].params).toMatchObject({ model: "claude-haiku-5-5", output_config: { effort: "low" } });
  expect(a.status(q)).toMatchObject({ running: true, queued: 0, waiting: 3, error: null });
  await a.startBatch(q, subjects); // nothing left to send
  expect(sent).toHaveLength(1);
  ended = true;
  const b = new Asker(r.root, [local, service()], db);
  expect(b.status(q).waiting).toBe(3);
  await (b as any).collect();
  expect(b.status(q)).toMatchObject({ running: false, waiting: 0 });
  expect(b.answers(q).size).toBe(2); // the expired one can be asked again
  expect(b.status(q).spent).toBeCloseTo((2 * 150) / 1e6 / 2);
  api.stop(true);
});
