import { Language as Grammar, Parser, type Node, type TreeCursor } from "web-tree-sitter";
import { type Language } from "../languages/index.ts";
import type { Sym } from "./types.ts";

const ready = new Map<string, Promise<Parser>>();
let init: Promise<void> | undefined;

function parserFor(lang: Language): Promise<Parser> {
  let p = ready.get(lang.id);
  if (!p) {
    p = (async () => {
      await (init ??= Parser.init());
      const parser = new Parser();
      parser.setLanguage(await Grammar.load(Bun.fileURLToPath(import.meta.resolve(lang.wasm))));
      return parser;
    })();
    ready.set(lang.id, p);
  }
  return p;
}

/** Bump when Sym changes, so cached results are thrown away. */
const FORMAT = 2;
export const symbolKey = (blob: string, lang: Language) => `${blob}:${lang.id}:${lang.version}:${FORMAT}`;

/** Called for every node, with the functions and classes around it, outermost first. */
export type Visit = (type: string, cursor: TreeCursor, around: Sym[]) => void;

/** Find the functions and classes in a source file. */
export async function parseSymbols(text: string, lang: Language, each?: Visit): Promise<Sym[]> {
  const parser = await parserFor(lang);
  const tree = parser.parse(text);
  if (!tree) return [];
  const functions = new Set(lang.functions), classes = new Set(lang.classes), branches = new Set(lang.branches);
  const out: Sym[] = [];
  const seen = new Map<string, number>();
  const cursor = tree.walk();
  // Iterative: generated code can nest deeper than the call stack.
  const open: { depth: number; sym: Sym }[] = [];
  let around: Sym[] = [], nested = 0;
  let depth = 0;
  const visit = () => {
    while (open.length && open[open.length - 1].depth >= depth) open.pop();
    const type = cursor.nodeType;
    const isFn = functions.has(type);
    if (isFn || classes.has(type)) {
      const node = cursor.currentNode;
      const short = lang.name(node);
      if (short) {
        const base = [...open.filter((o) => o.sym.kind === "class").slice(-1).map((o) => o.sym.name), short].join("::");
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        const sym: Sym = {
          name: n > 1 ? `${base}#${n}` : base, kind: isFn ? "function" : "class",
          start: node.startPosition.row, end: node.endPosition.row + 1, complexity: 1, branches: 0, params: isFn ? countParams(node) : 0, hash: Bun.hash(node.text).toString(36),
        };
        out.push(sym);
        open.push({ depth, sym });
      }
    } else if (branches.has(type)) {
      for (const o of open) { o.sym.branches++; o.sym.complexity++; }
    } else if (type === "&&" || type === "||") {
      for (const o of open) o.sym.complexity++;
    }
    if (each) {
      if (nested !== out.length || around.length !== open.length) { around = open.map((o) => o.sym); nested = out.length; }
      each(type, cursor, around);
    }
  };
  walk: while (true) {
    visit();
    if (cursor.gotoFirstChild()) { depth++; continue; }
    while (!cursor.gotoNextSibling()) {
      if (!cursor.gotoParent()) break walk;
      depth--;
    }
  }
  cursor.delete();
  tree.delete();
  return out;
}

/** Every named piece of the code from line `from` to `to`, outermost first, with how deep it sits. */
export async function walkSyntax(text: string, lang: Language, from: number, to: number, f: (node: Node, depth: number) => void) {
  const tree = (await parserFor(lang)).parse(text);
  if (!tree) return;
  const cursor = tree.walk();
  let depth = 0;
  walk: while (true) {
    const inside = cursor.startPosition.row < to && cursor.endPosition.row >= from;
    if (inside && cursor.nodeIsNamed && cursor.startPosition.row >= from && cursor.endPosition.row < to) f(cursor.currentNode, depth);
    if (inside && cursor.gotoFirstChild()) { depth++; continue; }
    while (!cursor.gotoNextSibling()) { if (!cursor.gotoParent()) break walk; depth--; }
  }
  cursor.delete();
  tree.delete();
}

function countParams(n: Node): number {
  let d: Node | null = n;
  while (d && !d.childForFieldName("parameters")) d = d.childForFieldName("declarator");
  return d?.childForFieldName("parameters")?.namedChildren.filter((c) => c && c.type !== "comment").length ?? 0;
}
