import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Lens, Metric, MetricReader, Pattern, Tool } from "./api.ts";
import { toolMetrics } from "./tools.ts";

/**
 * Lenses, metrics, tools and patterns are found by scanning folders, so adding one means adding
 * a file. Yours can live in ~/.config/git-lantern/{lenses,metrics,tools,patterns}. We never
 * load code or commands from the repository being examined.
 */
export const userDir = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "git-lantern");

async function scan<T extends { id: string }>(kind: string): Promise<Map<string, T>> {
  const found = new Map<string, T>();
  for (const dir of [join(import.meta.dir, "..", kind), join(userDir, kind)]) {
    if (!existsSync(dir)) continue;
    for (const file of [...new Bun.Glob("[!_]*.ts").scanSync({ cwd: dir })].sort()) {
      try {
        const mod = (await import(join(dir, file))).default;
        for (const x of [mod].flat() as T[]) if (x?.id) found.set(x.id, x);
      } catch (e) { console.error(`Skipped ${join(dir, file)}: ${(e as Error).message}`); }
    }
  }
  return found;
}

export async function loadRegistry() {
  const metrics = await scan<Metric>("metrics");
  const lenses = await scan<Lens>("lenses");
  const tools = await scan<Tool>("tools");
  const patterns = await scan<Pattern>("patterns");
  for (const t of tools.values()) {
    try {
      if (!t.command?.includes("{files}")) throw new Error('its command needs "{files}"');
      for (const m of toolMetrics(t)) metrics.set(m.id, m);
    } catch (e) { console.error(`Skipped the tool "${t.id}": ${(e as Error).message}`); tools.delete(t.id); }
  }
  const get = (id: string | Metric) => { if (typeof id !== "string") return id; const m = metrics.get(id); if (!m) throw new Error(`Unknown metric "${id}"`); return m; };
  const reader: MetricReader = {
    get,
    read(id, nodes, ctx, change = false) {
      const m = get(id);
      const now = nodes.map((n) => m.compute(n, ctx));
      if (!change || m.type !== "number") return now;
      if (m.kind === "activity") {
        const { from, to } = ctx.window;
        const earlier = ctx.at({ from: from - (to - from) - 1, to: from - 1 });
        return nodes.map((n, i) => Number(now[i] ?? 0) - Number(m.compute(n, earlier) ?? 0));
      }
      const start = ctx.at({ from: ctx.window.from - 1, to: ctx.window.from - 1 });
      const old = new Map(start.nodes().map((n) => [n.id, n]));
      return nodes.map((n, i) => { const o = old.get(n.id); return Number(now[i] ?? 0) - Number(o ? (m.compute(o, start) ?? 0) : 0); });
    },
  };
  return { metrics, lenses, tools, patterns, reader };
}
