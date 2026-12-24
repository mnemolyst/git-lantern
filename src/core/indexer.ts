import { basename } from "node:path";
import { git, gitLines, unquote } from "./git.ts";
import type { Commit, FileHistory, Model } from "./types.ts";

export const MODEL_VERSION = 2;

interface Hunk { oldStart: number; oldCount: number; newStart: number; newCount: number }
interface FileDiff { status: string; oldPath: string; newPath: string; mode: string; blob: string; hunks: Hunk[] }
/** A file in the tree of some commit, with the commit that wrote each of its lines. */
interface Live { fid: number; lines: Int32Array }

/**
 * Replays every commit once, oldest first, tracking who wrote each line.
 *
 * This is `git blame` run forwards: instead of asking about one version of one
 * file, it leaves behind the answer for every version on the mainline. Merges
 * take each line from whichever parent already had it, so merged work is
 * credited to its author and not to whoever pressed the merge button.
 *
 * Given an earlier model, only the commits since then are read. If history was
 * rewritten or the new commits can't simply be added on, it starts again.
 */
export async function indexRepo(root: string, progress: (done: number, total: number) => void = () => {}, old?: Model): Promise<Model> {
  const head = (await git(root, ["rev-parse", "HEAD"])).trim();
  const shallow = (await git(root, ["rev-parse", "--is-shallow-repository"])).trim() === "true";
  if (old) return (await addTo(old, root, head, shallow, progress)) ?? replay(root, head, shallow, progress);
  return replay(root, head, shallow, progress);
}

/** Continue from an earlier model, or return null if that isn't possible. */
async function addTo(old: Model, root: string, head: string, shallow: boolean, progress: (done: number, total: number) => void): Promise<Model | null> {
  if (old.version !== MODEL_VERSION || old.root !== root || old.shallow !== shallow) return null;
  const range = `${old.head}..${head}`;
  // The old mainline must still be the start of the new one, or every position in it would shift.
  const line = await git(root, ["rev-list", "--first-parent", "--parents", range]).catch(() => null);
  if (line === null) return null;
  const last = line.trim().split("\n").pop()!;
  if (head !== old.head && last.split(" ")[1] !== old.head) return null;
  // A changed .mailmap renames people throughout history.
  if (await git(root, ["diff", "--name-only", range, "--", ".mailmap"])) return null;
  // Each new commit builds on trees we have to know: new ones, or any on the old mainline.
  const known = new Map(old.mainline.map((c, pos) => [old.commits[c].sha, pos]));
  const fresh = (await git(root, ["rev-list", "--parents", range])).split("\n").filter(Boolean).map((l) => l.split(" "));
  const added = new Set(fresh.map((f) => f[0]));
  const from = new Set<number>();
  for (const [, ...ps] of fresh) for (const p of ps) {
    if (added.has(p)) continue;
    const pos = known.get(p);
    if (pos === undefined) return null;
    from.add(pos);
  }
  return replay(root, head, shallow, progress, { old, from, range });
}

