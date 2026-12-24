import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { SymbolCache } from "../src/core/cache.ts";
import { indexRepo } from "../src/core/indexer.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { Ctx, type Granularity, Repo, pathFilter } from "../src/core/repo.ts";
import { parseSymbols } from "../src/core/symbols.ts";
import { languageOf } from "../src/languages/index.ts";
import { pearson, ranks } from "../src/lenses/correlate.ts";
import { Asker } from "../src/llm/asker.ts";
import { lines, makeRepo } from "./helpers.ts";

let r: Awaited<ReturnType<typeof makeRepo>>, repo: Repo, reg: Awaited<ReturnType<typeof loadRegistry>>;
const DAY = 86_400_000, day = (n: number) => Date.UTC(2024, 0, 1 + n);
const all = { from: day(0), to: day(30) };
const cpp = (...body: string[]) => lines("struct Foo {", "  void grow();", "};", "void Foo::grow() {", ...body, "}", "int still(int a, int b) { return a && b ? 1 : 0; }");

beforeAll(async () => {
  r = await makeRepo();
  await r.commit("Ann", "1", { "src/foo.cpp": cpp("  a();"), "README.md": lines("hi") });
  await r.commit("Bob", "2", { "src/foo.cpp": cpp("  a();", "  if (x) b();"), "README.md": lines("hi", "there") });
  await r.commit("Bob", "3", { "src/foo.cpp": cpp("  a();", "  if (x) b();", "  if (y) c();", "  d();"), "README.md": lines("hi", "there", "you") });
  await r.commit("Ann", "4", { "src/foo.cpp": cpp("  a();", "  if (x) b();", "  if (y) c();", "  if (z) d();", "  e();"), "README.md": lines("hey") });
  repo = new Repo(await indexRepo(r.root), new SymbolCache(":memory:"));
  await repo.parseAll();
  reg = await loadRegistry();
  for (let pos = -1; pos < 4; pos++) expect((await repo.structure.wait(pos))!.pos).toBe(pos);
  repo.ask = new Asker(r.root, [{ id: "fake", destination: "a test", models: async () => ["m"], ask: async () => ({}) }], new Database(":memory:"));
});
afterAll(() => r.cleanup());

const fid = () => repo.snapshot(3).find((s) => s.state.path === "src/foo.cpp")!.fid;
const metric = (id: string, scope: string, name: string, w = all, change = false) => { const c = new Ctx(repo, w, scope), n = c.nodes().filter((x) => x.name === name); return reg.reader.read(id, n, c, change)[0]; };

test("finds functions, classes, branches and parameters", () => {
  const syms = repo.symbols(repo.stateAt(fid(), 3)!);
  expect(syms.map((s) => [s.name, s.kind, s.branches, s.complexity, s.params])).toEqual([["Foo", "class", 0, 1, 0], ["Foo::grow", "function", 3, 4, 0], ["still", "function", 1, 3, 2]]);
});
test.each([
  ["a.py", "class A:\n  def f(self, x):\n    return 1 if x else 2\n", ["A", "A::f"]],
  ["a.ts", "class A { m() {} }\nconst f = (x: number) => x;\nfunction g() {}\n", ["A", "A::m", "f", "g"]],
  ["a.jsx", "export const C = () => <b/>;\n", ["C"]],
  ["a.c", "static int *f(void) { return 0; }\nstruct S { int a; };\n", ["f", "S"]],
  ["a.hpp", "namespace n { class K { int g() const { return 1; } ~K() {} }; }\n", ["K", "K::g", "K::~K"]],
])("reads %s", async (path, text, names) => { expect((await parseSymbols(text, languageOf(path)!)).map((s) => s.name)).toEqual(names); });

