/** The things you can add to git-lantern: metrics and lenses, plus outside tools. See docs/adding-a-lens.md. */
import type { Question } from "../llm/asker.ts";
import type { Structure } from "./structure.ts";
import type { Ctx, Node } from "./repo.ts";
export type { Ctx, Node, NodeEdit } from "./repo.ts";
export { eachRun } from "./repo.ts";
export type { Link, LinkKind, Structure } from "./structure.ts";

type Value = number | string | null;

/** One number (or category) per file or function. Usable for size, color, height and axes in every lens. */
export interface Metric {
  id: string;
  name: string;
  description: string;
  /** `state`: true at the end of the window. `activity`: adds up over the window. */
  kind: "state" | "activity";
  type: "number" | "category" | "time";
  unit?: string;
  /** Needs parsed functions and classes. */
  needsSymbols?: boolean;
  /** Comes from an outside tool, which has to be run first. */
  tool?: string;
  /** Comes from a model's answers, which have to be asked for first. */
  question?: Question;
  /** How several files or functions make one number, for drawing it over time. Default: sum. */
  total?: "sum" | "mean" | "max";
  compute(node: Node, ctx: Ctx): Value;
  /** For categories: a fixed order, so each keeps its color. */
  categories?(ctx: Ctx): string[];
}
export const defineMetric = (m: Metric) => m;

/** A program that reads source files and reports on lines. Each file version is checked once and remembered. */
export interface Tool {
  id: string;
  name: string;
  /** What to tell someone who doesn't have it. */
  install: string;
  /** Lower case, without the dot. */
  extensions: string[];
  /** Program and arguments. "{files}" becomes the paths to check. No shell is involved. */
  command: string[];
  /** Prints the version, so an upgrade starts afresh. Default: the program with --version. */
  version?: string[];
  /** How to read what it prints. CSV columns count from 0. A function can read anything else. */
  read:
    | { format: "sarif" }
    | { format: "csv"; header?: boolean; file: number; line: number; end?: number; rule?: number; message?: number }
    | ((output: string) => { file: string; line: number; end?: number; rule?: string; message?: string; values?: Record<string, number> }[]);
  /** Reports problems worth listing. Assumed for SARIF, and for CSV with a message. */
  findings?: boolean;
  /** The numbers to take from it. */
  metrics: Record<string, {
    name: string; description: string; unit?: string;
    /** CSV column, or key in `values`. Leave out to count findings. */
    value?: number | string;
    /** How several functions make up a file. Default: sum. */
    combine?: "sum" | "max" | "mean";
    /** Only count findings whose rule matches this regular expression. */
    rule?: string;
  }>;
}
export const defineTool = (t: Tool) => t;

/** One place where a pattern was found. */
export interface Found {
  /** What this one is about, such as the type or function at its centre. */
  name: string;
  /** What gives it away, in plain words. */
  why: string;
  /** Everything that takes part, most important first, and what each does in it. */
  parts: { id: string; role: string }[];
}
/** A design pattern and how to spot it. Goes by names and links, so it finds likely places, not certain ones. */
export interface Pattern {
  id: string;
  name: string;
  /** What it is and what it's good for, for someone who has never heard of it. */
  description: string;
  find(s: Structure): Found[];
}
export const definePattern = (p: Pattern) => p;

export type Setting =
  | { type: "metric"; label: string; default: string; numeric?: boolean; optional?: boolean }
  | { type: "select"; label: string; default: string; options: Record<string, string> }
  | { type: "number"; label: string; default: number; min?: number; max?: number; step?: number }
  | { type: "bool"; label: string; default: boolean }
  | { type: "text"; label: string; default: string }
  /** A model to ask. Empty means the first one available. */
  | { type: "model"; label: string; default: string }
  /** A tool that gives findings. Empty means the first one. */
  | { type: "tool"; label: string; default: string }
  /** A kind of design pattern. Empty means all of them. */
  | { type: "pattern"; label: string; default: string };
type Settings = Record<string, any>;

export interface Lens {
  id: string;
  name: string;
  /** The question this lens answers, in plain words. Shown in the gallery. */
  question: string;
  category: "Shape" | "Structure" | "People" | "Time" | "Risk" | "Relations" | "Code" | "Ask";
  /** Decides which renderers draw it. A list if the settings or the focus decide. All but table, code and text have 2D and 3D. */
  shape: Shape["shape"] | Shape["shape"][];
  /** Ignore the focus and always look at the whole repository. */
  wholeRepo?: boolean;
  needsSymbols?: boolean;
  settings?: Record<string, Setting>;
  /** Ready-made variations, listed alongside the lens. */
  presets?: { name: string; question: string; settings: Settings }[];
  compute(ctx: Ctx, settings: Settings, metrics: MetricReader): Shape | Promise<Shape>;
  /** The versions it will show, if that's more than the files and functions at the window's end. Questions are asked about these. */
  versions?(ctx: Ctx, settings: Settings): Node[];
  /** Start or stop slow work, when the user asks for it. compute() must never start it by itself; it reports on it through `job`. */
  run?(ctx: Ctx, settings: Settings, on: boolean): Promise<void>;
}
export const defineLens = (l: Lens) => l;

export interface MetricReader {
  get(id: string | Metric): Metric;
  /** Values for these nodes. `change` compares with the start of the window (or the window before it). */
  read(id: string | Metric, nodes: Node[], ctx: Ctx, change?: boolean): Value[];
}

/** Slow work behind a lens: shown as a line with a Run or Stop button. */
export interface Job {
  running: boolean; canRun: boolean; label: string;
  /** Shows an Allow button in place of Run: the id of a service that must be allowed first. */
  allow?: string;
  /** What the button says. Default: Run. */
  action?: string;
}
export interface Axis { label: string; type: Metric["type"]; unit?: string; change?: boolean; categories?: string[] }
export interface Item { id: string; name: string; label: string; path: string[] }
export type Shape = { note?: string; job?: Job;
  /** Still working on it, this far along (0 to 1). The panel asks again soon. */ pending?: number } & (
  | { shape: "tree"; items: (Item & { size: number; color: Value; height: number | null })[]; layout: string; size: Axis; color: Axis; height: Axis }
  | { shape: "series"; x: number[]; keys: string[]; values: number[][]; unit: string; ordered?: boolean;
      /** What an ordered series counts, for its legend. Default: Written. */ label?: string;
      /** False draws lines, for things that can't be added up. */ stacked?: boolean }
  | { shape: "points"; items: (Item & { x: number; y: number; z: number; size: number })[]; x: Axis; y: Axis; z: Axis; size: Axis; log: boolean }
  | { shape: "graph"; nodes: (Item & { size: number; group: string; /** First line of its tooltip. */ note?: string })[]; /** Links point from source to target. */ directed?: boolean; links: { source: string; target: string; weight: number; label: string }[] }
  | { shape: "table"; columns: { key: string; label: string; type: "text" | "number" | "time" | "spark" }[]; rows: Record<string, any>[] }
  /** Each node hangs off an earlier one: `parent` is its place in the list, -1 for the root. */
  | { shape: "branches"; nodes: { parent: number; id?: string; name: string; label: string; kind: string; size: number; note?: string }[]; /** Order of the kinds, for colors. */ kinds: string[] }
  | { shape: "text"; title: string; blocks: { heading?: string; text: string; /** Shown as supporting detail. */ small?: boolean }[]; /** Things it talks about. */ links: { id: string; name: string; note?: string }[] }
  | { shape: "code"; by: string; title: string; start: number; lines: string[]; owners: number[]; commits: Record<number, { sha: string; author: string; time: number; subject: string }>; authors: string[] }
);
