import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "../src/core/git.ts";
import { lines, makeRepo } from "./helpers.ts";

const cache = mkdtempSync(join(tmpdir(), "git-lantern-cache-"));
process.env.XDG_CACHE_HOME = cache; // must be set before the server module loads
const { serve } = await import("../src/server/server.ts");
let r: Awaited<ReturnType<typeof makeRepo>>, s: Awaited<ReturnType<typeof serve>>, base: string;

beforeAll(async () => {
  r = await makeRepo();
  await r.commit("Ann", "1", { "a.py": lines("def f():", "  pass") });
  s = await serve(r.root, (await git(r.root, ["rev-parse", "HEAD"])).trim(), 0);
  base = `http://127.0.0.1:${s.port}`;
  while (!((await (await fetch(`${base}/api/status`)).json()) as any).symbols) await Bun.sleep(20);
});
afterAll(() => { s.stop(true); r.cleanup(); rmSync(cache, { recursive: true, force: true }); });

const q = { window: { from: 0, to: 4e12 }, scope: "repo" };
const lens = (headers: Record<string, string>, id = "map") => fetch(`${base}/api/lens/${id}`, { method: "POST", headers, body: JSON.stringify(q) });
const type = { "Content-Type": "application/json" };

test("serves lenses to this page", async () => { const x = await lens(type); expect(x.status).toBe(200); expect(((await x.json()) as any).items[0].name).toBe("a.py"); });
test("refuses other websites, rebound hostnames and form posts", async () => {
  expect((await lens({ ...type, Origin: "http://evil.example" })).status).toBe(403);
  expect((await lens({ ...type, Host: "evil.example" })).status).toBe(403);
  expect((await lens({ "Content-Type": "text/plain" })).status).toBe(415);
});
test("explains an unknown lens", async () => { const x = await lens(type, "nope"); expect(x.status).toBe(500); expect(((await x.json()) as any).error).toContain("nope"); });
test("leaves the repository untouched", async () => { expect(await git(r.root, ["status", "--porcelain"])).toBe(""); });
