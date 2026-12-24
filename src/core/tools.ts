/** Runs other people's tools over versions of files, and remembers what they said. */
import type { Database } from "bun:sqlite";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extension } from "../languages/index.ts";
import type { Job, Metric, Node, Tool } from "./api.ts";
import { readBlobs } from "./git.ts";
import type { Ctx } from "./repo.ts";
import type { FileState, Sym } from "./types.ts";
import { duration } from "./words.ts";

/** Something a tool said about some lines. Lines count from 1. `values` follow the order of the tool's metrics. */
export interface Reading { line: number; end: number; rule: string; message: string; values: (number | null)[] }
type Raw = { file: string; line: number; end?: number; rule?: string; message?: string; value: (key: number | string) => unknown };
interface Version { key: string; blob: string; name: string; size: number }
interface Work { queue: Version[]; busy: Set<string>; workers: number; stop: AbortController; error: string | null; worked: boolean; failed: Version[]; why: string }
/** What we know about a tool on this computer. `id` changes with its version and settings, so old results aren't mixed in. */
interface Live { id: string; done: Set<string>; bad: Set<string>; recent: Map<string, Reading[] | null> }

const FORMAT = 1; // bump when results are read or stored differently
const MAX_BYTES = 1_000_000, BATCH_FILES = 100, BATCH_BYTES = 2_000_000, TIMEOUT = 120_000, KEEP = 4000;
const AT_ONCE = Math.max(1, Math.min(4, availableParallelism() >> 2));

const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
// The name matters too: linters treat __init__.py and test_x.py specially.
const keyOf = (s: FileState) => `${s.blob}/${base(s.path)}`;
export const givesFindings = (t: Tool) => t.findings ?? (typeof t.read === "object" && (t.read.format === "sarif" || t.read.message !== undefined));

const folders = new Set<string>();
process.on("exit", () => { for (const d of folders) rmSync(d, { recursive: true, force: true }); });

export class ToolRunner {
  private live = new Map<string, Live>();
  private jobs = new Map<string, Work>();
  /** Milliseconds per byte, from this session. */
  private pace = new Map<string, number>();

  constructor(private root: string, readonly tools: Map<string, Tool>, private db: Database) {
    db.run("CREATE TABLE IF NOT EXISTS readings (tool TEXT, file TEXT, data TEXT NOT NULL, PRIMARY KEY (tool, file)) WITHOUT ROWID");
  }

