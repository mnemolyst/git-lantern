import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Found } from "../src/core/api.ts";
import { indexRepo } from "../src/core/indexer.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { Ctx, Repo } from "../src/core/repo.ts";
import type { Structure } from "../src/core/structure.ts";
import { lines, makeRepo } from "./helpers.ts";

let r: Awaited<ReturnType<typeof makeRepo>>, repo: Repo, fits: Structure, reg: Awaited<ReturnType<typeof loadRegistry>>;
beforeAll(async () => {
  r = await makeRepo();
  await r.commit("Ann", "start", {
    "srv.c": lines("typedef struct server { int state; } server;", "typedef struct obj { int refcount; } obj;", "typedef struct listIter { int n; } listIter;",
      "typedef struct kind { int (*hash)(int); void (*drop)(int); } kind;", "server srv;",
      "int h1(int x) { return x; }", "int h2(int x) { return x; }", "kind a = { h1, 0 };", "kind b = { h2, 0 };",
      "obj *createObj(void) { obj *o = zmalloc(sizeof(obj)); return o; }", "void incrRefCount(obj *o) { o->refcount++; }", "void decrRefCount(obj *o) { o->refcount--; }", "void freeObj(obj *o) { zfree(o); }",
      "int listNext(listIter *li) { return li->n++; }",
      ...[1, 2, 3, 4, 5, 6].map((i) => `void cmd${i}(void) { obj *o = createObj(); incrRefCount(o); decrRefCount(o); srv.state = ${i}; }`),
      `struct cmd table[] = { ${[1, 2, 3, 4, 5, 6].map((i) => `{ "c${i}", cmd${i} }`).join(", ")} };`, "void look(int i) { table[i].run(); }",
      "void onRead(int fd) { }", "void onWrite(int fd) { }", "void addEventHandler(int fd, void *f) { }", "void setup(void) { addEventHandler(1, onRead); addEventHandler(2, onWrite); }",
      "void step(void) { switch (srv.state) { case 1: break; case 2: break; case 3: break; } }"),
    "v.py": lines("class V:", "    def visit_a(self, n): pass", "    def visit_b(self, n): pass", "class QueryBuilder:", "    def with_a(self): return self", "    def with_b(self): return self", "    def build(self): return 1"),
    "w.ts": lines("export class Inner { read() { return 1; } size() { return 2; } }", "export class Outer { private i: Inner = new Inner(); read() { return this.i.read(); } size() { return this.i.size(); } }", "export function use(o: Outer) { return o; }"),
  });
  repo = new Repo(await indexRepo(r.root));
  await repo.parseAll();
  fits = (await repo.structure.wait(0))!;
  reg = await loadRegistry();
  repo.patterns = reg.patterns;
});
afterAll(() => r.cleanup());

const find = (id: string) => fits.found(reg.patterns.get(id)!), names = (f: Found | undefined, role: string) => f?.parts.filter((p) => p.role === role).map((p) => fits.names.get(p.id)!.name);
test("finds each pattern, with its roles", () => {
  expect(names(find("singleton").find((f) => f.name === "srv"), "Its type")).toEqual(["server"]);
  expect(names(find("factory")[0], "Makes it")).toEqual(["createObj"]);
  expect(names(find("factory")[0], "Takes it apart")).toEqual(["freeObj"]);
  expect(names(find("sharing")[0], "Takes hold")).toEqual(["incrRefCount"]);
  expect(names(find("sharing")[0], "Uses both")).toHaveLength(6);
  expect(names(find("strategy").find((f) => f.name === "kind"), "Variant")).toEqual(["a", "b"]);
  expect(names(find("dispatch")[0], "Handler")).toHaveLength(6);
  expect(names(find("dispatch")[0], "Looks things up in it")).toEqual(["look"]);
  expect(names(find("observer")[0], "Gets called back")).toEqual(["onRead", "onWrite"]);
  expect(names(find("iterator")[0], "Moves along")).toEqual(["listNext"]);
  expect(find("states")[0].name).toBe("state");
  expect(names(find("visitor")[0], "Handles one kind of thing")).toEqual(["V::visit_a", "V::visit_b"]);
  expect(names(find("builder")[0], "Step")).toEqual(["QueryBuilder::with_a", "QueryBuilder::with_b"]);
  expect(find("wrapper")[0].name).toBe("Outer around Inner");
});

const all = { from: Date.UTC(2024, 0, 1), to: Date.UTC(2024, 1, 1) };
const run = (scope: string, settings = {}) => { const l = reg.lenses.get("patterns")!; return l.compute(new Ctx(repo, all, scope), { ...Object.fromEntries(Object.entries(l.settings!).map(([k, v]) => [k, v.default])), ...settings }, reg.reader) as any; };
test("a pattern can be the focus of every lens", async () => {
  const row = (await run("repo")).rows.find((x: any) => x.kind === "Factory"), ctx = new Ctx(repo, all, row.id);
  expect(ctx.scope).toMatchObject({ kind: "pattern", label: "Factory: obj" });
  expect(ctx.nodes().map((n) => n.name).sort()).toEqual(["cmd1", "cmd2", "cmd3", "cmd4", "cmd5", "cmd6", "createObj", "freeObj", "obj"]);
  const g = await run(row.id);
  expect(g.nodes.find((n: any) => n.name === "createObj").group).toBe("Makes it");
  expect(g.nodes.filter((n: any) => n.group === "Another pattern").map((n: any) => n.name)).toContain("Counted sharing: obj");
  for (const l of reg.lenses.values()) if (!l.run) expect(JSON.stringify(await l.compute(ctx, Object.fromEntries(Object.entries(l.settings ?? {}).map(([k, v]) => [k, v.default])), reg.reader))).not.toContain("undefined");
});
test("a function lists the patterns it takes part in", async () => {
  const id = [...fits.names.keys()].find((k) => k.endsWith(":cmd1"))!;
  expect((await run(id)).rows.map((x: any) => x.kind).sort()).toEqual(["Counted sharing", "Factory", "Single shared instance", "Table of handlers"]);
});
