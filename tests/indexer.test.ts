import { afterAll, beforeAll, expect, test } from "bun:test";
import { unquote } from "../src/core/git.ts";
import { indexRepo } from "../src/core/indexer.ts";
import type { Model } from "../src/core/types.ts";
import { lines, makeRepo } from "./helpers.ts";

let r: Awaited<ReturnType<typeof makeRepo>>, m: Model;
const file = (path: string) => m.files.find((f) => f.states.at(-1)?.blob && f.states.at(-1)!.path === path)!;
const owners = (path: string) => { const s = file(path).states.at(-1)!, out: string[] = []; for (let i = 0; i < s.runs.length; i += 2) for (let k = 0; k < s.runs[i + 1]; k++) out.push(m.commits[s.runs[i]].sha); return out; };

beforeAll(async () => {
  r = await makeRepo();
  const body = Array.from({ length: 12 }, (_, i) => `line ${i}`);
  await r.commit("Ann", "start", { "a.txt": lines(...body), "gone.txt": lines("x"), "no-newline.txt": "one\ntwo", "a b \"é\".txt": lines("odd name") });
  await r.commit("Bob", "edit", { "a.txt": lines("top", ...body.slice(0, 5), "changed", ...body.slice(6)), "no-newline.txt": "one\ntwo\nthree" });
  await r.run(["checkout", "-q", "-b", "side"]);
  await r.commit("Cy", "side work", { "a.txt": lines("top", ...body.slice(0, 5), "changed", ...body.slice(6), "from side"), "side.txt": lines("s1", "s2") });
  await r.run(["checkout", "-q", "main"]);
  await r.commit("Ann", "main work", { "a.txt": lines("main top", "top", ...body.slice(0, 5), "changed", ...body.slice(6)) });
  await r.merge("Bob", "side");
  await r.commit("Bob", "rename and delete", { "gone.txt": null });
  await r.run(["mv", "a.txt", "moved.txt"]);
  await r.commit("Ann", "move");
  // Content that looks like diff syntax must not confuse the parser.
  await r.commit("Bob", "tricky", { "tricky.txt": lines("@@ -1 +1 @@", "diff --git a/x b/x", ":100644 100644 a b M\tx", "0123456789012345678901234567890123456789", "-- a", "++ b") });
  await r.commit("Cy", "tricky edit", { "tricky.txt": lines("@@ -1,9 +1,9 @@", "diff --git a/x b/x", "0123456789012345678901234567890123456789", "++ c") });
  m = await indexRepo(r.root);
});
afterAll(() => r.cleanup());

test("agrees with git blame on every line of every file", async () => {
  const live = m.files.filter((f) => f.states.at(-1)?.blob).map((f) => f.states.at(-1)!.path).sort();
  expect(live).toEqual(['a b "é".txt', "moved.txt", "no-newline.txt", "side.txt", "tricky.txt"].sort());
  for (const p of live) expect(owners(p)).toEqual(await r.blame(p));
});
test("credits merged work to its author, not the merger", () => {
  const side = m.commits.find((c) => c.subject === "side work")!;
  expect(owners("side.txt")).toEqual([side.sha, side.sha]);
  expect(m.authors[side.author].name).toBe("Cy");
  expect(m.commits.find((c) => c.merge)!.landed).toBe(side.landed);
});
test("follows a file through a rename", () => {
  const f = file("moved.txt");
  expect(f.states[0].path).toBe("a.txt");
  expect(f.edits.length).toBe(5);
});
test("records deletions and counts edits off the mainline", () => {
  const gone = m.files.find((f) => f.states[0]?.path === "gone.txt")!;
  expect(gone.states.at(-1)!.blob).toBe("");
  expect(gone.edits.at(-1)).toMatchObject({ added: 0, deleted: 1 });
  expect(m.mainline.length).toBe(m.commits.length - 1);
});
test("unquotes git paths", () => { expect(unquote('"a\\tb \\303\\251\\""')).toBe('a\tb é"'); expect(unquote("plain")).toBe("plain"); });
