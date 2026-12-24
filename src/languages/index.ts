import type { Node } from "web-tree-sitter";

/**
 * To support a language: `bun add` its tree-sitter grammar (the package must
 * ship a .wasm) and describe its node types here.
 */
export interface Language {
  id: string;
  /** Bump when the rules below change, so cached results are thrown away. */
  version: number;
  extensions: string[];
  wasm: string;
  functions: string[];
  classes: string[];
  /** Nodes that add a path through the code. */
  branches: string[];
  /** Which rules in refs.ts read its calls, types and imports. Leave out if there are none. */
  family?: "c" | "js" | "python";
  /** Name of a function or class node; null to skip it. */
  name(node: Node): string | null;
}

const field = (n: Node) => n.childForFieldName("name")?.text ?? null;

const cName = (n: Node): string | null => {
  if (n.type !== "function_definition") {
    if (!n.childForFieldName("body")) return null;
    // `typedef struct { ... } name;`
    return field(n) ?? (n.parent?.type === "type_definition" ? n.parent.childForFieldName("declarator")?.text ?? null : null);
  }
  let d = n.childForFieldName("declarator");
  while (d && d.type !== "function_declarator") d = d.childForFieldName("declarator") ?? d.namedChildren.find((c) => c?.type.endsWith("declarator")) ?? null;
  return d?.childForFieldName("declarator")?.text.replace(/\s+/g, " ") ?? null;
};

/** Names functions held in variables and properties: `const f = () => ...`. */
const jsName = (n: Node): string | null => {
  const own = field(n);
  if (own) return own;
  const p = n.parent;
  if (p?.type === "variable_declarator" || p?.type === "public_field_definition" || p?.type === "field_definition") return p.childForFieldName("name")?.text ?? p.childForFieldName("property")?.text ?? null;
  if (p?.type === "pair") return p.childForFieldName("key")?.text ?? null;
  return null;
};

const cBranches = ["if_statement", "for_statement", "for_range_loop", "while_statement", "do_statement", "case_statement", "conditional_expression", "catch_clause"];
const jsFunctions = ["function_declaration", "generator_function_declaration", "method_definition", "arrow_function", "function_expression"];
const jsBranches = ["if_statement", "for_statement", "for_in_statement", "while_statement", "do_statement", "switch_case", "ternary_expression", "catch_clause"];

export const languages: Language[] = [
  { id: "c", family: "c", version: 2, extensions: ["c"], wasm: "tree-sitter-c/tree-sitter-c.wasm",
    functions: ["function_definition"], classes: ["struct_specifier"], branches: cBranches, name: cName },
  // .h goes to the C++ grammar, which also reads nearly all C headers.
  { id: "cpp", family: "c", version: 2, extensions: ["cpp", "cc", "cxx", "hpp", "hh", "hxx", "h", "ino"], wasm: "tree-sitter-cpp/tree-sitter-cpp.wasm",
    functions: ["function_definition"], classes: ["class_specifier", "struct_specifier"], branches: cBranches, name: cName },
  { id: "python", family: "python", version: 1, extensions: ["py"], wasm: "tree-sitter-python/tree-sitter-python.wasm",
    functions: ["function_definition"], classes: ["class_definition"],
    branches: ["if_statement", "elif_clause", "for_statement", "while_statement", "except_clause", "conditional_expression", "case_clause", "boolean_operator"], name: field },
  { id: "typescript", family: "js", version: 2, extensions: ["ts", "mts", "cts"], wasm: "tree-sitter-typescript/tree-sitter-typescript.wasm",
    functions: jsFunctions, classes: ["class_declaration", "abstract_class_declaration", "interface_declaration"], branches: jsBranches, name: jsName },
  { id: "tsx", family: "js", version: 2, extensions: ["tsx", "jsx", "js", "mjs", "cjs"], wasm: "tree-sitter-typescript/tree-sitter-tsx.wasm",
    functions: jsFunctions, classes: ["class_declaration", "abstract_class_declaration", "interface_declaration"], branches: jsBranches, name: jsName },
];

const byExt = new Map(languages.flatMap((l) => l.extensions.map((e) => [e, l] as const)));
export const extension = (path: string) => /\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? "";
export const languageOf = (path: string): Language | undefined => byExt.get(extension(path));
