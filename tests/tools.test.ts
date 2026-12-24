import { Database } from "bun:sqlite";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Tool, defineTool } from "../src/core/api.ts";
import { SymbolCache } from "../src/core/cache.ts";
import { git } from "../src/core/git.ts";
import { indexRepo } from "../src/core/indexer.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { Ctx, Repo } from "../src/core/repo.ts";
import { ToolRunner, parseCsv, parseSarif, runTool, toolMetrics } from "../src/core/tools.ts";
import lizard from "../src/tools/lizard.ts";
import ruff from "../src/tools/ruff.ts";
import { lines, makeRepo } from "./helpers.ts";

// A stand-in linter: reports every line with TODO, one row per "function f(", and logs what it was given.
const dir = mkdtempSync(join(tmpdir(), "git-lantern-tooltest-")), script = join(dir, "lint.ts"), log = join(dir, "log.txt");
const source = `
import { appendFileSync, readFileSync } from "node:fs";
const files = process.argv.slice(2);
if (files[0] === "--version") { console.log("1.0"); process.exit(0); }
appendFileSync(${JSON.stringify(log)}, files.map((f) => process.cwd() + "|" + f + "\\n").join(""));
let found = 0;
for (const f of files) {
  const text = readFileSync(f, "utf8");
  if (text.includes("CRASH")) { console.error("Traceback\\nboom in " + f); process.exit(3); }
  text.split("\\n").forEach((l, i) => { if (l.includes("TODO")) { found++; console.log([f, i + 1, "T1", '"has ""TODO"", see ' + f + '"', l.length].join(",")); } });
}
process.exit(found ? 1 : 0);
`;
const fake = (over: Partial<Tool> = {}) => defineTool({
  id: "fake", name: "fake", install: "Try: nothing", extensions: ["py"], command: [process.execPath, script, "{files}"], version: [process.execPath, script, "--version"],
  read: { format: "csv", file: 0, line: 1, rule: 2, message: 3 },
  metrics: { todos: { name: "Todos", description: "" }, widest: { name: "Widest", description: "", value: 4, combine: "max" }, other: { name: "Other", description: "", rule: "^X" } }, ...over,
});
const asked = async () => ((await Bun.file(log).exists()) ? (await Bun.file(log).text()).trim().split("\n").filter(Boolean) : []);

let r: Awaited<ReturnType<typeof makeRepo>>, repo: Repo;
const DAY = 86_400_000, day = (n: number) => Date.UTC(2024, 0, 1 + n), all = { from: 0, to: 4e12 };
beforeAll(async () => {
  await Bun.write(script, source);
  r = await makeRepo();
  await r.commit("Ann", "1", { "a.py": lines("def f():", "    pass"), "sub/a.py": lines("x = 1 # TODO"), "notes.md": lines("TODO") });
  await r.commit("Bob", "2", { "a.py": lines("def f():", "    # TODO one", "    def inner():", "        pass # TODO longer line", "    return inner") });
  await r.commit("Ann", "3", { "a.py": lines("# TODO top", "def f():", "    # TODO one", "    def inner():", "        pass # TODO longer line", "    return inner") });
  repo = new Repo(await indexRepo(r.root), new SymbolCache(":memory:"));
  await repo.parseAll();
});
beforeEach(() => Bun.write(log, ""));
afterAll(() => { r.cleanup(); rmSync(dir, { recursive: true, force: true }); });

const runner = (tool: Tool, db = new Database(":memory:"), root = r.root) => (repo.tools = new ToolRunner(root, new Map([[tool.id, tool]]), db));
const settle = async (t: ToolRunner, ctx: Ctx, id = "fake") => { let j; do { await Bun.sleep(5); j = await t.job(ctx, [id], false); } while (j.running); return j; };
const value = (tool: Tool, key: string, ctx: Ctx, name: string) => toolMetrics(tool).find((m) => m.id === `${tool.id}-${key}`)!.compute(ctx.nodes().find((n) => n.label === name || n.name === name)!, ctx);

