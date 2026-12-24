#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { git } from "./core/git.ts";
import { serve } from "./server/server.ts";

const HELP = `git-lantern [path]   Explore how a codebase grew.

  path              A folder inside a git repository (default: here)
  -p, --port <n>    Port to use (default: 4711, or the next free one)
  --no-open         Don't open the browser
  -h, --help        Show this`;

let args;
try {
  args = parseArgs({ allowPositionals: true, options: { port: { type: "string", short: "p" }, "no-open": { type: "boolean" }, help: { type: "boolean", short: "h" } } });
} catch (e) { console.error(`${(e as Error).message}\n\n${HELP}`); process.exit(2); }
if (args.values.help) { console.log(HELP); process.exit(0); }

const where = resolve(args.positionals[0] ?? ".");
let root: string, head: string;
try { root = (await git(where, ["rev-parse", "--show-toplevel"])).trim(); }
catch { console.error(`${where} isn't inside a git repository.`); process.exit(1); }
try { head = (await git(root, ["rev-parse", "--verify", "HEAD"])).trim(); }
catch { console.error(`${root} has no commits yet.`); process.exit(1); }

const wanted = args.values.port ? Number(args.values.port) : undefined;
if (wanted !== undefined && !(Number.isInteger(wanted) && wanted >= 0 && wanted < 65536)) { console.error(`"${args.values.port}" isn't a port number.`); process.exit(2); }
let server: Awaited<ReturnType<typeof serve>> | undefined;
for (let p = wanted ?? 4711; !server; p++) {
  try { server = await serve(root, head, p, (s) => console.log(`  ${s}`)); }
  catch (e: any) { if (e.code !== "EADDRINUSE" || wanted !== undefined || p > 4730) { console.error(e.message); process.exit(1); } }
}
// Exit properly, so temporary files are cleaned up.
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => process.exit(0));
const url = `http://localhost:${server.port}`;
console.log(`git-lantern: ${root}\n  ${url}   (Ctrl+C to stop)`);
if (!args.values["no-open"]) {
  const cmd = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["cmd", "/c", "start", url] : ["xdg-open", url];
  try { Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore" }); } catch { /* the address is printed above */ }
}
