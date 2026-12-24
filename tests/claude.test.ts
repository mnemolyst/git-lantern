import { Database } from "bun:sqlite";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { indexRepo } from "../src/core/indexer.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { Ctx, Repo } from "../src/core/repo.ts";
import { Asker, type Question, commitSubject } from "../src/llm/asker.ts";
import { claude } from "../src/llm/claude.ts";
import type { Provider } from "../src/llm/provider.ts";
import { lines, makeRepo } from "./helpers.ts";

// A stand-in for the Claude API: checks what we send and plays back replies.
let handle: (body: any) => Response | Promise<Response>;
const sent: any[] = [];
const api = Bun.serve({ port: 0, fetch: async (req) => { const body = await req.json(); sent.push(body); return handle(body); } });
const reply = (text: string, over: object = {}) => Response.json({ id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: "end_turn", stop_sequence: null,
  content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text }], usage: { input_tokens: 1000, output_tokens: 100 }, ...over });
const failure = (status: number, type: string, message: string) => Response.json({ type: "error", error: { type, message } }, { status });
const provider = () => claude({ apiKey: "test", baseURL: `http://127.0.0.1:${api.port}`, maxRetries: 0 });
const local: Provider = { id: "local", destination: "this computer", models: async () => ["m"], ask: async () => ({ json: { reason: "", value: "no" } }) };

let r: Awaited<ReturnType<typeof makeRepo>>, repo: Repo;
beforeAll(async () => {
  r = await makeRepo();
  for (let i = 0; i < 6; i++) await r.commit("Ann", `change ${i}`, { "a.ts": lines(`export const a = ${i};`) });
  repo = new Repo(await indexRepo(r.root));
});
afterAll(() => { api.stop(true); r.cleanup(); });
beforeEach(() => { sent.length = 0; handle = () => reply('{"reason":"r","value":"yes"}'); });

const q: Question = { prompt: "Fix?", kind: "yesno", detail: "message", model: "anthropic:claude-haiku-5-5" };
const about = (x: Question) => repo.model.commits.map((c) => commitSubject(r.root, c, x.detail));
const settled = async (a: Asker) => { while (a.status(q).running) await Bun.sleep(2); };
const allowed = () => { const a = new Asker(r.root, [local, provider()], new Database(":memory:")); a.setAllowed("anthropic", true); return a; };
const ask = () => provider().ask("claude-haiku-5-5", "s", "p", { type: "object" }, AbortSignal.timeout(5000));

test("sends a request Haiku 5.5 accepts, and reads past the thinking", async () => {
  expect(await ask()).toEqual({ json: { reason: "r", value: "yes" }, cost: (1000 * 0.1 + 100 * 0.5) / 1e6 });
  expect(sent[0]).toMatchObject({ model: "claude-haiku-5-5", output_config: { effort: "low", format: { type: "json_schema" } } });
  expect(sent[0].max_tokens).toBeGreaterThanOrEqual(1024);
  for (const k of ["temperature", "top_p", "top_k", "thinking"]) expect(sent[0]).not.toHaveProperty(k);
});
test("sends score choices without unsupported schema keywords", async () => {
  const a = allowed(), s: Question = { ...q, kind: "score" };
  handle = () => reply('{"reason":"r","value":7}');
  a.start(s, about(s).slice(0, 1));
  while (a.status(s).running) await Bun.sleep(2);
  expect(JSON.stringify(sent[0])).not.toMatch(/minimum|maximum/);
  expect([...a.answers(s).values()]).toEqual([{ value: 7, reason: "r" }]);
});
test("handles refusals, cut-off answers and schema failures", async () => {
  handle = () => reply("", { stop_reason: "refusal", content: [] });
  expect((await ask()).problem).toContain("declined");
  handle = () => reply('{"rea', { stop_reason: "max_tokens" });
  expect((await ask()).problem).toContain("cut off");
  sent.length = 0;
  handle = () => (sent.length === 1 ? reply("{}", { stop_reason: "schema_enforcement_failed" }) : reply('{"reason":"r","value":"no"}'));
  const again = await ask();
  expect(again.json).toEqual({ reason: "r", value: "no" });
  expect(again.cost).toBeCloseTo((2 * 150) / 1e6);
});
test("explains failures in plain words", async () => {
  handle = () => failure(401, "authentication_error", "invalid x-api-key");
  await expect(ask()).rejects.toThrow("ant auth login");
  handle = () => failure(429, "rate_limit_error", "slow down");
  await expect(ask()).rejects.toThrow("press Run to carry on");
  handle = () => failure(400, "invalid_request_error", "Your credit balance is too low");
  await expect(ask()).rejects.toThrow("Your credit balance is too low");
});