  /** Find the tool and its earlier results. Returns what's wrong, or null if it can be used. */
  async ready(id: string): Promise<string | null> {
    const tool = this.tools.get(id);
    if (!tool) return `There is no tool called "${id}".`;
    if (this.live.has(id)) return null;
    if (!Bun.which(tool.command[0])) return `${tool.name} isn't installed. ${tool.install}`;
    let version: string;
    try {
      const p = Bun.spawn(tool.version ?? [tool.command[0], "--version"], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 15_000, cwd: tmpdir() });
      const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      if (code !== 0) throw new Error(lastLine(err));
      version = out.trim() || err.trim();
    } catch (e) { return `${tool.name} doesn't start: ${(e as Error).message}`; }
    const read = typeof tool.read === "function" ? tool.read.toString() : tool.read;
    const key = `${id}:${Bun.hash(JSON.stringify([FORMAT, version, tool.command, read, Object.entries(tool.metrics).map(([k, m]) => [k, m.value ?? null])])).toString(36)}`;
    const files = this.db.query("SELECT file, data = 'null' AS bad FROM readings WHERE tool = ?").all(key) as { file: string; bad: number }[];
    if (!this.live.has(id)) this.live.set(id, { id: key, done: new Set(files.map((f) => f.file)), bad: new Set(files.filter((f) => f.bad).map((f) => f.file)), recent: new Map() });
    return null;
  }

  /** The tool to list findings from: the one asked for, or the first that gives any. */
  findingsTool(id: string): string | undefined { return id || [...this.tools.values()].find(givesFindings)?.id; }

  applies(tool: Tool, s: FileState) { return !!s.blob && s.size <= MAX_BYTES && tool.extensions.includes(extension(s.path)); }

  /** What the tool said about this version. Undefined if it hasn't been asked or can't be; null if it failed. */
  readings(id: string, s: FileState): Reading[] | null | undefined {
    const live = this.live.get(id), tool = this.tools.get(id);
    if (!live || !tool || !this.applies(tool, s)) return undefined;
    const key = keyOf(s);
    if (!live.done.has(key)) return undefined;
    let r = live.recent.get(key);
    if (r === undefined) {
      const row = this.db.query("SELECT data FROM readings WHERE tool = ? AND file = ?").get(live.id, key) as { data: string };
      r = (JSON.parse(row.data) as [number, number, string, string, (number | null)[]][] | null)?.map(([line, end, rule, message, values]) => ({ line, end, rule, message, values })) ?? null;
      // Histories are long, so only the latest used stay in memory.
      if (live.recent.size >= KEEP) live.recent.delete(live.recent.keys().next().value!);
      live.recent.set(key, r);
    }
    return r;
  }

  /** The versions among these that the tool can read, and those it hasn't yet. */
  private sort(tool: Tool, states: Iterable<FileState>) {
    const all = new Map<string, Version>();
    for (const s of states) if (this.applies(tool, s)) { const key = keyOf(s); if (!all.has(key)) all.set(key, { key, blob: s.blob, name: base(s.path), size: s.size }); }
    const done = this.live.get(tool.id)?.done;
    return { all, left: [...all.values()].filter((v) => !done?.has(v.key)) };
  }
  private wanted(tool: Tool, ctx: Ctx, change: boolean) {
    const shown = ctx.by("file").nodes().map((n) => n.state);
    if (change) shown.push(...ctx.at({ from: ctx.window.from - 1, to: ctx.window.from - 1 }).by("file").nodes().map((n) => n.state));
    // Newest first: recent history is what people look at most.
    const past = ctx.files().flatMap((f) => f.states).sort((a, b) => b.pos - a.pos);
    return { shown: this.sort(tool, shown), past: this.sort(tool, past) };
  }

  /** The line a panel shows about the tools behind it. */
  async job(ctx: Ctx, ids: string[], change: boolean): Promise<Job> {
    const parts: string[] = [];
    let running = false, canRun = false, showing = false;
    for (const id of ids) {
      const trouble = await this.ready(id);
      if (trouble) { parts.push(trouble); continue; }
      const tool = this.tools.get(id)!, work = this.jobs.get(id), { shown, past } = this.wanted(tool, ctx, change);
      const time = (v: Version[]) => { const p = this.pace.get(id); return p === undefined ? "" : `, about ${duration(v.reduce((s, x) => s + x.size, 0) * p)}`; };
      const n = (x: number, what: string) => `${x.toLocaleString("en")} ${what}${x === 1 ? "" : "s"}`;
      const bad = [...shown.all.keys()].filter((k) => this.live.get(id)!.bad.has(k)).length;
      const failed = bad ? ` It couldn't read ${n(bad, "file")}.` : "";
      if (work && (work.queue.length || work.busy.size) && !work.stop.signal.aborted) {
        running = true;
        parts.push(`Checking with ${tool.name}: ${n(work.queue.length + work.busy.size, "file version")} to go${time(work.queue)}.`);
      } else if (work?.error && past.left.length) { canRun = showing = true; parts.push(work.error); }
      else if (!past.all.size) parts.push(`${tool.name} can't read any of these files.`);
      else if (shown.left.length) {
        canRun = showing = true;
        parts.push(`${tool.name} hasn't checked ${shown.left.length === shown.all.size ? "these files" : `${shown.left.length.toLocaleString("en")} of these files`} yet${time(shown.left)}.${failed}`);
      } else if (past.left.length) {
        canRun = true;
        parts.push(`Checked with ${tool.name}.${failed} ${n(past.left.length, "older version")} not checked${time(past.left)}, so other points on the timeline will have gaps.`);
      } else if (failed) parts.push(`${tool.name}:${failed}`);
    }
    return { running, canRun, label: parts.join(" "), action: showing ? undefined : "Check all history" };
  }

  /** Start on what's shown or, once that's done, on all of its history. */
  async run(ctx: Ctx, ids: string[], change: boolean, on: boolean) {
    const plans: { id: string; shown: Version[]; past: Version[] }[] = [];
    for (const id of ids) {
      if (!on) { this.stop(id); continue; }
      if (await this.ready(id)) continue;
      const w = this.wanted(this.tools.get(id)!, ctx, change);
      plans.push({ id, shown: w.shown.left, past: w.past.left });
    }
    const showing = plans.some((p) => p.shown.length);
    for (const p of plans) this.start(p.id, showing ? p.shown : p.past);
  }

  stop(id: string) { const w = this.jobs.get(id); if (w) { w.stop.abort(); w.queue = []; } }

  private start(id: string, versions: Version[]) {
    let w = this.jobs.get(id);
    // A job still finishing its last files takes on the new list.
    if (!w?.busy.size || w.stop.signal.aborted) this.jobs.set(id, (w = { queue: [], busy: new Set(), workers: 0, stop: new AbortController(), error: null, worked: false, failed: [], why: "" }));
    w.error = null;
    w.queue = versions.filter((v) => !w.busy.has(v.key));
    while (w.workers < AT_ONCE && w.queue.length) { w.workers++; this.work(id, w); }
  }

  private async work(id: string, w: Work) {
    const tool = this.tools.get(id)!, live = this.live.get(id)!;
    try {
      while (w.queue.length && !w.stop.signal.aborted) {
        const batch: Version[] = [];
        for (let bytes = 0; w.queue.length && batch.length < BATCH_FILES && (!batch.length || bytes + w.queue[0].size <= BATCH_BYTES); ) { bytes += w.queue[0].size; batch.push(w.queue.shift()!); }
        for (const v of batch) w.busy.add(v.key);
        const began = performance.now();
        try { await this.check(tool, live, w, batch); } finally { for (const v of batch) w.busy.delete(v.key); }
        const ms = (performance.now() - began) / w.workers / Math.max(1, batch.reduce((s, v) => s + v.size, 0)), before = this.pace.get(id);
        if (!w.stop.signal.aborted) this.pace.set(id, before === undefined ? ms : before * 0.8 + ms * 0.2);
      }
    } catch (e) { w.queue = []; w.error = (e as Error).message; }
    // If nothing worked, the tool is at fault, not the files: don't write them off.
    if (--w.workers === 0 && w.failed.length && !w.worked && !w.stop.signal.aborted) w.error ??= `${tool.name} failed: ${w.why}`;
  }

  /** Check a batch. If the tool chokes, halve it until the bad file is found. */
  private async check(tool: Tool, live: Live, w: Work, batch: Version[]): Promise<void> {
    let found: Map<string, Reading[]>;
    try { found = await runTool(this.root, tool, batch, w.stop.signal); }
    catch (e) {
      if (w.stop.signal.aborted) return;
      if (batch.length > 1) {
        const half = batch.length >> 1;
        await this.check(tool, live, w, batch.slice(0, half));
        return this.check(tool, live, w, batch.slice(half));
      }
      w.failed.push(batch[0]);
      w.why = (e as Error).message;
      if (!w.worked && w.failed.length >= 3) throw new Error(`${tool.name} failed: ${w.why}`);
      if (w.worked) this.save(live, w.failed.splice(0).map((v) => [v.key, null]));
      return;
    }
    if (w.stop.signal.aborted) return;
    w.worked = true;
    this.save(live, [...w.failed.splice(0).map((v) => [v.key, null] as [string, null]), ...found]);
  }

  private save(live: Live, rows: [string, Reading[] | null][]) {
    const q = this.db.query("INSERT OR REPLACE INTO readings VALUES (?, ?, ?)");
    this.db.transaction(() => { for (const [key, r] of rows) q.run(live.id, key, JSON.stringify(r && r.map((x) => [x.line, x.end, x.rule, x.message, x.values]))); })();
    for (const [key, r] of rows) { live.done.add(key); if (!r) live.bad.add(key); }
  }
}

