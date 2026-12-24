import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { indexRepo } from "../src/core/indexer.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { Ctx, Repo } from "../src/core/repo.ts";
import { Asker, type Question, commitSubject, describeCommit } from "../src/llm/asker.ts";
import { type Provider, ollama, ollamaUrl } from "../src/llm/provider.ts";
import { lines, makeRepo } from "./helpers.ts";

let r: Awaited<ReturnType<typeof makeRepo>>, repo: Repo;
beforeAll(async () => {
  r = await makeRepo();
  await r.commit("Ann", "Add parser", { "a.ts": lines("export const a = 1;"), "big.csv": lines(...Array(50).fill("SECRETDATA")) });
  await r.commit("Bob", "Fix crash\n\nLonger explanation", { "a.ts": lines("export const a = 2;"), "b.ts": lines(...Array(3000).fill("const filler = 0;")) });
  await r.commit("Ann", "Tidy", { "a.ts": lines("export const a = 3;") });
  repo = new Repo(await indexRepo(r.root));
});
afterAll(() => r.cleanup());

const q: Question = { prompt: "Is it a fix?", kind: "yesno", detail: "message", model: "m" };
function fake(reply: (prompt: string) => unknown = (p) => ({ reason: "r", value: p.includes("Fix") ? "yes" : "no" })) {
  const seen: string[] = [];
  const provider: Provider = { id: "fake", destination: "a test", models: async () => ["m"], ask: async (_m, _s, prompt) => { seen.push(prompt); return { json: reply(prompt) }; } };
  return { provider, seen };
}
const about = (x: Question) => repo.model.commits.map((c) => commitSubject(r.root, c, x.detail));
const settled = async (a: Asker, question = q) => { while (a.status(question).running) await Bun.sleep(2); };

test("asks each commit once and remembers across restarts", async () => {
  const db = new Database(":memory:"), one = fake(), a = new Asker(r.root, [one.provider], db);
  a.start(q, about(q)); await settled(a);
  expect(repo.model.commits.map((c) => a.answers(q).get(c.sha)!.value)).toEqual(["no", "yes", "no"]);
  const two = fake(), b = new Asker(r.root, [two.provider], db);
  expect(b.answers(q).size).toBe(3);
  expect(b.status(q).msEach).not.toBeNull();
  b.start(q, about(q)); await settled(b);
  expect(two.seen).toHaveLength(0);
  expect(b.answers({ ...q, prompt: "Something else?" }).size).toBe(0);
  expect(b.answers({ ...q, model: "other" }).size).toBe(0);
});
test("stopping keeps what was answered", async () => {
  const f = fake(), a: Asker = new Asker(r.root, [{ ...f.provider, ask: async (...x) => { a.stop(q); return f.provider.ask(...x); } }], new Database(":memory:"));
  a.start(q, about(q)); await settled(a); await Bun.sleep(30);
  expect(f.seen).toHaveLength(1);
  expect(a.status(q).running).toBe(false);
});
test("reports a failure and stops, and can be tried again", async () => {
  let broken = true;
  const f = fake(() => { if (broken) throw new Error("model fell over"); return { reason: "", value: "no" }; }), a = new Asker(r.root, [f.provider], new Database(":memory:"));
  a.start(q, about(q)); await settled(a);
  expect(a.status(q).error).toBe("model fell over");
  expect(a.answers(q).size).toBe(0);
  broken = false;
  a.start(q, about(q)); await settled(a);
  expect(a.status(q).error).toBeNull();
  expect(a.answers(q).size).toBe(3);
});
test("records unusable answers without inventing a value", async () => {
  const f = fake(() => ({ reason: "hm", value: 99 })), a = new Asker(r.root, [f.provider], new Database(":memory:")), s: Question = { ...q, kind: "score" };
  a.start(s, about(s).slice(0, 1)); await settled(a, s);
  expect([...a.answers(s).values()]).toEqual([{ value: null, reason: "hm" }]);
});

test("shows the model a trimmed diff, without data files", async () => {
  const [first, second] = repo.model.commits;
  const a = await describeCommit(r.root, first, "diff");
  expect(a).toContain("+export const a = 1;");
  expect(a).toContain("big.csv (+50 -0)");
  expect(a).not.toContain("SECRETDATA");
  const b = await describeCommit(r.root, second, "diff");
  expect(b.length).toBeLessThan(7000);
  expect(b).toContain("+export const a = 2;");
  expect(b).toContain("left out");
  expect(await describeCommit(r.root, second, "message")).toBe("Commit message:\nFix crash\n\nLonger explanation");
});

test("the lens only asks when told to, then shows and filters answers", async () => {
  const f = fake(), { lenses, reader } = await loadRegistry(), lens = lenses.get("ask")!;
  repo.ask = new Asker(r.root, [f.provider], new Database(":memory:"));
  const s = { ...Object.fromEntries(Object.entries(lens.settings!).map(([k, v]) => [k, v.default])), detail: "message" };
  const ctx = new Ctx(repo, { from: 0, to: 4e12 });
  let t: any = await lens.compute(ctx, s, reader);
  expect(f.seen).toHaveLength(0);
  expect(t.job).toMatchObject({ running: false, canRun: true });
  expect(t.job.label).toContain("3 of 3");
  await lens.run!(ctx, s, true);
  do { await Bun.sleep(3); t = await lens.compute(ctx, { ...s, only: "yes" }, reader); } while (t.job.running);
  expect(t.rows.map((x: any) => x.subject)).toEqual(["Fix crash"]);
  expect(t.note).toBe("2 no, 1 yes.");
  expect(t.job.canRun).toBe(false);
});

test("reads OLLAMA_HOST the way Ollama does", () => {
  expect(ollamaUrl("").href).toBe("http://127.0.0.1:11434/");
  expect(ollamaUrl("0.0.0.0").href).toBe("http://127.0.0.1:11434/");
  expect(ollamaUrl("box:9000").href).toBe("http://box:9000/");
  expect(ollamaUrl("https://box.example").href).toBe("https://box.example/");
  expect(ollama(ollamaUrl("box")).destination).toBe("box:11434");
  expect(ollama(ollamaUrl("0.0.0.0")).destination).toBe("this computer");
});
test("leaves out models that run in the cloud or can't answer", async () => {
  const s = Bun.serve({ port: 0, fetch: () => Response.json({ models: [{ name: "llama3.1:8b" }, { name: "starcoder2:3b" }, { name: "gpt-oss:120b-cloud" }, { name: "x", remote_host: "https://ollama.com" }, { name: "qwen2.5-coder:7b" }] }) });
  expect(await ollama(new URL(`http://127.0.0.1:${s.port}`)).models()).toEqual(["qwen2.5-coder:7b", "llama3.1:8b"]);
  s.stop(true);
  await expect(ollama(new URL("http://127.0.0.1:1")).models()).rejects.toThrow("Is it running?");
});