test("sends nothing until this repository is allowed", async () => {
  const db = new Database(":memory:"), a = new Asker(r.root, [local, provider()], db);
  expect(() => a.start(q, about(q))).toThrow("hasn't been allowed");
  a.setAllowed("anthropic", true);
  expect(new Asker("/some/other/repo", [local, provider()], db).allowed(a.providers[1])).toBe(false);
  expect(new Asker(r.root, [local, provider()], db).allowed(a.providers[1])).toBe(true);
  a.setAllowed("anthropic", false);
  expect(() => a.start(q, about(q))).toThrow("hasn't been allowed");
  expect(sent).toHaveLength(0);
});
test("asks several at once, never more than the limit, and adds up the cost", async () => {
  let now = 0, most = 0;
  handle = async () => { most = Math.max(most, ++now); await Bun.sleep(15); now--; return reply('{"reason":"r","value":"yes"}'); };
  const a = allowed();
  a.start(q, about(q)); await settled(a);
  expect(most).toBe(4);
  expect(sent).toHaveLength(6);
  expect(a.status(q).spent).toBeCloseTo((6 * 150) / 1e6);
});
test("stopping keeps answers already paid for, and doesn't pay twice", async () => {
  handle = async () => { await Bun.sleep(30); return reply('{"reason":"r","value":"yes"}'); };
  const a = allowed();
  a.start(q, about(q));
  while (sent.length < 4) await Bun.sleep(1);
  a.stop(q);
  expect(a.status(q).running).toBe(false);
  a.start(q, about(q)); await settled(a);
  expect(sent).toHaveLength(6);
  expect(a.answers(q).size).toBe(6);
});
test("one bad key stops the job after the requests in flight", async () => {
  handle = () => failure(401, "authentication_error", "no");
  const a = allowed();
  a.start(q, about(q)); await settled(a);
  expect(sent.length).toBeLessThanOrEqual(4);
  expect(a.status(q).error).toContain("credentials");
  expect(a.answers(q).size).toBe(0);
});

test("the lens names Anthropic and a price, then asks permission; the default never picks Claude", async () => {
  const { lenses, reader } = await loadRegistry(), lens = lenses.get("ask")!;
  const s = Object.fromEntries(Object.entries(lens.settings!).map(([k, v]) => [k, v.default]));
  const down: Provider = { ...local, models: async () => { throw new Error("Ollama is down"); } };
  repo.ask = new Asker(r.root, [down, claude({ apiKey: "test" })], new Database(":memory:"));
  const ctx = new Ctx(repo, { from: 0, to: 4e12 });
  const plain: any = await lens.compute(ctx, s, reader);
  expect(plain.job).toMatchObject({ canRun: false, label: "Ollama is down" });
  expect(plain.job.allow).toBeUndefined();
  const picked: any = await lens.compute(ctx, { ...s, model: q.model }, reader);
  expect(picked.job).toMatchObject({ canRun: false, allow: "anthropic" });
  expect(picked.job.label).toMatch(/code changes from this repository to Anthropic: 6 commits, about less than \$0\.01|code changes from this repository to Anthropic: 6 commits, about \$/);
  repo.ask.setAllowed("anthropic", true);
  expect(((await lens.compute(ctx, { ...s, model: q.model }, reader)) as any).job.canRun).toBe(true);
  expect((await repo.ask.models()).map((m) => m.label)).toContain("Claude Haiku 5.5 (Anthropic)");
});
test("adds the cost column to answers saved by an earlier version", () => {
  const db = new Database(":memory:");
  db.run("CREATE TABLE answers (question TEXT, sha TEXT, value TEXT, reason TEXT, ms INTEGER, PRIMARY KEY (question, sha))");
  new Asker(r.root, [local], db);
  expect(new Asker(r.root, [local], db).status(q).spent).toBe(0);
});
