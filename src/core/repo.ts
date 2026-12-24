import { extension, languageOf } from "../languages/index.ts";
import { SymbolCache } from "./cache.ts";
import { git, readBlobs } from "./git.ts";
import type { Pattern } from "./api.ts";
import { type Structure, StructureIndex } from "./structure.ts";
import { parseSymbols, symbolKey } from "./symbols.ts";
import type { Asker } from "../llm/asker.ts";
import type { ToolRunner } from "./tools.ts";
import type { FileHistory, FileState, Model, Sym } from "./types.ts";

export interface Window { from: number; to: number }
export type Granularity = "auto" | "file" | "function" | "class";
export type ScopeKind = "repo" | "dir" | "file" | "class" | "function" | "pattern";

/** Something a lens can measure: a file, class or function as it stood at one moment. */
export interface Node {
  id: string;
  kind: "file" | "class" | "function";
  name: string;
  /** Full display path, e.g. `src/a.cpp › Foo::bar`. */
  label: string;
  /** Where it sits: folders, then the file for a symbol. */
  path: string[];
  fid: number;
  state: FileState;
  sym?: Sym;
}

/** One change to a node. */
export interface NodeEdit { commit: number; time: number; author: number; added: number; deleted: number }
export interface SymStep { pos: number; lines: number; branches: number; complexity: number; added: number; deleted: number }

const MAX_PARSE_BYTES = 1_000_000;

/** Answers questions about a Model. All lenses go through this. */
export class Repo {
  /** Set by the server; absent when no model can be asked. */
  ask?: Asker;
  /** Set by the server; absent when no outside tools can be run. */
  tools?: ToolRunner;
  /** Kinds of design pattern to look for. */
  patterns: Map<string, Pattern> = new Map();
  readonly structure: StructureIndex;
  symbolsReady = false;
  symbolProgress = 0;
  private syms = new Map<string, Sym[]>();
  private history = new Map<number, { at: number; parsed: number; steps: Map<string, SymStep[]> }>();
  private snaps = new Map<number, { fid: number; state: FileState }[]>();
  /** Authors by commits over all of history. Fixed, so a color always means the same person. */
  authorRank: number[];

  constructor(readonly model: Model, private cache?: SymbolCache) {
    this.structure = new StructureIndex(this, cache);
    const n = model.authors.map(() => 0);
    for (const c of model.commits) if (!c.merge) n[c.author]++;
    this.authorRank = n.map((_, i) => i).sort((a, b) => n[b] - n[a]);
  }

