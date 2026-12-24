/**
 * How the code fits together at one moment: who calls, creates, uses and
 * changes what. Worked out from names alone, without compiling, so it misses
 * some links and can get a few wrong. Links we can't settle are left out.
 */
import { extension, languageOf } from "../languages/index.ts";
import { Collector, type FileRefs, REFS_VERSION, type Ref, type RefKind, families } from "../languages/refs.ts";
import type { Found, Pattern } from "./api.ts";
import type { SymbolCache } from "./cache.ts";
import { readBlobs } from "./git.ts";
import { DATA, type Repo } from "./repo.ts";
import { parseSymbols, symbolKey } from "./symbols.ts";
import type { FileState, Sym } from "./types.ts";

export type LinkKind = "calls" | "creates" | "takes" | "gives" | "holds" | "uses" | "extends" | "reads" | "writes" | "passes" | "lists" | "imports";
export interface Link { from: string; to: string; kind: LinkKind; line: number }
export interface Global { id: string; name: string; fid: number; path: string }
export interface Todo { line: number; tag: string; text: string }
interface Info { refs: FileRefs | null; todos: Todo[] }

const MAX = 1_000_000;
/** Calls on objects whose name says too little about what is being called. */
const VAGUE = new Set("get set has add push pop map filter forEach join split then catch append remove delete find sort slice keys values items close open read write next update clear copy index count toString call apply bind start stop run init size length begin end insert erase data".split(" "));
const short = (name: string) => name.replace(/#\d+$/, "").split("::").pop()!;

export class StructureIndex {
  private infos = new Map<string, Info>();
  private kept = new Map<number, Structure>();
  private working: Promise<void> | null = null;
  private queue = new Map<string, FileState>();
  private total = 0;
  constructor(private repo: Repo, private cache?: SymbolCache) {}

  private wants = (s: FileState) => s.size <= MAX && !DATA.has(extension(s.path));
  private key = (s: FileState) => { const l = languageOf(s.path); return `${l ? symbolKey(s.blob, l) : s.blob}:refs${REFS_VERSION}`; };

  /** The structure at a position, or null while it's still being read. Asking starts the reading. */
  get(pos: number): Structure | null {
    let s = this.kept.get(pos);
    if (s) return s;
    if (!this.repo.symbolsReady) return null;
    const snap = this.repo.snapshot(pos), missing = snap.filter(({ state }) => this.wants(state) && !this.load(state));
    if (missing.length) {
      // To the end of the queue, which is read first: what was asked for last is what's on screen.
      for (const { state } of missing) { this.queue.delete(state.blob); this.queue.set(state.blob, state); }
      this.total = Math.max(this.total, this.queue.size);
      this.working ??= this.read().finally(() => { this.working = null; });
      return null;
    }
    s = new Structure(this.repo, pos, snap.map(({ fid, state }) => ({ fid, state, info: this.infos.get(this.key(state)) })));
    if (this.kept.size >= 4) this.kept.delete(this.kept.keys().next().value!);
    this.kept.set(pos, s);
    return s;
  }
  get progress() { return this.total ? 1 - this.queue.size / this.total : 0; }
  async wait(pos: number): Promise<Structure | null> {
    for (let s; ; ) { if ((s = this.get(pos)) || !this.working) return s ?? null; await this.working; }
  }

  private load(s: FileState): boolean {
    const key = this.key(s);
    if (this.infos.has(key)) return true;
    const hit = this.cache?.getInfo(key) as Info | null | undefined;
    if (hit) this.infos.set(key, hit);
    return !!hit;
  }
  private async read() {
    // Sliding the window adds to the queue, so keep going until it's empty.
    while (this.queue.size) {
      const part = [...this.queue.values()].slice(-100), at = new Map(part.map((s) => [s.blob, s]));
      let paused = performance.now();
      const rows: [string, Info][] = [];
      await readBlobs(this.repo.model.root, [...at.keys()], async (blob, text) => {
        const s = at.get(blob)!, info: Info = { refs: null, todos: text.includes("\0") ? [] : todosIn(text) };
        const l = languageOf(s.path);
        if (l?.family) { const c = new Collector(families[l.family]); await parseSymbols(text, l, c.visit); info.refs = c.done(); }
        rows.push([this.key(s), info]);
        if (performance.now() - paused > 30) { await Bun.sleep(0); paused = performance.now(); }
      });
      for (const [k, v] of rows) this.infos.set(k, v);
      this.cache?.putInfo(rows);
      for (const s of part) { this.queue.delete(s.blob); if (!this.infos.has(this.key(s))) this.infos.set(this.key(s), { refs: null, todos: [] }); }
    }
    this.total = 0;
  }
}

export function todosIn(text: string): Todo[] {
  const out: Todo[] = [];
  if (!/TODO|FIXME|HACK|XXX/.test(text)) return out;
  text.split("\n").forEach((l, i) => {
    // Capitals, and followed by what a note usually has, so that names like TODO_LIST don't count.
    const m = l.length < 1000 && /(?:^|[^\w"'`])(TODO|FIXME|HACK|XXX)(?=[:\s(!,.-]|$)[\s:(!,.-]*(.*)/.exec(l);
    if (m) out.push({ line: i + 1, tag: m[1], text: m[2].replace(/\*\/\s*$|-->\s*$/, "").trim().slice(0, 300) });
  });
  return out;
}

export class Structure {
  readonly links: Link[] = [];
  readonly globals = new Map<string, Global>();
  readonly files = new Map<number, { path: string; state: FileState; syms: Sym[]; info?: Info }>();
  private from = new Map<string, Link[]>();
  private to = new Map<string, Link[]>();
  /** What a file or symbol id is called, and what kind of thing it is. */
  readonly names = new Map<string, { name: string; path: string; kind: "function" | "class" | "file" | "global"; lines: number; sym?: Sym; fid: number }>();

  constructor(repo: Repo, readonly pos: number, files: { fid: number; state: FileState; info?: Info }[]) {
    const fns = new Map<string, string[]>(), types = new Map<string, string[]>(), vars = new Map<string, string[]>(), byPath = new Map<string, number>(), byBase = new Map<string, number[]>();
    const put = (m: Map<string, string[]>, k: string, id: string) => { const l = m.get(k); if (l) l.push(id); else m.set(k, [id]); };
    const alias = new Map<string, string>();
    for (const { fid, state, info } of files) {
      const syms = repo.symbols(state);
      this.files.set(fid, { path: state.path, state, syms, info });
      this.names.set(`f${fid}`, { name: state.path.split("/").pop()!, path: state.path, kind: "file", lines: state.lines, fid });
      byPath.set(state.path, fid);
      const base = state.path.split("/").pop()!, l = byBase.get(base);
      if (l) l.push(fid); else byBase.set(base, [fid]);
      for (const s of syms) {
        const id = `f${fid}:${s.name}`;
        this.names.set(id, { name: s.name, path: state.path, kind: s.kind, lines: s.end - s.start, sym: s, fid });
        put(s.kind === "class" ? types : fns, short(s.name), id);
      }
      for (const [name, here] of Object.entries(info?.refs?.globals ?? {})) if (here) {
        const id = `g${fid}:${name}`;
        this.globals.set(id, { id, name, fid, path: state.path });
        this.names.set(id, { name, path: state.path, kind: "global", lines: 0, fid });
        put(vars, name, id);
      }
      for (const [a, b] of info?.refs?.aliases ?? []) alias.set(a, b);
    }
    const imports = new Map<number, Set<number>>();
    for (const [fid, f] of this.files) imports.set(fid, new Set((f.info?.refs?.imports ?? []).map((i) => resolveImport(i, f.path, byPath, byBase, (x) => this.files.get(x)!.path)).filter((x): x is number => x !== undefined && x !== fid)));

    const fidOf = (id: string) => Number(/^[fg](\d+)/.exec(id)![1]);
    const dirOf = (fid: number) => this.files.get(fid)!.path.replace(/[^/]*$/, "");
    /** The one definition a name most likely means here, or nothing if it's a toss-up. */
    const pick = (ids: string[] | undefined, fid: number): string | undefined => {
      if (!ids?.length) return undefined;
      const same = ids.filter((id) => fidOf(id) === fid);
      if (same.length) return same[0];
      if (ids.length === 1) return near(ids[0], fid) ? ids[0] : undefined;
      const seen = imports.get(fid)!, close = ids.filter((id) => seen.has(fidOf(id)));
      if (close.length === 1) return close[0];
      const beside = ids.filter((id) => dirOf(fidOf(id)) === dirOf(fid));
      return beside.length === 1 ? beside[0] : undefined;
    };
    /** Code in different languages doesn't call each other by name. */
    const near = (id: string, fid: number) => languageOf(this.files.get(fidOf(id))!.path)?.family === languageOf(this.files.get(fid)!.path)?.family;
    const type = (name: string, fid: number) => pick(types.get(name) ?? types.get(alias.get(name) ?? ""), fid);
    /** Functions a bare name can mean. Only C++ reaches methods that way. */
    const plain = (name: string, fid: number, methods = languageOf(this.files.get(fid)!.path)?.family === "c") => { const l = fns.get(name); return methods ? l : l?.filter((id) => !id.includes("::")); };
    const KIND: Partial<Record<RefKind, LinkKind>> = { new: "creates", take: "takes", give: "gives", hold: "holds", use: "uses", base: "extends" };

    const later: { from: string; name: string; line: number; fid: number; cls: string }[] = [];
    for (const [fid, f] of this.files) {
      for (const i of imports.get(fid)!) this.link({ from: `f${fid}`, to: `f${i}`, kind: "imports", line: 0 });
      for (const [owner, refs] of Object.entries(f.info?.refs?.refs ?? {})) {
        const from = owner.startsWith("=") ? `g${fid}:${owner.slice(1)}` : owner ? `f${fid}:${owner}` : `f${fid}`;
        if (!this.names.has(from)) continue;
        for (const [kind, name, line] of refs) {
          let to: string | undefined, as: LinkKind | undefined = KIND[kind];
          if (as) to = type(name, fid);
          else if (kind === "call") { to = pick(plain(name, fid), fid); as = "calls"; if (!to && (to = type(name, fid))) as = "creates"; }
          else if (kind === "method") { if (!VAGUE.has(name)) { to = pick(fns.get(name)?.filter((id) => id.includes("::")), fid); as = "calls"; } if (!to && owner.includes("::")) later.push({ from, name, line, fid, cls: `f${fid}:${owner.slice(0, owner.lastIndexOf("::"))}` }); }
          else if (kind === "read" || kind === "write") {
            to = pick(vars.get(name), fid); as = kind === "read" ? "reads" : "writes";
            // A function's name on its own hands it to something else.
            if (!to && kind === "read" && (to = pick(plain(name, fid, false), fid))) as = owner.startsWith("=") ? "lists" : "passes";
          }
          if (to && as && to !== from) this.link({ from, to, kind: as, line });
        }
      }
    }
    // A method too common to place by name is most likely that of an object the class holds.
    for (const c of later) {
      const held = new Set(this.out(c.cls).filter((l) => l.kind === "holds").map((l) => l.to)), hits = (fns.get(c.name) ?? []).filter((id) => held.has(id.slice(0, id.lastIndexOf("::"))));
      if (hits.length === 1) this.link({ from: c.from, to: hits[0], kind: "calls", line: c.line });
    }
  }
  private link(l: Link) {
    this.links.push(l);
    const a = this.from.get(l.from), b = this.to.get(l.to);
    if (a) a.push(l); else this.from.set(l.from, [l]);
    if (b) b.push(l); else this.to.set(l.to, [l]);
  }
  out(id: string): Link[] { return this.from.get(id) ?? []; }
  into(id: string): Link[] { return this.to.get(id) ?? []; }
  fileOf(id: string) { return `f${this.names.get(id)!.fid}`; }

  /** What a function or class mentions that isn't a link, such as `switch` and `callback`. */
  noted(id: string, kind: "switch" | "callback"): Ref[] {
    const n = this.names.get(id);
    return n?.sym ? (this.files.get(n.fid)!.info?.refs?.refs[n.name] ?? []).filter(([k]) => k === kind) : [];
  }
  /** Functions and classes defined directly inside a class. */
  members(id: string): string[] {
    if (!this.inside) { this.inside = new Map(); for (const x of this.names.keys()) { const at = x.lastIndexOf("::"); if (at > 0) { const o = x.slice(0, at), l = this.inside.get(o); if (l) l.push(x); else this.inside.set(o, [x]); } } }
    return this.inside.get(id) ?? [];
  }
  private inside?: Map<string, string[]>;
  private patterns = new Map<Pattern, Found[]>();
  /** Where a design pattern shows up. Worked out once. */
  found(p: Pattern): Found[] {
    let f = this.patterns.get(p);
    if (!f) this.patterns.set(p, (f = p.find(this)));
    return f;
  }

  private pairs?: Set<string>;
  /** Whether anything in one file mentions anything in the other. */
  related(a: number, b: number): boolean {
    // A header and its source belong together even when neither mentions the other.
    const stem = (f: number) => this.files.get(f)!.path.split("/").pop()!.replace(/\.\w+$/, "");
    if (stem(a) === stem(b)) return true;
    if (!this.pairs) { this.pairs = new Set(); for (const l of this.links) { const x = this.names.get(l.from)!.fid, y = this.names.get(l.to)!.fid; if (x !== y) this.pairs.add(x < y ? `${x},${y}` : `${y},${x}`); } }
    return this.pairs.has(a < b ? `${a},${b}` : `${b},${a}`);
  }
}

/** Find the file an import means, by its path. Packages from outside aren't found, which is right. */
function resolveImport(text: string, from: string, byPath: Map<string, number>, byBase: Map<string, number[]>, pathOf: (fid: number) => string): number | undefined {
  const dir = from.split("/").slice(0, -1);
  const family = languageOf(from)?.family;
  const tidy = (parts: string[]) => { const out: string[] = []; for (const p of parts) if (p === "..") out.pop(); else if (p && p !== ".") out.push(p); return out.join("/"); };
  if (family === "python") {
    const dots = /^\.*/.exec(text)![0].length, rest = text.slice(dots).split(".").filter(Boolean);
    const bases = dots ? [dir.slice(0, dir.length - dots + 1)] : [[], dir, ["src"]];
    for (const b of bases) for (const tail of [".py", "/__init__.py"]) { const hit = byPath.get(tidy([...b, ...rest]) + tail); if (hit !== undefined) return hit; }
    return undefined;
  }
  if (family === "js") {
    if (!/^\.|^\//.test(text)) return undefined;
    const p = tidy([...dir, ...text.split("/")]), bare = p.replace(/\.(m|c)?jsx?$/, "");
    for (const q of [p, ...["ts", "tsx", "js", "jsx", "mjs", "mts", "cts", "cjs"].flatMap((e) => [`${p}.${e}`, `${bare}.${e}`, `${p}/index.${e}`])]) { const hit = byPath.get(q); if (hit !== undefined) return hit; }
    return undefined;
  }
  const direct = byPath.get(tidy([...dir, ...text.split("/")]));
  if (direct !== undefined) return direct;
  // Include folders are set by the build, so look for one file ending in this path.
  const hits = (byBase.get(text.split("/").pop()!) ?? []).filter((fid) => pathOf(fid) === text || pathOf(fid).endsWith(`/${text}`));
  return hits.length === 1 ? hits[0] : undefined;
}
