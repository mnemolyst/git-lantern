import { afterAll, beforeAll, expect, test } from "bun:test";
import { SymbolCache } from "../src/core/cache.ts";
import { indexRepo } from "../src/core/indexer.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { Ctx, Repo } from "../src/core/repo.ts";
import { type Structure, todosIn } from "../src/core/structure.ts";
import { doubt } from "../src/lenses/mismatch.ts";
import { soundsLikeFix } from "../src/metrics/git.ts";
import { lines, makeRepo } from "./helpers.ts";

let r: Awaited<ReturnType<typeof makeRepo>>, repo: Repo, fits: Structure, reg: Awaited<ReturnType<typeof loadRegistry>>;
const all = { from: Date.UTC(2024, 0, 1), to: Date.UTC(2024, 1, 1) };
beforeAll(async () => {
  r = await makeRepo();
  const c = lines(`#include "obj.h"`, "robj shared;", "static int count = 0;", "static struct cmd table[] = { {1, getCmd} };",
    "robj *make(int n) { robj *o = zmalloc(sizeof(*o)); o->n = n; count++; return o; }",
    "void getCmd(client *c) { int count = 1; count++; /* TODO: check c */ shared.n = make(2)->n; }",
    "int main(void) { onEvent(getCmd); return count; }", "int constructor(void) { return toString(); }");
  await r.commit("Ann", "start", {
    "src/a.c": c, "include/obj.h": lines("typedef struct redisObject { int n; } robj;", "typedef struct client { robj *arg; } client;", "extern robj shared;"),
    "py/base.py": lines("CACHE = {}", "class Base:", "    pass"),
    "py/main.py": lines("from .base import Base, CACHE", "class Child(Base):", "    def run(self, other: Base) -> Base:", "        CACHE['x'] = 1", "        return Base()"),
    "ts/state.ts": lines("export interface Shape { n: number }", "export const state = { n: 0 };", "export function draw(s: Shape) { return s.n; }"),
    "ts/main.ts": lines(`import { draw, state } from "./state";`, "export function go(draw2: () => void) { state.n = 1; draw({ n: 2 }); later(draw); }", "function later(f: unknown) { return f; }"),
    "README.md": lines("hello"),
  });
  for (let i = 0; i < 3; i++) await r.commit("Bob", "Fix it", { "src/a.c": c + lines(`int extra${i};`), "ts/state.ts": lines("export interface Shape { n: number }", "export const state = { n: 0 };", "export function draw(s: Shape) { return s.n; }", `// ${i}`), "ts/main.ts": lines(`import { draw, state } from "./state";`, `export function go() { state.n = ${i}; draw({ n: 2 }); }`) });
  repo = new Repo(await indexRepo(r.root), new SymbolCache(":memory:"));
  await repo.parseAll();
  fits = (await repo.structure.wait(0))!;
  await repo.structure.wait(3);
  reg = await loadRegistry();
});
afterAll(() => r.cleanup());

const has = (from: string, kind: string, to: string) => fits.links.some((l) => l.kind === kind && fits.names.get(l.from)!.name === from && fits.names.get(l.to)!.name === to);
test("reads C: calls, objects through their typedefs, globals and callbacks", () => {
  expect(has("getCmd", "calls", "make")).toBe(true);
  expect(has("make", "creates", "redisObject")).toBe(true);
  expect(has("make", "gives", "redisObject")).toBe(true);
  expect(has("client", "holds", "redisObject")).toBe(true);
  expect(has("getCmd", "takes", "client")).toBe(true);
  expect(has("getCmd", "writes", "shared")).toBe(true);
  expect(has("make", "writes", "count")).toBe(true);
  expect(has("main", "reads", "count")).toBe(true);
  expect(has("getCmd", "writes", "count")).toBe(false); // a local with the same name
  expect(has("main", "passes", "getCmd")).toBe(true);
  expect(has("table", "lists", "getCmd")).toBe(true);
  expect(has("a.c", "imports", "obj.h")).toBe(true);
});
test("reads Python and TypeScript", () => {
  expect(has("Child", "extends", "Base")).toBe(true);
  expect(has("Child::run", "takes", "Base")).toBe(true);
  expect(has("Child::run", "gives", "Base")).toBe(true);
  expect(has("Child::run", "creates", "Base")).toBe(true);
  expect(has("Child::run", "writes", "CACHE")).toBe(true);
  expect(has("main.py", "imports", "base.py")).toBe(true);
  expect(has("go", "calls", "draw")).toBe(true);
  expect(has("go", "passes", "draw")).toBe(true);
  expect(has("go", "writes", "state")).toBe(true);
  expect(has("draw", "takes", "Shape")).toBe(true);
  expect(has("main.ts", "imports", "state.ts")).toBe(true);
});
test("finds notes to self, and not names that look like them", () => {
  expect(todosIn("x(); // TODO(ann): later */\nTODO_LIST = 1\n# FIXME\n")).toEqual([{ line: 1, tag: "TODO", text: "ann): later" }, { line: 3, tag: "FIXME", text: "" }]);
});