  /** The last mainline position at or before a time; -1 if the repo didn't exist yet. */
  posAt(time: number): number {
    const t = this.model.posTime;
    let lo = 0, hi = t.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (t[mid] <= time) lo = mid + 1; else hi = mid; }
    return lo - 1;
  }

  stateAt(fid: number, pos: number): FileState | null {
    const s = this.model.files[fid]?.states ?? [];
    let lo = 0, hi = s.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (s[mid].pos <= pos) lo = mid + 1; else hi = mid; }
    const st = s[lo - 1];
    return st?.blob ? st : null;
  }

  snapshot(pos: number) {
    let snap = this.snaps.get(pos);
    if (!snap) {
      snap = [];
      for (const f of this.model.files) { const state = this.stateAt(f.id, pos); if (state) snap.push({ fid: f.id, state }); }
      if (this.snaps.size > 40) this.snaps.delete(this.snaps.keys().next().value!);
      this.snaps.set(pos, snap);
    }
    return snap;
  }

  symbols(state: FileState): Sym[] { return this.syms.get(state.blob) ?? []; }

  /** Parse every version of every file we have a grammar for. Safe to call once, in the background. */
  async parseAll(progress: (done: number, total: number) => void = () => {}) {
    const todo = new Map<string, string>(); // blob -> path
    for (const f of this.model.files) for (const s of f.states)
      if (s.blob && s.size <= MAX_PARSE_BYTES && languageOf(s.path)) todo.set(s.blob, s.path);
    const missing: string[] = [];
    for (const [blob, path] of todo) {
      const hit = this.cache?.get(symbolKey(blob, languageOf(path)!));
      if (hit) this.syms.set(blob, hit); else missing.push(blob);
    }
    let done = todo.size - missing.length;
    let batch: [string, Sym[]][] = [];
    let paused = performance.now();
    const flush = () => { this.cache?.putAll(batch); batch = []; };
    await readBlobs(this.model.root, missing, async (blob, text) => {
      const lang = languageOf(todo.get(blob)!)!;
      const syms = await parseSymbols(text, lang);
      this.syms.set(blob, syms);
      batch.push([symbolKey(blob, lang), syms]);
      if (++done % 50 === 0) { this.symbolProgress = done / todo.size; progress(done, todo.size); flush(); }
      // Let the server answer requests: by time, because one big file can take as long as fifty small ones.
      if (performance.now() - paused > 30) { await Bun.sleep(0); paused = performance.now(); }
    });
    flush();
    this.symbolProgress = 1;
    this.symbolsReady = true;
    this.history.clear();
  }

  /**
   * How each symbol in a file changed, by name. A line counts as added when the
   * commit that wrote it landed at that step, so this needs no extra diffing.
   */
  symbolHistory(fid: number): Map<string, SymStep[]> {
    // While files are still being parsed, a history holds until more versions of this file arrive.
    const kept = this.history.get(fid);
    if (kept?.at === this.syms.size) return kept.steps;
    const parsed = this.model.files[fid].states.reduce((n, st) => n + (this.syms.has(st.blob) ? 1 : 0), 0);
    if (kept?.parsed === parsed) { kept.at = this.syms.size; return kept.steps; }
    const h = new Map<string, SymStep[]>();
    const { commits } = this.model;
    for (const st of this.model.files[fid].states) {
      const syms = this.symbols(st);
      if (!syms.length) continue;
      // Find the few new lines once, not once per symbol: big files have thousands of runs.
      const fresh: [start: number, end: number][] = [];
      for (let i = 0, at = 0; i < st.runs.length; i += 2) {
        const next = at + st.runs[i + 1];
        if (commits[st.runs[i]].landed === st.pos) fresh.push([at, next]);
        at = next;
      }
      for (const sym of syms) {
        const steps = h.get(sym.name) ?? [];
        const prev = steps[steps.length - 1];
        const lines = sym.end - sym.start;
        let added = 0;
        for (const [from, to] of fresh) added += Math.max(0, Math.min(to, sym.end) - Math.max(from, sym.start));
        if (!prev) added = lines;
        const deleted = prev ? Math.max(0, prev.lines + added - lines) : 0;
        if (!prev || added || deleted || prev.branches !== sym.branches)
          steps.push({ pos: st.pos, lines, branches: sym.branches, complexity: sym.complexity, added, deleted });
        h.set(sym.name, steps);
      }
    }
    this.history.set(fid, { at: this.syms.size, parsed, steps: h });
    return h;
  }

  source(state: FileState) { return git(this.model.root, ["cat-file", "blob", state.blob]); }
}

export function eachRun(runs: number[], start: number, end: number, f: (commit: number, count: number) => void) {
  for (let i = 0, at = 0; i < runs.length && at < end; i += 2) {
    const next = at + runs[i + 1];
    const n = Math.min(next, end) - Math.max(at, start);
    if (n > 0) f(runs[i], n);
    at = next;
  }
}

