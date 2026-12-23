import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "../src/core/git.ts";

/** A throwaway repository with controlled dates and authors. */
export async function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), "git-lantern-test-"));
  let day = 0;
  const run = async (args: string[], who = "Ann") => {
    const date = `2024-01-${String(1 + day).padStart(2, "0")}T12:00:00Z`;
    const p = Bun.spawn(["git", "-C", root, ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
      GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: `${who.toLowerCase()}@example.com`, GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: `${who.toLowerCase()}@example.com`, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
    const err = await new Response(p.stderr).text();
    if (await p.exited) throw new Error(`git ${args.join(" ")}: ${err}`);
  };
  await run(["init", "-q", "-b", "main"]);
  return {
    root, run,
    /** Write files (null deletes) and commit them, one day later than the last. */
    async commit(who: string, message: string, files: Record<string, string | null> = {}) {
      day++;
      for (const [path, text] of Object.entries(files)) {
        if (text === null) await run(["rm", "-q", "--", path]);
        else { await Bun.write(join(root, path), text); await run(["add", "--", path]); }
      }
      await run(["commit", "-q", "-m", message], who);
    },
    async merge(who: string, branch: string) { day++; await run(["merge", "-q", "--no-ff", "-m", `Merge ${branch}`, branch], who); },
    /** Who git itself says wrote each line. */
    async blame(path: string) { return (await git(root, ["blame", "-s", "-l", "--root", "HEAD", "--", path])).split("\n").filter(Boolean).map((l) => l.slice(0, 40)); },
    cleanup() { rmSync(root, { recursive: true, force: true }); },
  };
}
export const lines = (...l: string[]) => l.join("\n") + "\n";