test("runs only when asked, first on what's shown, then on history, and never twice", async () => {
  const tool = fake(), db = new Database(":memory:"), t = runner(tool, db), ctx = new Ctx(repo, all);
  let j = await t.job(ctx, ["fake"], false);
  expect(j).toMatchObject({ running: false, canRun: true, action: undefined });
  expect(value(tool, "todos", ctx, "a.py")).toBeNull();
  expect(await asked()).toHaveLength(0);
  await t.run(ctx, ["fake"], false, true);
  j = await settle(t, ctx);
  expect(j).toMatchObject({ canRun: true, action: "Check all history" });
  expect(j.label).toContain("2 older versions");
  expect(await asked()).toHaveLength(2);
  expect(value(tool, "todos", ctx, "a.py")).toBe(3);
  const past = new Ctx(repo, { from: 0, to: day(2) + DAY / 2 });
  expect(value(tool, "todos", past, "a.py")).toBeNull();
  await t.run(ctx, ["fake"], false, true);
  j = await settle(t, ctx);
  expect(j).toMatchObject({ canRun: false, label: "" });
  expect(value(tool, "todos", past, "a.py")).toBe(2);
  expect(await asked()).toHaveLength(4);
  // A restart remembers; an upgrade doesn't.
  expect((await runner(tool, db).job(ctx, ["fake"], false)).canRun).toBe(false);
  expect((await runner(fake({ version: ["echo", "2.0"] }), db).job(ctx, ["fake"], false)).canRun).toBe(true);
});
test("keeps the tool outside the repository, and cleans up", async () => {
  const t = runner(fake()), ctx = new Ctx(repo, all);
  await t.run(ctx, ["fake"], false, true); await settle(t, ctx);
  for (const l of await asked()) {
    const [cwd, file] = l.split("|");
    expect(cwd.startsWith(r.root)).toBe(false);
    expect(file.startsWith(cwd)).toBe(true);
    expect(file).toMatch(/\/f\d+\/a\.py$/);
    expect(readdirSync(tmpdir())).not.toContain(cwd.split("/").pop()!);
  }
  expect(await git(r.root, ["status", "--porcelain"])).toBe("");
  const f = ctx.nodes().find((n) => n.name === "a.py")!;
  expect(t.readings("fake", f.state)![0].message).toMatch(/^has "TODO", see f\d+\/a\.py$/);
});
test("gives each finding to its innermost function", async () => {
  const tool = fake(), t = runner(tool), file = new Ctx(repo, all).nodes().find((n) => n.label === "a.py")!, ctx = new Ctx(repo, all, file.id);
  await t.run(ctx, ["fake"], false, true); await settle(t, ctx);
  expect(["f", "inner"].map((n) => value(tool, "todos", ctx, n))).toEqual([1, 1]);
  expect(value(tool, "widest", ctx, "f")).toBe("    # TODO one".length);
  expect(value(tool, "other", ctx, "f")).toBe(0);
  expect(value(tool, "widest", new Ctx(repo, all), "a.py")).toBe("        pass # TODO longer line".length);
});
test("one bad file doesn't spoil the rest", async () => {
  const b = await makeRepo();
  await b.commit("Ann", "1", Object.fromEntries([..."abcdefg"].map((c) => [`${c}.py`, lines(c === "d" ? "CRASH" : `x = "${c}" # TODO`)])));
  const own = new Repo(await indexRepo(b.root)), tool = fake(), t = (own.tools = new ToolRunner(b.root, new Map([["fake", tool]]), new Database(":memory:"))), ctx = new Ctx(own, all);
  await t.run(ctx, ["fake"], false, true);
  expect(await settle(t, ctx)).toMatchObject({ canRun: false, label: "fake: It couldn't read 1 file." });
  expect(value(tool, "todos", ctx, "g.py")).toBe(1);
  expect(value(tool, "todos", ctx, "d.py")).toBeNull();
  b.cleanup();
});
test("a broken tool is reported, and its files aren't written off", async () => {
  const t = runner(fake({ read: () => { throw new Error("not what I expected"); } })), ctx = new Ctx(repo, all);
  await t.run(ctx, ["fake"], false, true);
  expect(await settle(t, ctx)).toMatchObject({ canRun: true, label: "fake failed: not what I expected" });
});
test("says how to get a missing tool, and what it can't read", async () => {
  expect(await runner(fake({ command: ["no-such-program-here", "{files}"] })).job(new Ctx(repo, all), ["fake"], false)).toMatchObject({ canRun: false, label: "fake isn't installed. Try: nothing" });
  expect((await runner(fake({ extensions: ["rs"] })).job(new Ctx(repo, all), ["fake"], false)).label).toBe("fake can't read any of these files.");
  expect((await runner(fake({ version: ["false"] })).job(new Ctx(repo, all), ["fake"], false)).label).toContain("doesn't start");
});
test("stopping keeps what was finished", async () => {
  const slow = fake({ command: ["sleep", "30", "{files}"], version: ["echo", "1"] }), t = runner(slow), ctx = new Ctx(repo, all), began = performance.now();
  await t.run(ctx, ["fake"], false, true);
  expect((await t.job(ctx, ["fake"], false)).running).toBe(true);
  await t.run(ctx, ["fake"], false, false);
  expect(await t.job(ctx, ["fake"], false)).toMatchObject({ running: false, canRun: true });
  expect(performance.now() - began).toBeLessThan(5000);
});

