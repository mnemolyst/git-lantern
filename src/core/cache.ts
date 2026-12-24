import { Database } from "bun:sqlite";
import { deserialize, serialize } from "bun:jsc";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { MODEL_VERSION, indexRepo } from "./indexer.ts";
import type { Model, Sym } from "./types.ts";

/** Everything we write goes here, never into the repository being examined. */
export const cacheDir = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "git-lantern");

export async function loadModel(root: string, head: string, progress: (d: number, t: number) => void): Promise<Model> {
  mkdirSync(cacheDir, { recursive: true });
  const file = Bun.file(join(cacheDir, `${Bun.hash(root).toString(16)}.model`));
  let old: Model | undefined;
  if (await file.exists()) {
    try {
      const m = deserialize(await file.arrayBuffer()) as Model;
      if (m.version === MODEL_VERSION && m.head === head && m.root === root) return m;
      old = m;
    } catch { /* unreadable cache: rebuild it */ }
  }
  const m = await indexRepo(root, progress, old);
  await Bun.write(file, serialize(m));
  return m;
}

/** Answers from models can take hours to collect, so they get a file of their own. */
export const answersDb = () => openDb("answers.sqlite");
/** What outside tools said about file versions. */
export const toolsDb = () => openDb("tools.sqlite");

function openDb(name: string): Database {
  mkdirSync(cacheDir, { recursive: true });
  const db = new Database(join(cacheDir, name));
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA busy_timeout = 3000");
  return db;
}

/** Parsed symbols by blob hash, shared by every repository. */
export class SymbolCache {
  private db: Database;
  constructor(path = join(cacheDir, "symbols.sqlite")) {
    if (path !== ":memory:") mkdirSync(cacheDir, { recursive: true });
    this.db = new Database(path);
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("PRAGMA busy_timeout = 3000");
    this.db.run("CREATE TABLE IF NOT EXISTS symbols (key TEXT PRIMARY KEY, data TEXT NOT NULL)");
    this.db.run("CREATE TABLE IF NOT EXISTS info (key TEXT PRIMARY KEY, data TEXT NOT NULL)");
  }
  get(key: string): Sym[] | null {
    const row = this.db.query("SELECT data FROM symbols WHERE key = ?").get(key) as { data: string } | null;
    return row && JSON.parse(row.data);
  }
  /** What structure.ts found in a file version. */
  getInfo(key: string): unknown {
    const row = this.db.query("SELECT data FROM info WHERE key = ?").get(key) as { data: string } | null;
    return row && JSON.parse(row.data);
  }
  putInfo(rows: [string, unknown][]) {
    const q = this.db.query("INSERT OR REPLACE INTO info VALUES (?, ?)");
    this.db.transaction(() => { for (const [k, v] of rows) q.run(k, JSON.stringify(v)); })();
  }
  putAll(rows: [string, Sym[]][]) {
    const q = this.db.query("INSERT OR REPLACE INTO symbols VALUES (?, ?)");
    this.db.transaction(() => { for (const [k, v] of rows) q.run(k, JSON.stringify(v)); })();
  }
}
