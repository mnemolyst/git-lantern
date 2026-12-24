import type { Shape } from "../../core/api.ts";

/** What a renderer can ask of the panel it's in. */
export interface Env {
  legend(els: HTMLElement[]): void;
  tip(e: MouseEvent, title: string, lines: string[]): void;
  untip(): void;
  select(item: { id: string; label: string } | null): void;
  focus(id: string): void;
  /** Whether an item should stand out: it's selected or picked, or nothing is. */
  lit(id: string, label: string): boolean;
  /** Pick these results, to use in other panels. "add" adds or removes one. */
  pick(ids: string[], add?: boolean): void;
  menu(e: MouseEvent, item: { id: string; label: string; linked?: string[] }): void;
}
/** Draws one shape. update() then resize() are called on new data; select() when the highlight moves. */
export interface View {
  update(data: Shape): void;
  resize(w: number, h: number): void;
  select(): void;
  destroy(): void;
}
export type Of<S extends Shape["shape"]> = Extract<Shape, { shape: S }>;
export interface Target { id: string; label: string; title: string; lines: string[];
  /** Ids of what it's directly linked to. */ linked?: string[] }