test("measures files and functions with the same metrics", () => {
  const f = `f${fid()}`;
  expect(metric("lines", f, "Foo::grow")).toBe(7);
  expect(metric("commits", "repo", "foo.cpp")).toBe(4);
  expect(metric("commits", f, "still")).toBe(1);
  expect(metric("commits", f, "Foo::grow")).toBe(4);
  expect(metric("contributors", "repo", "README.md")).toBe(2);
  expect(metric("top-author", "repo", "README.md")).toBe("Ann");
});
test("activity counts only what's inside the window; state is taken at its end", () => {
  const w = { from: day(2), to: day(3) + DAY / 2 };
  expect(metric("commits", "repo", "foo.cpp", w)).toBe(2);
  expect(metric("lines", "repo", "README.md", w)).toBe(3);
});
test("change compares with the window's start, or with the window before", () => {
  const w = { from: day(3), to: day(4) + DAY / 2 };
  expect(metric("lines", "repo", "README.md", w, true)).toBe(-1); // 2 lines before, 1 after
  expect(metric("commits", "repo", "foo.cpp", { from: day(1), to: day(4) + DAY }, true)).toBe(4);
});
test("focusing one function shows its neighbours", () => { expect(new Ctx(repo, all, `f${fid()}:still`).nodes().map((n) => n.name)).toEqual(["Foo::grow", "still"]); });

test("spots functions that only grow", async () => {
  const t: any = await reg.lenses.get("ratchets")!.compute(new Ctx(repo, all), { sort: "grew", edits: 2 }, reg.reader);
  expect(t.rows).toHaveLength(1);
  expect(t.rows[0]).toMatchObject({ name: "Foo::grow", net: 4, grew: "3 of 3", cases: 3 });
});
test("couples files that change together", async () => {
  const g: any = await reg.lenses.get("coupling")!.compute(new Ctx(repo, all), { together: 3, strength: 40, sweep: 30 }, reg.reader);
  expect(g.links).toHaveLength(1);
  expect(g.links[0].weight).toBe(4);
});

test("every lens and preset runs at every scope, detail and window", async () => {
  const windows = [all, { from: day(0), to: day(0) }, { from: day(2), to: day(2) }];
  const scopes = ["repo", "d:src", `f${fid()}`, `f${fid()}:Foo`, `f${fid()}:still`, "f999", "d:nowhere"];
  for (const lens of reg.lenses.values()) for (const preset of [{}, ...(lens.presets ?? []).map((p) => p.settings)]) {
    const s = { ...Object.fromEntries(Object.entries(lens.settings ?? {}).map(([k, v]) => [k, v.default])), ...preset };
    for (const w of windows) for (const scope of scopes) for (const g of ["auto", "file", "class", "function"] as Granularity[]) {
      const out = await lens.compute(new Ctx(repo, w, scope, g), s, reg.reader);
      expect([lens.shape].flat()).toContain(out.shape);
      expect(JSON.stringify(out)).not.toContain("undefined");
    }
  }
});
test("every metric runs on files and functions", () => {
  for (const id of reg.metrics.keys()) for (const g of ["file", "function"] as const) { const c = new Ctx(repo, all, "repo", g); for (const v of reg.reader.read(id, c.nodes(), c)) expect(typeof v === "number" ? Number.isFinite(v) : v === null || typeof v === "string").toBe(true); }
});

test("path filter", () => {
  const f = pathFilter("src !*.obj !lib/**");
  expect(["src/a.c", "x/src/b", "src/a.obj", "lib/src/a", "doc"].map(f)).toEqual([true, true, false, false, false]);
  expect(pathFilter("")("anything")).toBe(true);
});
test("rank correlation", () => {
  expect(ranks([5, 1, 5])).toEqual([1.5, 0, 1.5]);
  expect(pearson(ranks([1, 2, 3]), ranks([10, 200, 3000]))).toBeCloseTo(1);
  expect(pearson([1, 1], [1, 2])).toBe(0);
});

test("function histories pick up versions that are parsed later, and are kept in between", async () => {
  const fresh = new Repo(repo.model), all = (repo as any).syms as Map<string, any>, some = (fresh as any).syms as Map<string, any>;
  const f = repo.model.files.find((f) => f.states.filter((s) => all.get(s.blob)?.length).length > 1)!;
  const blobs = [...new Set(f.states.map((s) => s.blob).filter((b) => all.has(b)))];
  some.set(blobs[0], all.get(blobs[0]));
  const early = fresh.symbolHistory(f.id);
  some.set("a version of some other file", []);
  expect(fresh.symbolHistory(f.id)).toBe(early);
  for (const b of blobs) some.set(b, all.get(b));
  expect(fresh.symbolHistory(f.id)).toEqual(repo.symbolHistory(f.id));
  expect(fresh.symbolHistory(f.id)).not.toBe(early);
});