test("lists findings with who wrote the line", async () => {
  const t = runner(fake()), { lenses, reader } = await loadRegistry(), lens = lenses.get("findings")!, ctx = new Ctx(repo, all);
  await t.run(ctx, ["fake"], false, true); await settle(t, ctx);
  const s = { tool: "", rule: "", fresh: false };
  const out: any = await lens.compute(ctx, s, reader);
  expect(out.note).toBe("4 found: 4 T1.");
  expect(out.rows.map((x: any) => [x.where, x.author, x.name])).toEqual([["a.py:1", "Ann", "a.py"], ["a.py:3", "Bob", "f"], ["a.py:5", "Bob", "inner"], ["sub/a.py:1", "Ann", "sub/a.py"]]);
  const fresh: any = await lens.compute(new Ctx(repo, { from: day(3), to: 4e12 }), { ...s, fresh: true }, reader);
  expect(fresh.rows.map((x: any) => x.where)).toEqual(["a.py:1"]);
  expect(((await lens.compute(ctx, { ...s, rule: "zzz" }, reader)) as any).rows).toHaveLength(0);
});

test("reads CSV and SARIF", () => {
  expect(parseCsv('a,"b ""c"", d",1\r\n\n"x\ny",,2')).toEqual([["a", 'b "c", d', "1"], ["x\ny", "", "2"]]);
  const at = (uri: string, region?: object) => [{ physicalLocation: { artifactLocation: { uri }, region } }];
  const found = parseSarif(JSON.stringify({ runs: [{ tool: { driver: { rules: [{ id: "R9" }] } }, results: [
    { ruleId: "A", message: { text: "m" }, locations: at("sp%20ace.py", { startLine: 3, endLine: 4 }) }, { ruleIndex: 0, message: {}, locations: at("b.py") },
    { ruleId: "hidden", locations: at("b.py"), suppressions: [{}] }, { ruleId: "nowhere", message: { text: "" } }] }] }));
  expect(found.map(({ file, line, end, rule }) => ({ file, line, end, rule }))).toEqual([{ file: "sp ace.py", line: 3, end: 4, rule: "A" }, { file: "b.py", line: 1, end: undefined, rule: "R9" }]);
  expect(() => parseSarif("{}")).toThrow("SARIF");
});

// The real programs, when they're installed.
const real = async (tool: Tool, files: Record<string, string>) => {
  const x = await makeRepo();
  try {
    await x.commit("Ann", "1", files);
    const batch = await Promise.all(Object.keys(files).map(async (f) => ({ key: f, blob: (await git(x.root, ["rev-parse", `HEAD:${f}`])).trim(), name: f })));
    return await runTool(x.root, tool, batch, AbortSignal.timeout(20_000));
  } finally { x.cleanup(); }
};
test.skipIf(!Bun.which("lizard"))("understands lizard", async () => {
  const out = await real(lizard, { "a.cpp": lines("struct V { int g(int a) { return a ? 1 : 0; } };", "long operator\"\"_km(unsigned long long x) { return x; }"), "none.c": lines("int x;") });
  expect(out.get("a.cpp")!.map((x) => [x.line, x.end, x.values])).toEqual([[1, 1, [2, 2, 1]], [2, 2, [1, 1, 1]]]);
  expect(out.get("none.c")).toEqual([]);
});
test.skipIf(!Bun.which("ruff"))("understands ruff, and its folder names don't cause findings", async () => {
  const out = await real(ruff, { "__init__.py": lines("X = 1"), "bad.py": lines("try:", "    pass", "except:", "    print(1)"), "old.py": lines('print "hi"'), "run.py": lines("#!/usr/bin/env python3", "import zlib", "import mine", "import abc", "print(zlib, mine, abc)") });
  expect(out.get("run.py")).toEqual([]);
  expect(out.get("__init__.py")).toEqual([]);
  expect(out.get("bad.py")!.map((x) => [x.rule, x.line])).toContainEqual(["E722", 3]);
  expect(out.get("old.py")!.map((x) => x.rule)).toContain("invalid-syntax");
});
