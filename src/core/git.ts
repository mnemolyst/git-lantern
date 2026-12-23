/** Thin, read-only wrappers around the git CLI. */
const BASE = ["-c", "core.quotepath=false", "-c", "diff.algorithm=histogram"];

function spawn(root: string, args: string[], stdin?: string) {
  return Bun.spawn(["git", "-C", root, ...BASE, ...args], {
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
    stdout: "pipe", stderr: "pipe",
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
  });
}

export async function git(root: string, args: string[], stdin?: string): Promise<string> {
  const p = spawn(root, args, stdin);
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`git ${args[0]} failed: ${err.trim()}`);
  return out;
}

export async function* gitLines(root: string, args: string[], stdin?: string): AsyncGenerator<string> {
  const p = spawn(root, args, stdin);
  const stderr = new Response(p.stderr).text();
  const dec = new TextDecoder();
  let rest = "";
  for await (const chunk of p.stdout) {
    const parts = (rest + dec.decode(chunk, { stream: true })).split("\n");
    rest = parts.pop()!;
    yield* parts;
  }
  if (rest) yield rest;
  if ((await p.exited) !== 0) throw new Error(`git ${args[0]} failed: ${(await stderr).trim()}`);
}

/** Read many blobs in one process. Blobs over `maxBytes` should be filtered out by the caller. */
export async function readBlobs(root: string, shas: string[], each: (sha: string, text: string) => void | Promise<void>) {
  const BATCH = 100;
  for (let i = 0; i < shas.length; i += BATCH) {
    const p = spawn(root, ["cat-file", "--batch"], shas.slice(i, i + BATCH).join("\n") + "\n");
    const buf = new Uint8Array(await new Response(p.stdout).arrayBuffer());
    const dec = new TextDecoder();
    let at = 0;
    while (at < buf.length) {
      const nl = buf.indexOf(10, at);
      const [sha, type, size] = dec.decode(buf.subarray(at, nl)).split(" ");
      at = nl + 1;
      if (type === "missing" || size === undefined) continue;
      const n = Number(size);
      await each(sha, dec.decode(buf.subarray(at, at + n)));
      at += n + 1;
    }
  }
}

/** Undo git's C-style quoting of unusual paths. */
export function unquote(p: string): string {
  if (!p.startsWith('"')) return p;
  const bytes: number[] = [];
  const s = p.slice(1, -1);
  const esc: Record<string, number> = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, '"': 34, "\\": 92 };
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "\\") { bytes.push(...new TextEncoder().encode(s[i])); continue; }
    const oct = s.slice(i + 1, i + 4);
    if (/^[0-3][0-7]{2}$/.test(oct)) { bytes.push(parseInt(oct, 8)); i += 3; }
    else bytes.push(esc[s[++i]] ?? s.charCodeAt(i));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