/** `src/** !*.obj vendor` : globs include, `!` excludes, plain words match anywhere in the path. */
export function pathFilter(text: string): (path: string) => boolean {
  const terms = text.trim().split(/\s+/).filter(Boolean).map((t) => {
    const not = t.startsWith("!");
    const pat = not ? t.slice(1) : t;
    const glob = /[*?[{]/.test(pat) ? new Bun.Glob(pat.includes("/") ? pat : `**/${pat}`) : null;
    return { not, test: (p: string) => (glob ? glob.match(p) : p.toLowerCase().includes(pat.toLowerCase())) };
  });
  const yes = terms.filter((t) => !t.not), no = terms.filter((t) => t.not);
  return (p) => (!yes.length || yes.some((t) => t.test(p))) && !no.some((t) => t.test(p));
}

export const DATA = new Set("obj mtl stl ply csv tsv json jsonl geojson xml svg lock ipynb map txt log sql yaml yml snap po pbxproj".split(" "));

/** Data files that would drown out the code, as filter text the user can see and edit. */
export function suggestFilter(repo: Repo): string {
  const by = new Map<string, number>();
  let total = 0;
  for (const { state } of repo.snapshot(repo.model.mainline.length - 1)) {
    const ext = extension(state.path);
    by.set(ext, (by.get(ext) ?? 0) + state.lines);
    total += state.lines;
  }
  return [...by].filter(([e, n]) => DATA.has(e) && n > total * 0.02).sort((a, b) => b[1] - a[1]).map(([e]) => `!*.${e}`).join(" ");
}

/** The "master code object". Ids: `repo`, `d:src/core`, `f12`, `f12:Foo::bar`. */
export interface Scope { kind: ScopeKind; id: string; label: string; dir?: string; fid?: number; sym?: string; /** What takes part, for a pattern. */ parts?: string[] }

/** A pattern's id lists who takes part, so it can be looked at without searching for it again. */
export const patternId = (label: string, parts: string[]) => `p:${[label, ...new Set(parts)].join("\n")}`;

export function parseScope(repo: Repo, id: string, pos: number): Scope {
  if (id.startsWith("p:")) { const [label, ...parts] = id.slice(2).split("\n"); return { kind: "pattern", id, label, parts }; }
  if (id.startsWith("d:")) return { kind: "dir", id, label: id.slice(2), dir: id.slice(2) + "/" };
  // A global variable is looked at through the file it lives in.
  id = id.replace(/^g(\d+):[\s\S]*$/, "f$1");
  const m = /^f(\d+)(?::([\s\S]+))?$/.exec(id);
  const f = m && repo.model.files[+m[1]];
  if (!f || !f.states.length) return { kind: "repo", id: "repo", label: repo.model.name };
  const path = (repo.stateAt(f.id, pos) ?? f.states[0]).path;
  if (!m[2]) return { kind: "file", id, label: path, fid: f.id };
  let kind: ScopeKind = "function";
  for (const s of f.states) for (const y of repo.symbols(s)) if (y.name === m[2]) kind = y.kind;
  return { kind, id, label: `${path} › ${m[2]}`, fid: f.id, sym: m[2] };
}

/** Narrows what a lens sees, on top of its focus. */
export interface Limits {
  /** Only these files, folders, classes and functions, by id. */
  among?: string[];
  /** Only the work of these commits: their edits, and the lines they wrote. */
  commits?: Set<number>;
}
class Among {
  private files = new Set<number>();
  private dirs: string[] = [];
  readonly syms = new Map<number, Set<string>>();
  constructor(ids: string[]) {
    for (const id of ids) {
      if (id.startsWith("d:")) { this.dirs.push(id.slice(2) + "/"); continue; }
      const m = /^f(\d+)(?::([\s\S]+))?$/.exec(id);
      if (!m) continue;
      if (!m[2]) { this.files.add(+m[1]); continue; }
      const s = this.syms.get(+m[1]);
      if (s) s.add(m[2]); else this.syms.set(+m[1], new Set([m[2]]));
    }
  }
  /** True if there are only classes and functions here. */
  get inside() { return !this.files.size && !this.dirs.length && this.syms.size > 0; }
  whole(fid: number, path: string) { return this.files.has(fid) || this.dirs.some((d) => path.startsWith(d)); }
  any(fid: number, path: string) { return this.whole(fid, path) || this.syms.has(fid); }
  /** Whether a class or function was named, or sits in something that was. */
  sym(fid: number, path: string, name: string) {
    if (this.whole(fid, path)) return true;
    for (const s of this.syms.get(fid) ?? []) if (name === s || name.startsWith(s + "::")) return true;
    return false;
  }
}

/** What a lens or metric is asked to look at. */
export class Ctx {
  readonly pos: number;
  /** The mainline position just before the window opens; -1 if nothing existed. */
  readonly before: number;
  readonly scope: Scope;
  private match: (p: string) => boolean;
  private among: Among | null;

  constructor(readonly repo: Repo, readonly window: Window, scopeId = "repo", readonly granularity: Granularity = "auto", readonly filter = "", readonly limits: Limits = {}, private editMemo = new Map<string, NodeEdit[]>()) {
    this.pos = repo.posAt(window.to);
    this.before = repo.posAt(window.from - 1);
    this.scope = parseScope(repo, scopeId, this.pos);
    this.match = pathFilter(filter);
    const only = limits.among ?? this.scope.parts;
    this.among = only ? new Among(only) : null;
  }
  private inScope(fid: number, path: string) { return (!this.scope.dir || path.startsWith(this.scope.dir)) && this.match(path) && (!this.among || this.among.any(fid, path)); }
  private counts(commit: number) { return !this.limits.commits || this.limits.commits.has(commit); }

  get model() { return this.repo.model; }

  /** The same question asked of a different stretch of time. */
  at(window: Window) { return new Ctx(this.repo, window, this.scope.id, this.granularity, this.filter, this.limits, this.editMemo); }

  /** The same question at another level of detail. */
  by(granularity: Granularity) { return new Ctx(this.repo, this.window, this.scope.id, granularity, this.filter, this.limits, this.editMemo); }

  /**
   * Files or symbols in scope. "auto" shows files, or the functions inside a
   * focused file. One function on its own compares with nothing, so focusing
   * one gives its neighbours in the file (the browser highlights it).
   */
  nodes(pos = this.pos): Node[] {
    const { scope } = this;
    const files = scope.fid !== undefined
      ? [this.repo.stateAt(scope.fid, pos)].filter((s) => s !== null).map((state) => ({ fid: scope.fid!, state }))
      : this.repo.snapshot(pos).filter(({ fid, state }) => this.inScope(fid, state.path));
    const picked = this.among && scope.fid === undefined ? this.among : null;
    const want = this.granularity === "auto" ? (scope.fid === undefined ? "file" : "function") : this.granularity;
    // Handed only classes and functions: show exactly those, whichever kind they are.
    if (picked?.inside && this.granularity === "auto")
      return files.flatMap(({ fid, state }) => this.repo.symbols(state).filter((s) => picked.syms.get(fid)?.has(s.name)).map((s) => symNode(fid, state, s)));
    if (want === "file" && !scope.sym) return files.map(({ fid, state }) => fileNode(fid, state));
    const out: Node[] = [];
    for (const { fid, state } of files) {
      const syms = this.repo.symbols(state);
      const owner = scope.sym ? syms.find((s) => s.name === scope.sym) : undefined;
      if (scope.sym && !owner) continue;
      const inside = syms.filter((s) => s.kind === want && (!picked || picked.sym(fid, state.path, s.name)) && (!owner || (s.start >= owner.start && s.end <= owner.end) || s.name.startsWith(owner.name + "::")));
      const alone = owner && !inside.some((s) => s !== owner);
      for (const s of alone ? syms.filter((s) => s.kind === owner.kind) : inside) out.push(symNode(fid, state, s));
    }
    // Files we can't parse still deserve to be shown when they are the focus.
    if (!out.length && scope.kind === "file" && files.length && this.granularity === "auto") return files.map(({ fid, state }) => fileNode(fid, state));
    return out;
  }

  /** The whole scope as line owners, without double-counting nested symbols. */
  eachLine(pos: number, each: (commit: number, count: number) => void) {
    const { scope } = this, f = (c: number, k: number) => { if (this.counts(c)) each(c, k); };
    if (scope.fid === undefined) {
      for (const { fid, state } of this.repo.snapshot(pos)) {
        if (!this.inScope(fid, state.path)) continue;
        if (!this.among || this.among.whole(fid, state.path)) { eachRun(state.runs, 0, state.lines, f); continue; }
        let end = 0;
        for (const s of this.repo.symbols(state).filter((s) => this.among!.syms.get(fid)!.has(s.name)).sort((a, b) => a.start - b.start)) {
          eachRun(state.runs, Math.max(end, s.start), s.end, f);
          end = Math.max(end, s.end);
        }
      }
      return;
    }
    const state = this.repo.stateAt(scope.fid, pos);
    if (!state) return;
    const sym = scope.sym ? this.repo.symbols(state).find((s) => s.name === scope.sym) : undefined;
    if (scope.sym && !sym) return;
    eachRun(state.runs, sym?.start ?? 0, sym?.end ?? state.lines, f);
  }

  /** How the code fits together at the window's end; null while it's being worked out. */
  structure(): Structure | null { return this.repo.structure.get(this.pos); }

  /** Who wrote each line of a node. */
  owners(n: Node, f: (commit: number, count: number) => void) {
    eachRun(n.state.runs, n.sym?.start ?? 0, n.sym?.end ?? n.state.lines, (c, k) => { if (this.counts(c)) f(c, k); });
  }

  /** Every change to a node, ever. Files count each commit; symbols count each mainline step. */
  allEdits(n: { id: string; fid: number; sym?: { name: string } }): NodeEdit[] {
    let e = this.editMemo.get(n.id);
    if (e) return e;
    const { commits, mainline } = this.model;
    e = n.sym
      ? (this.repo.symbolHistory(n.fid).get(n.sym.name) ?? []).filter((s) => s.added || s.deleted).map((s) => {
          const c = commits[mainline[s.pos]];
          return { commit: c.id, time: c.time, author: c.author, added: s.added, deleted: s.deleted };
        })
      : this.model.files[n.fid].edits.map((x) => ({ ...x, time: commits[x.commit].time, author: commits[x.commit].author }));
    if (this.limits.commits) e = e.filter((x) => this.counts(x.commit));
    this.editMemo.set(n.id, e);
    return e;
  }

  /** Changes to a node inside the time window. */
  edits(n: Parameters<Ctx["allEdits"]>[0]): NodeEdit[] {
    return this.allEdits(n).filter((e) => e.time >= this.window.from && e.time <= this.window.to);
  }

  /** Every file in scope that ever existed, by its last path. */
  files(): FileHistory[] {
    const { scope, model } = this;
    if (scope.fid !== undefined) return [model.files[scope.fid]];
    return model.files.filter((f) => {
      const last = f.states.findLast((s) => s.blob) ?? f.states[0];
      return last && this.inScope(f.id, last.path);
    });
  }

  /** Changes to the scope as a whole, per commit, over all of history. */
  scopeEdits(): NodeEdit[] {
    const { scope, model } = this;
    if (scope.sym) return this.allEdits({ id: scope.id, fid: scope.fid!, sym: { name: scope.sym } });
    const sum = new Map<number, NodeEdit>();
    for (const f of this.files()) {
      const path = (f.states.findLast((s) => s.blob) ?? f.states[0]).path;
      const edits = scope.fid !== undefined || !this.among || this.among.whole(f.id, path) ? f.edits
        : [...this.among.syms.get(f.id)!].flatMap((name) => this.allEdits({ id: `f${f.id}:${name}`, fid: f.id, sym: { name } }));
      for (const e of edits) {
        if (!this.counts(e.commit)) continue;
        const c = model.commits[e.commit];
        const s = sum.get(e.commit) ?? { commit: c.id, time: c.time, author: c.author, added: 0, deleted: 0 };
        s.added += e.added; s.deleted += e.deleted;
        sum.set(e.commit, s);
      }
    }
    return [...sum.values()].sort((a, b) => a.time - b.time);
  }
}

export const nodeOf = (fid: number, state: FileState, sym?: Sym) => (sym ? symNode(fid, state, sym) : fileNode(fid, state));
function fileNode(fid: number, state: FileState): Node {
  const path = state.path.split("/");
  return { id: `f${fid}`, kind: "file", name: path.pop()!, label: state.path, path, fid, state };
}
function symNode(fid: number, state: FileState, sym: Sym): Node {
  return { id: `f${fid}:${sym.name}`, kind: sym.kind, name: sym.name, label: `${state.path} › ${sym.name}`, path: state.path.split("/"), fid, state, sym };
}