async function replay(root: string, head: string, shallow: boolean, progress: (done: number, total: number) => void, onto?: { old: Model; from: Set<number>; range: string }): Promise<Model> {
  const old = onto?.old;
  const commits: Commit[] = old ? [...old.commits] : [];
  const start = commits.length;
  const parents: number[][] = commits.map(() => []);
  const bySha = new Map<string, number>(commits.map((c) => [c.sha, c.id]));
  const people = new People(old?.authors, old?.people);
  const log = await git(root, ["log", "--topo-order", "--reverse", "--format=%H%x00%P%x00%aN%x00%aE%x00%ct%x00%s", onto?.range ?? head]);
  for (const line of log.split("\n")) {
    if (!line) continue;
    const [sha, ps, name, email, time, subject] = line.split("\0");
    const id = commits.length;
    bySha.set(sha, id);
    const pp = ps.split(" ").filter(Boolean).map((p) => bySha.get(p)!).filter((p) => p !== undefined);
    parents.push(pp);
    commits.push({ id, sha, author: people.id(name, email), time: Number(time) * 1000, subject, merge: pp.length > 1, landed: -1 });
  }

  const added: number[] = [];
  for (let c: number | undefined = commits.length - 1; c !== undefined && c >= start; c = parents[c][0]) added.push(c);
  const mainline = [...(old?.mainline ?? []), ...added.reverse()];
  const posTime: number[] = [...(old?.posTime ?? [])];
  mainline.forEach((c, pos) => {
    if (pos < posTime.length) return;
    posTime.push(Math.max(commits[c].time, posTime[pos - 1] ?? 0));
    const stack = [c];
    while (stack.length) {
      const x = stack.pop()!;
      if (commits[x].landed >= 0) continue;
      commits[x].landed = pos;
      stack.push(...parents[x]);
    }
  });
  const posOf = new Map(mainline.map((c, pos) => [c, pos]));

  // One diff per (commit, parent) pair, in an order we control.
  const pairs: [number, number][] = commits.slice(start).flatMap((c) =>
    parents[c.id].length ? parents[c.id].map((p) => [c.id, p] as [number, number]) : [[c.id, -1] as [number, number]]);
  const stdin = pairs.map(([c, p]) => commits[c].sha + (p >= 0 ? " " + commits[p].sha : "")).join("\n") + "\n";
  const diffs = !pairs.length ? readDiffs(nothing()) : readDiffs(gitLines(root, ["diff-tree", "--stdin", "--always", "--root", "-r", "--raw", "-p", "-U0", "-M",
    "--no-abbrev", "--no-ext-diff", "--no-textconv", "--no-color"], stdin));

  const files: FileHistory[] = old ? old.files.map((f) => ({ id: f.id, states: [...f.states], edits: [...f.edits] })) : [];
  const alias = new Map<number, number>();
  const canon = (f: number) => { while (alias.has(f)) f = alias.get(f)!; return f; };
  const trees = new Map<number, Map<string, Live>>();
  const pending = new Map<number, number>(); // children still needing this commit's tree
  for (const ps of parents) for (const p of ps) pending.set(p, (pending.get(p) ?? 0) + 1);
  for (const pos of onto?.from ?? []) trees.set(mainline[pos], treeAt(files, pos));

  for (const c of commits.slice(start)) {
    if (c.id % 25 === 0) progress(c.id - start, commits.length - start);
    const ps = parents[c.id];
    const perParent: FileDiff[][] = [];
    for (let i = 0; i < Math.max(1, ps.length); i++) perParent.push((await diffs.next()).value!);

    const p1 = ps.length ? trees.get(ps[0])! : new Map<string, Live>();
    const unowned = c.merge ? -1 : c.id;
    const next: { d: FileDiff; live: Live | null }[] = perParent[0].map((d) => {
      if (d.status === "D") return { d, live: null };
      const old = d.status === "A" || d.status === "C" ? undefined : p1.get(d.oldPath);
      return { d, live: { fid: old?.fid ?? -1, lines: patch(old?.lines ?? new Int32Array(0), d.hunks, unowned) } };
    });

    // Lines the first parent didn't have: look for them in the other parents.
    for (let k = 1; k < ps.length; k++) {
      const pk = trees.get(ps[k])!;
      const dk = new Map(perParent[k].map((d) => [d.newPath, d]));
      for (const { d, live } of next) {
        if (!live) continue;
        const theirs = dk.get(d.newPath);
        const old = pk.get(theirs ? theirs.oldPath : d.newPath);
        if (!old) continue;
        if (live.fid < 0) live.fid = canon(old.fid);
        else if (canon(old.fid) !== canon(live.fid)) alias.set(canon(old.fid), canon(live.fid));
        const lines = theirs ? patch(old.lines, theirs.hunks, -1) : old.lines;
        if (lines.length !== live.lines.length) continue;
        for (let i = 0; i < lines.length; i++) if (live.lines[i] < 0) live.lines[i] = lines[i];
      }
    }

    const deleted = new Map<FileDiff, number>();
    for (const { d } of next) {
      const old = d.status === "D" ? p1.get(d.oldPath) : undefined;
      if (old) deleted.set(d, old.fid);
    }
    const reuse = ps.length > 0 && pending.get(ps[0]) === 1;
    const tree = reuse ? p1 : new Map(p1);
    for (const { d } of next) if (d.status === "D" || d.status.startsWith("R")) tree.delete(d.oldPath);
    const pos = posOf.get(c.id);
    for (const { d, live } of next) {
      if (!live) {
        const old = deleted.get(d);
        if (old !== undefined && pos !== undefined) files[canon(old)].states.push({ pos, path: d.oldPath, blob: "", size: 0, lines: 0, runs: [] });
        continue;
      }
      if (live.fid < 0) { live.fid = files.length; files.push({ id: live.fid, states: [], edits: [] }); }
      if (c.merge) for (let i = 0; i < live.lines.length; i++) if (live.lines[i] < 0) live.lines[i] = c.id;
      tree.set(d.newPath, live);
      if (pos !== undefined) files[canon(live.fid)].states.push({ pos, path: d.newPath, blob: d.blob, size: 0, lines: live.lines.length, runs: encode(live.lines) });
    }
    if (!c.merge) for (const { d, live } of next) {
      const fid = live?.fid ?? deleted.get(d);
      if (fid === undefined) continue;
      let added = 0, removed = 0;
      for (const h of d.hunks) { added += h.newCount; removed += h.oldCount; }
      files[canon(fid)].edits.push({ commit: c.id, added, deleted: removed });
    }

    trees.set(c.id, tree);
    for (const p of ps) {
      const n = pending.get(p)! - 1;
      pending.set(p, n);
      if (n === 0) trees.delete(p);
    }
  }

  // Two branches that added the same path are one file from here on.
  for (const [from] of alias) {
    const to = files[canon(from)];
    to.states.push(...files[from].states);
    to.edits.push(...files[from].edits);
    files[from] = { id: from, states: [], edits: [] };
  }
  for (const f of files) {
    f.states.sort((a, b) => a.pos - b.pos);
    f.edits.sort((a, b) => commits[a.commit].time - commits[b.commit].time);
  }

  const newer = files.flatMap((f) => f.states.filter((s) => s.pos >= (old?.mainline.length ?? 0)));
  const blobs = [...new Set(newer.map((s) => s.blob).filter(Boolean))];
  const sizes = new Map<string, number>();
  if (blobs.length) for (const l of (await git(root, ["cat-file", "--batch-check=%(objectname) %(objectsize)"], blobs.join("\n") + "\n")).split("\n")) {
    const [sha, size] = l.split(" ");
    if (sha) sizes.set(sha, Number(size) || 0);
  }
  for (const s of newer) s.size = sizes.get(s.blob) ?? 0;
  progress(1, 1);
  return { version: MODEL_VERSION, head, name: basename(root), root, shallow, authors: people.list, people: people.keys, commits, mainline, posTime, files };
}

