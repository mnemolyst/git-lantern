import type { Lens, Metric } from "../core/api.ts";
import type { Scope } from "../core/repo.ts";

export interface RepoInfo {
  name: string; id: string; shallow: boolean; filter: string;
  commits: { id: number; time: number; author: number; subject: string }[];
  authors: string[];
  metrics: Omit<Metric, "compute" | "categories">[];
  tools: { id: string; name: string; findings: boolean }[];
  lenses: Omit<Lens, "compute" | "run">[];
}

/** Everything the panels share. Change it with set(); listen with on(). */
export const state = {
  repo: null as unknown as RepoInfo,
  window: { from: 0, to: 0 },
  scope: { kind: "repo", id: "repo", label: "" } as Scope,
  filter: "",
  /** The highlighted item, in every panel at once. */
  selected: null as { id: string; label: string } | null,
  theme: "light" as "light" | "dark",
};
type Key = keyof typeof state;
const listeners = new Set<(changed: Set<Key>) => void>();

export function on(f: (changed: Set<Key>) => void) { listeners.add(f); return () => { listeners.delete(f); }; }
export function set(patch: Partial<typeof state>) {
  Object.assign(state, patch);
  const changed = new Set(Object.keys(patch) as Key[]);
  for (const f of [...listeners]) f(changed);
}

export async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const data: any = await r.json();
  if (!r.ok) throw new Error(data.error ?? r.statusText);
  return data;
}

export const store = {
  key: (k: string) => `git-lantern:${state.repo.id}:${k}`,
  get<T>(k: string): T | null { try { return JSON.parse(localStorage.getItem(this.key(k)) ?? "null"); } catch { return null; } },
  put(k: string, v: unknown) { try { localStorage.setItem(this.key(k), JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};

/** Make something the focus. Pass the id; the server fills in the rest. */
export async function focusOn(id: string) {
  const { scope } = await post<{ scope: Scope }>("/api/activity", { window: state.window, scope: id, filter: state.filter });
  // Lenses show a function among its neighbours, so point it out.
  set({ scope, selected: scope.kind === "function" ? { id: scope.id, label: scope.label } : null });
}

/** Does an item have to do with the selection? A file relates to its folder and its functions. */
export function related(id: string, label: string): boolean {
  const s = state.selected;
  if (!s || !id) return true;
  if (id === s.id || id.startsWith(s.id + ":") || s.id.startsWith(id + ":")) return true;
  if (s.id.startsWith("d:")) return label.startsWith(s.label + "/");
  return id.startsWith("d:") && s.label.startsWith(label + "/");
}