const lastLine = (s: string) => s.trim().split("\n").pop()!.slice(0, 300) || "it gave no reason";

/**
 * Run a tool once over some versions. They are written to a private folder
 * outside the repository, so the repository's own config can't take part.
 */
export async function runTool(root: string, tool: Tool, batch: Pick<Version, "key" | "blob" | "name">[], signal: AbortSignal): Promise<Map<string, Reading[]>> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-lantern-")));
  folders.add(dir);
  try {
    // One folder each, since names repeat. Valid module names, because linters check.
    const paths = batch.map((v, i) => join(dir, `f${i}`, v.name));
    const at = new Map<string, number[]>();
    batch.forEach((v, i) => { const l = at.get(v.blob); if (l) l.push(i); else at.set(v.blob, [i]); });
    await readBlobs(root, [...at.keys()], async (sha, text) => { for (const i of at.get(sha)!) await Bun.write(paths[i], text); });
    signal.throwIfAborted();
    const p = Bun.spawn(tool.command.flatMap((a) => (a === "{files}" ? paths : [a])), { cwd: dir, stdin: "ignore", stdout: "pipe", stderr: "pipe", signal, timeout: TIMEOUT, killSignal: "SIGKILL" });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    signal.throwIfAborted();
    if (p.signalCode) throw new Error("it was stopped after two minutes, or crashed");
    // Linters exit with 1 when they find something.
    if (code !== 0 && !(code === 1 && out.trim())) throw new Error(lastLine(err).replaceAll(`${dir}/`, ""));
    const index = new Map(paths.map((f, i) => [f, i]));
    const found = new Map<string, Reading[]>(batch.map((v) => [v.key, []]));
    const metrics = Object.values(tool.metrics);
    for (const r of parse(tool, out)) {
      const i = index.get(resolve(dir, r.file.startsWith("file:") ? fileURLToPath(r.file) : r.file));
      if (i === undefined) continue;
      const line = Math.max(1, Number(r.line) || 1);
      found.get(batch[i].key)!.push({
        line, end: Math.max(line, Number(r.end) || line), rule: r.rule ?? "", message: (r.message ?? "").replaceAll(`${dir}/`, "").slice(0, 500),
        values: metrics.map((m) => { const v = m.value === undefined ? NaN : Number(r.value(m.value) ?? NaN); return Number.isFinite(v) ? v : null; }),
      });
    }
    return found;
  } finally { rmSync(dir, { recursive: true, force: true }); folders.delete(dir); }
}