async function* nothing(): AsyncGenerator<string> {}

/** The tree at a mainline position, rebuilt from what the model kept. */
function treeAt(files: FileHistory[], pos: number): Map<string, Live> {
  const tree = new Map<string, Live>();
  for (const f of files) {
    const s = f.states.findLast((s) => s.pos <= pos);
    if (!s?.blob) continue;
    const lines = new Int32Array(s.lines);
    for (let i = 0, at = 0; i < s.runs.length; i += 2) { lines.fill(s.runs[i], at, at + s.runs[i + 1]); at += s.runs[i + 1]; }
    tree.set(s.path, { fid: f.id, lines });
  }
  return tree;
}

/** Apply a zero-context diff to an array of line owners. */
function patch(old: Int32Array, hunks: Hunk[], owner: number): Int32Array {
  let size = old.length;
  for (const h of hunks) size += h.newCount - h.oldCount;
  const out = new Int32Array(Math.max(0, size));
  let from = 0, to = 0;
  for (const h of hunks) {
    const keepTo = h.oldCount === 0 ? h.oldStart : h.oldStart - 1;
    out.set(old.subarray(from, keepTo), to);
    to += keepTo - from;
    out.fill(owner, to, to + h.newCount);
    to += h.newCount;
    from = keepTo + h.oldCount;
  }
  out.set(old.subarray(from), to);
  return out;
}

function encode(lines: Int32Array): number[] {
  const runs: number[] = [];
  for (let i = 0; i < lines.length; ) {
    let j = i + 1;
    while (j < lines.length && lines[j] === lines[i]) j++;
    runs.push(lines[i], j - i);
    i = j;
  }
  return runs;
}

/** Parse `diff-tree --stdin --raw -p -U0`: yields the file diffs of each requested pair, in order. */
async function* readDiffs(lines: AsyncGenerator<string>): AsyncGenerator<FileDiff[], undefined> {
  let current: FileDiff[] | null = null;
  let patchNo = -1; // which raw entry the patch text is on
  let typeChange = false; // file <-> symlink is one raw entry but two patches
  let owed = 0; // hunk body lines still to skip
  for await (const line of lines) {
    if (owed > 0) { if (line[0] !== "\\") owed--; continue; }
    if (/^[0-9a-f]{40,64}$/.test(line)) {
      if (current) yield current.filter(isFile);
      current = []; patchNo = -1;
    } else if (line[0] === ":") {
      const tab = line.indexOf("\t");
      const [, mode, , blob, status] = line.slice(1, tab).split(" ");
      const [a, b] = line.slice(tab + 1).split("\t").map(unquote);
      current!.push({ status, mode, blob, oldPath: a, newPath: b ?? a, hunks: [] });
    } else if (line.startsWith("diff --git ")) {
      if (typeChange) typeChange = false;
      else typeChange = current![++patchNo]?.status === "T";
    } else if (line.startsWith("@@ ")) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)!;
      const h = { oldStart: +m[1], oldCount: m[2] === undefined ? 1 : +m[2], newStart: +m[3], newCount: m[4] === undefined ? 1 : +m[4] };
      current![patchNo]?.hunks.push(h);
      owed = h.oldCount + h.newCount;
    }
  }
  if (current) yield current.filter(isFile);
}
const isFile = (d: FileDiff) => d.mode !== "160000"; // submodules have no lines

/** Merges identities that share an email or a full name. Respects .mailmap via %aN/%aE. */
class People {
  list: { name: string; email: string }[];
  private byKey: Map<string, number>;
  constructor(list: { name: string; email: string }[] = [], keys: [string, number][] = []) { this.list = [...list]; this.byKey = new Map(keys); }
  get keys() { return [...this.byKey]; }
  id(name: string, email: string): number {
    const keys = [`n:${name.toLowerCase()}`, `e:${email.toLowerCase()}`];
    let id = keys.map((k) => this.byKey.get(k)).find((x) => x !== undefined);
    if (id === undefined) id = this.list.push({ name, email }) - 1;
    for (const k of keys) if (!this.byKey.has(k)) this.byKey.set(k, id);
    return id;
  }
}