const run = (id: string, scope = "repo", settings = {}) => { const l = reg.lenses.get(id)!; return l.compute(new Ctx(repo, all, scope), { ...Object.fromEntries(Object.entries(l.settings ?? {}).map(([k, v]) => [k, v.default])), ...settings }, reg.reader) as any; };
const fid = (p: string) => repo.snapshot(3).find((s) => s.state.path === p)!.fid;
test("draws folders first, then files, then functions", async () => {
  const top = await run("fits");
  expect(top.links.map((l: any) => [l.source, l.target])).toEqual([["d:src", "d:include"]]);
  const near = await run("fits", `f${fid("src/a.c")}:make`);
  expect(near.nodes.map((n: any) => n.name).sort()).toEqual(["count", "getCmd", "make", "redisObject"]);
});
test("shows where an object is made and used", async () => {
  expect((await run("objects")).rows.find((x: any) => x.name === "redisObject")).toMatchObject({ creates: 2, gives: 1, holds: 1 });
  const g = await run("objects", `f${fid("include/obj.h")}:redisObject`);
  expect(g.nodes.find((n: any) => n.name === "make").group).toBe("Creates it");
});
test("hidden coupling leaves out pairs the code explains", async () => {
  const pairs = (g: any) => g.links.map((l: any) => [l.source, l.target].map((id) => g.nodes.find((n: any) => n.id === id).name).sort().join("+")).sort();
  expect(pairs(await run("coupling"))).toEqual(["a.c+main.ts", "a.c+state.ts", "main.ts+state.ts"]);
  expect(pairs(await run("coupling", "repo", { explained: "hidden" }))).toEqual(["a.c+main.ts", "a.c+state.ts"]);
});
test("suggests a reading order", async () => {
  const rows = (await run("reading")).rows.map((x: any) => x.name);
  expect(rows[0]).toBe("README.md");
  expect(rows).toContain("ts/state.ts");
});
test("says why a message doesn't fit", () => {
  const f = (path: string, added: number, deleted = 0) => ({ path, added, deleted }), names = new Set(["b.c"]);
  expect(doubt("Fix typo", [f("a.c", 300)], names)).toContain("Says “typo”");
  expect(doubt("Fix typo", [f("a.c", 1, 1)], names)).toBeNull();
  expect(doubt("docs: explain", [f("README.md", 900)], names)).toBeNull();
  expect(doubt("update", [f("a.c", 300)], names)).toContain("almost nothing");
  expect(doubt("Speed up b.c", [f("a.c", 3)], names)).toContain("doesn't change it");
  expect(doubt("Refactor parser", [f("a.c", 500, 10)], names)).toContain("adds 500");
  expect(doubt("Add the new cluster bus with failover", [f("a.c", 5000)], names)).toBeNull();
});
test("tells fixes from other work", () => { expect(["Fix crash in loader", "fixes #12", "Fix typo in README", "Add prefix option", "Avoid memory leak"].map(soundsLikeFix)).toEqual([true, true, false, false, true]); });
test("grows a tree from folders down to statements", async () => {
  const names = (x: any) => x.nodes.map((n: any) => n.name), top = await run("branches");
  expect(names(top).slice(0, 3)).toEqual([expect.any(String), "include/", "obj.h"]);
  expect(top.nodes.every((n: any, i: number) => n.parent < i)).toBe(true);
  expect((await run("branches", "repo", { depth: 1 })).nodes.every((n: any) => n.parent <= 0)).toBe(true);
  const fn = await run("branches", `f${fid("src/a.c")}:getCmd`);
  expect(fn.nodes[0]).toMatchObject({ name: "getCmd", kind: "Function", parent: -1 });
  expect(fn.nodes.find((n: any) => n.name === "make(2)")).toMatchObject({ kind: "Call" });
  expect(names(fn)).not.toContain("client *c");
  expect(names(await run("branches", `f${fid("src/a.c")}:getCmd`, { detail: "blocks" }))).toEqual(["getCmd"]);
});