function parse(tool: Tool, out: string): Raw[] {
  const { read } = tool;
  if (typeof read === "function") return read(out).map((r) => ({ ...r, value: (k) => r.values?.[k] }));
  if (read.format === "sarif") return parseSarif(out);
  const rows = parseCsv(out).slice(read.header ? 1 : 0);
  return rows.filter((r) => r.length > read.file).map((r) => ({
    file: r[read.file], line: Number(r[read.line]), end: read.end === undefined ? undefined : Number(r[read.end]),
    rule: read.rule === undefined ? undefined : r[read.rule], message: read.message === undefined ? undefined : r[read.message],
    value: (k) => (r[Number(k)]?.trim() ? r[Number(k)] : null),
  }));
}

/** SARIF 2.1: the format most linters and scanners can write. */
export function parseSarif(text: string): Raw[] {
  const doc = JSON.parse(text);
  if (!Array.isArray(doc.runs)) throw new Error("its output isn't SARIF");
  return doc.runs.flatMap((run: any) => (run.results ?? []).flatMap((r: any) => {
    const where = r.locations?.[0]?.physicalLocation;
    if (!where?.artifactLocation?.uri || r.suppressions?.length) return [];
    const uri: string = where.artifactLocation.uri;
    return [{
      file: uri.startsWith("file:") ? uri : decodeURIComponent(uri), line: where.region?.startLine ?? 1, end: where.region?.endLine,
      rule: r.ruleId ?? r.rule?.id ?? run.tool?.driver?.rules?.[r.ruleIndex]?.id ?? "", message: r.message?.text ?? r.message?.markdown ?? "", value: () => null,
    }];
  }));
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); if (row.length > 1 || row[0]) rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

/** The innermost function at a line, so nothing is counted for both a function and the one around it. */
export function functionAt(syms: Sym[], line: number): Sym | undefined {
  let best: Sym | undefined;
  for (const s of syms) if (s.kind === "function" && s.start < line && line <= s.end && (!best || s.start >= best.start)) best = s;
  return best;
}
const split = new WeakMap<Reading[], { syms: Sym[]; by: Map<string, Reading[]> }>();
function readingsOf(rows: Reading[], n: Node, ctx: Ctx): Reading[] {
  if (!n.sym) return rows;
  if (n.kind === "class") return rows.filter((r) => n.sym!.start < r.line && r.line <= n.sym!.end);
  const syms = ctx.repo.symbols(n.state);
  let s = split.get(rows);
  if (s?.syms !== syms) {
    s = { syms, by: new Map() };
    for (const r of rows) { const f = functionAt(syms, r.line); if (f) { const l = s.by.get(f.name); if (l) l.push(r); else s.by.set(f.name, [r]); } }
    split.set(rows, s);
  }
  return s.by.get(n.sym.name) ?? [];
}

/** A tool's numbers as ordinary metrics, usable in every lens. */
export function toolMetrics(tool: Tool): Metric[] {
  return Object.entries(tool.metrics).map(([key, m], i) => {
    const rule = m.rule === undefined ? null : new RegExp(m.rule);
    return {
      id: `${tool.id}-${key}`, name: `${m.name} (${tool.name})`, description: m.description, kind: "state", type: "number", unit: m.unit, tool: tool.id, total: m.combine,
      compute(n, ctx) {
        const all = ctx.repo.tools?.readings(tool.id, n.state);
        if (!all) return null;
        const mine = readingsOf(all, n, ctx).filter((r) => !rule || rule.test(r.rule));
        if (m.value === undefined) return mine.length;
        const v = mine.map((r) => r.values[i]).filter((x) => x !== null);
        if (!v.length) return null;
        if (m.combine === "max") return v.reduce((a, b) => Math.max(a, b));
        const sum = v.reduce((a, b) => a + b, 0);
        return m.combine === "mean" ? sum / v.length : sum;
      },
    };
  });
}
