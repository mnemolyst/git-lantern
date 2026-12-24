import type { Node, TreeCursor } from "web-tree-sitter";
import type { Sym } from "../core/types.ts";

/**
 * What a piece of code mentions. `call` a function, `method` one on an object,
 * `new` creates a type, `take` and `give` have it as a parameter or result,
 * `hold` as a field, `use` in any other way, `base` extends it; `read` and
 * `write` a name that isn't local; `switch` lists the cases of a choice.
 */
export type RefKind = "call" | "method" | "new" | "take" | "give" | "hold" | "use" | "base" | "read" | "write" | "switch" | "callback";
export type Ref = [kind: RefKind, name: string, line: number];
export interface FileRefs {
  imports: string[];
  /** Variables at the top of the file. False when only declared here and defined elsewhere. */
  globals: Record<string, boolean>;
  /** Other names for types: `typedef struct redisObject robj`. */
  aliases: [name: string, of: string][];
  /** By function or class name; "" for code outside any, "=name" for the starting value of a global. */
  refs: Record<string, Ref[]>;
}
/** Bump when anything here changes, so cached results are thrown away. */
export const REFS_VERSION = 2;

type Add = (owner: string, kind: RefKind, name: string, node: Node) => void;
type Rule = (type: string, node: () => Node, owner: string, cls: string, add: Add, out: Collector) => void;

/** Gathers what one file mentions, leaving out names that turn out to be local. */
export class Collector {
  // No prototype: code is full of things called "constructor".
  readonly out: FileRefs = { imports: [], globals: Object.create(null), aliases: [], refs: Object.create(null) };
  private seen = new Set<string>();
  private locals = new Map<string, Set<string>>();
  constructor(private rule: Rule) {}
  local(owner: string, name: string) { const l = this.locals.get(owner); if (l) l.add(name); else this.locals.set(owner, new Set([name])); }
  add: Add = (owner, kind, name, node) => {
    const line = node.startPosition.row + 1;
    if (!name || name.length > 120) return;
    // Reads and writes are kept once each; calls once per line.
    const key = `${owner}\0${kind}\0${name}${kind === "read" || kind === "write" ? "" : `\0${line}`}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    (this.out.refs[owner] ??= []).push([kind, name, line]);
  };
  visit = (type: string, cursor: TreeCursor, around: Sym[]) => {
    let owner = "", cls = "";
    for (const s of around) { owner = s.name; if (s.kind === "class") cls = s.name; }
    let node: Node | undefined;
    this.rule(type, () => (node ??= cursor.currentNode), owner, cls, this.add, this);
  };
  done(): FileRefs {
    for (const [owner, list] of Object.entries(this.out.refs)) {
      const mine = this.locals.get(owner);
      if (mine) this.out.refs[owner] = list.filter(([k, n]) => !((k === "read" || k === "write") && mine.has(n)));
      const wrote = new Set(this.out.refs[owner].filter(([k]) => k === "write").map(([, n]) => n));
      if (wrote.size) this.out.refs[owner] = this.out.refs[owner].filter(([k, n]) => k !== "read" || !wrote.has(n));
    }
    return this.out;
  }
}

const field = (n: Node, name: string) => n.childForFieldName(name);
const last = (s: string) => s.replace(/<[\s\S]*$/, "").split(/::|\./).pop()!.trim();
/** `a.b[c].d = 1` changes `a`. */
function root(n: Node | null, ...fields: string[]): Node | null {
  while (n && !/^identifier$/.test(n.type)) n = fields.map((f) => field(n!, f)).find((x) => x) ?? (n.type === "parenthesized_expression" ? n.namedChildren[0] : null);
  return n;
}
/** The name inside `*name[3] = ...`, and whether it points at something. */
function declared(d: Node | null): { name: string; pointer: boolean; fn: boolean } | null {
  let pointer = false, fn = false;
  while (d) {
    if (d.type === "identifier" || d.type === "field_identifier" || d.type === "type_identifier") return { name: d.text, pointer, fn };
    if (d.type === "pointer_declarator" || d.type === "reference_declarator") pointer = true;
    if (d.type === "function_declarator") fn = true;
    d = field(d, "declarator") ?? d.namedChildren.find((c) => c && /declarator$|identifier$/.test(c.type)) ?? null;
  }
  return null;
}
const cType = (t: Node | null): string => !t ? "" : t.type === "type_identifier" ? t.text : t.type === "struct_specifier" || t.type === "class_specifier" ? (field(t, "name")?.text ?? "") : t.type === "qualified_identifier" || t.type === "template_type" ? last(t.text) : "";
const TOP = new Set(["translation_unit", "preproc_ifdef", "preproc_if", "preproc_else", "preproc_elif", "linkage_specification", "declaration_list", "namespace_definition"]);

const c: Rule = (type, node, owner, cls, add, out) => {
  switch (type) {
    case "preproc_include": { const p = field(node(), "path"); if (p?.type === "string_literal") out.out.imports.push(p.text.replace(/^["<]|[">]$/g, "")); return; }
    case "type_definition": {
      const n = node(), t = field(n, "type"), of = cType(t), name = field(n, "declarator");
      if (of && name?.type === "type_identifier" && name.text !== of) out.out.aliases.push([name.text, of]);
      return;
    }
    case "function_definition": { const n = node(), t = cType(field(n, "type")); if (t) add(owner, "give", t, n); return; }
    case "parameter_declaration": {
      if (!owner) return;
      const n = node(), t = cType(field(n, "type")), d = declared(field(n, "declarator"));
      if (t) add(owner, "take", t, n);
      if (d) out.local(owner, d.name);
      return;
    }
    case "field_declaration": {
      const n = node(), t = cType(field(n, "type")), d = declared(field(n, "declarator"));
      if (t && t !== cls) add(owner, "hold", t, n);
      if (d?.fn && d.pointer) add(owner, "callback", d.name, n);
      return;
    }
    case "base_class_clause": for (const x of node().namedChildren) if (x && cType(x)) add(owner, "base", cType(x), x); return;
    case "declaration": {
      const n = node(), t = cType(field(n, "type")), top = !owner && TOP.has(n.parent?.type ?? "");
      const extern = n.namedChildren.some((x) => x?.type === "storage_class_specifier" && x.text === "extern");
      for (const d of n.childrenForFieldName("declarator")) {
        const v = declared(d);
        if (!v || (v.fn && d?.type !== "init_declarator")) continue;
        const start = d?.type === "init_declarator" ? field(d, "value") : null;
        if (top) {
          out.out.globals[v.name] = out.out.globals[v.name] || !extern;
          if (t) { if (extern) add("", "use", t, n); else add(`=${v.name}`, v.pointer ? "hold" : "new", t, n); }
          if (start?.type === "initializer_list") for (const x of start.descendantsOfType("identifier")) if (x) add(`=${v.name}`, "read", x.text, x);
        } else {
          out.local(owner, v.name);
          if (t) add(owner, v.pointer ? "use" : "new", t, n);
          // `T *x = malloc(sizeof(*x))` makes a T.
          if (t && v.pointer && start && /alloc/i.test(start.text.slice(0, 200)) && /sizeof\s*\(?\s*\*/.test(start.text.slice(0, 200))) add(owner, "new", t, n);
        }
      }
      return;
    }
    case "call_expression": {
      const n = node(), f = field(n, "function");
      if (!f) return;
      const name = f.type === "field_expression" ? field(f, "field")?.text ?? "" : last(f.text.length > 200 ? "" : f.text);
      add(owner, f.type === "field_expression" ? "method" : "call", last(name), n);
      if (/alloc/i.test(name)) { const m = /sizeof\s*\(\s*(?:struct\s+)?([A-Za-z_]\w*)\s*\)/.exec(field(n, "arguments")?.text.slice(0, 300) ?? ""); if (m) add(owner, "new", m[1], n); }
      return;
    }
    case "new_expression": { const n = node(), t = cType(field(n, "type")); if (t) add(owner, "new", t, n); return; }
    case "assignment_expression": { const x = root(field(node(), "left"), "argument"); if (x) add(owner, "write", x.text, x); return; }
    case "update_expression": { const x = root(field(node(), "argument"), "argument"); if (x) add(owner, "write", x.text, x); return; }
    case "switch_statement": { const n = node(), cases = field(n, "body")?.namedChildren.filter((x) => x?.type === "case_statement").length ?? 0; add(owner, "switch", `${cases} ${(field(n, "condition")?.text ?? "").replace(/\s+/g, " ").slice(0, 60)}`, n); return; }
    case "identifier": if (owner) { const n = node(), p = n.parent; if (p?.type === "call_expression" && field(p, "function")?.id === n.id) return; add(owner, "read", n.text, n); } return;
  }
};

const JS_FN = /^(arrow_function|function_expression|function|class|generator_function)$/;
const js: Rule = (type, node, owner, cls, add, out) => {
  switch (type) {
    case "import_statement": case "export_statement": { const s = field(node(), "source"); if (s) out.out.imports.push(s.text.slice(1, -1)); return; }
    case "class_heritage": case "extends_type_clause": for (const x of node().descendantsOfType(["identifier", "type_identifier"])) if (x && !x.parent?.type.startsWith("type_arg")) add(owner, "base", x.text, x); return;
    case "type_identifier": {
      const n = node();
      if (/^(abstract_class|class|interface)_declaration$/.test(n.parent?.type ?? "")) return;
      for (let p = n.parent, up = 0; p && up < 8; p = p.parent, up++) {
        if (p.type === "class_heritage" || p.type === "extends_type_clause") return;
        if (/^(required|optional)_parameter$/.test(p.type)) { add(owner, "take", n.text, n); return; }
        if (p.type === "public_field_definition" || (p.type === "property_signature" && owner === cls && cls)) { add(owner, "hold", n.text, n); return; }
        const r = field(p, "return_type");
        if (r && r.startIndex <= n.startIndex && r.endIndex >= n.endIndex) { add(owner, "give", n.text, n); return; }
        if (/statement|_declaration$/.test(p.type)) break;
      }
      add(owner, "use", n.text, n);
      return;
    }
    case "method_signature": { const n = node(), k = field(n, "name"); if (cls && owner === cls && k) add(owner, "callback", k.text, n); return; }
    case "function_type": { const p = node().parent?.parent; if (cls && owner === cls && p?.type === "property_signature") add(owner, "callback", field(p, "name")?.text ?? "", p); return; }
    case "variable_declarator": {
      const n = node(), name = field(n, "name"), value = field(n, "value");
      if (!name) return;
      const names = name.type === "identifier" ? [name] : name.descendantsOfType(["identifier", "shorthand_property_identifier_pattern"]);
      const up = n.parent?.parent?.type, top = !owner && (up === "program" || up === "export_statement");
      for (const x of names) if (x) {
        if (!top) out.local(owner, x.text);
        else if (!value || !JS_FN.test(value.type)) out.out.globals[x.text] = true;
      }
      if (top && name.type === "identifier") {
        const t = field(n, "type")?.namedChildren[0], made = value?.type === "new_expression" ? field(value, "constructor") : null;
        if (made) add(`=${name.text}`, "new", last(made.text), n);
        else if (t?.type === "type_identifier") add(`=${name.text}`, value?.type === "object" ? "new" : "hold", t.text, n);
      }
      if (top && name.type === "identifier" && value && /^(object|array|new_expression)$/.test(value.type)) for (const x of value.descendantsOfType(["identifier", "shorthand_property_identifier"])) if (x) add(`=${name.text}`, "read", x.text, x);
      return;
    }
    case "formal_parameters": for (const x of node().descendantsOfType(["identifier", "shorthand_property_identifier_pattern"])) if (x) out.local(owner, x.text); return;
    case "arrow_function": { const x = field(node(), "parameter"); if (x) out.local(owner, x.text); return; }
    case "call_expression": {
      const n = node(), f = field(n, "function");
      if (f?.type === "identifier") {
        if (f.text === "require") { const a = field(n, "arguments")?.namedChildren[0]; if (a?.type === "string") out.out.imports.push(a.text.slice(1, -1)); }
        add(owner, "call", f.text, n);
      } else if (f?.type === "member_expression") add(owner, "method", field(f, "property")?.text ?? "", n);
      return;
    }
    case "new_expression": { const n = node(), k = field(n, "constructor"); if (k && k.text.length < 100) add(owner, "new", last(k.text), n); return; }
    case "jsx_opening_element": case "jsx_self_closing_element": { const n = node(), k = field(n, "name")?.text ?? ""; if (/^[A-Z]/.test(k)) add(owner, "call", last(k), n); return; }
    case "assignment_expression": case "augmented_assignment_expression": { const x = root(field(node(), "left"), "object"); if (x) add(owner, "write", x.text, x); return; }
    case "update_expression": { const x = root(field(node(), "argument"), "object"); if (x) add(owner, "write", x.text, x); return; }
    case "switch_statement": { const n = node(), cases = field(n, "body")?.namedChildren.filter((x) => x?.type === "switch_case").length ?? 0; add(owner, "switch", `${cases} ${(field(n, "value")?.text ?? "").slice(0, 60)}`, n); return; }
    case "identifier": case "shorthand_property_identifier": if (owner) { const n = node(), p = n.parent; if (p?.type === "call_expression" && field(p, "function")?.id === n.id) return; add(owner, "read", n.text, n); } return;
  }
};

const python: Rule = (type, node, owner, cls, add, out) => {
  switch (type) {
    case "import_statement": for (const x of node().namedChildren) if (x) out.out.imports.push((field(x, "name") ?? x).text); return;
    case "import_from_statement": {
      const n = node(), from = field(n, "module_name")?.text ?? "";
      out.out.imports.push(from);
      // `from package import module`
      for (const x of n.childrenForFieldName("name")) if (x) out.out.imports.push(`${from}${from.endsWith(".") ? "" : "."}${(field(x, "name") ?? x).text}`);
      return;
    }
    case "class_definition": for (const x of field(node(), "superclasses")?.namedChildren ?? []) if (x && /^(identifier|attribute)$/.test(x.type)) add(owner, "base", last(x.text), x); return;
    case "type": {
      const n = node(), p = n.parent;
      const kind: RefKind = p?.type === "typed_parameter" || p?.type === "typed_default_parameter" ? "take" : p?.type === "function_definition" ? "give" : owner === cls && cls ? "hold" : "use";
      for (const x of n.descendantsOfType("identifier")) if (x) add(owner, kind, x.text, x);
      return;
    }
    case "parameters": for (const x of node().namedChildren) { const y = !x ? null : x.type === "identifier" ? x : field(x, "name") ?? x.namedChildren[0]; if (y) out.local(owner, y.text); } return;
    case "assignment": case "augmented_assignment": {
      const n = node(), left = field(n, "left"), names = left?.type === "identifier" ? [left] : /list|tuple/.test(left?.type ?? "") ? left!.namedChildren : [];
      if (!owner && n.parent?.parent?.type === "module") {
        for (const x of names) if (x?.type === "identifier") out.out.globals[x.text] = true;
        const v = field(n, "right"), made = v?.type === "call" ? field(v, "function") : null;
        if (left?.type === "identifier" && made?.type === "identifier" && /^[A-Z]/.test(made.text)) add(`=${left.text}`, "new", made.text, n);
        if (left?.type === "identifier" && v && /^(dictionary|list|tuple|set)$/.test(v.type)) for (const x of v.descendantsOfType("identifier")) if (x) add(`=${left.text}`, "read", x.text, x);
      } else if (names.length && owner !== cls) for (const x of names) { if (x?.type !== "identifier") continue; if (shared.get(out)?.has(`${owner}\0${x.text}`)) add(owner, "write", x.text, x); else out.local(owner, x.text); }
      else { const x = root(left, "object", "value"); if (x) add(owner, "write", x.text, x); }
      return;
    }
    case "for_statement": case "for_in_clause": case "as_pattern_target": { const n = node(), l = field(n, "left") ?? n; if (type === "as_pattern_target" || l !== n) for (const x of l.type === "identifier" ? [l] : l.descendantsOfType("identifier")) if (x) out.local(owner, x.text); return; }
    case "global_statement": { const s = shared.get(out) ?? new Set<string>(); shared.set(out, s); for (const x of node().namedChildren) if (x) s.add(`${owner}\0${x.text}`); return; }
    case "call": { const n = node(), f = field(n, "function"); if (f?.type === "identifier") add(owner, "call", f.text, n); else if (f?.type === "attribute") add(owner, "method", field(f, "attribute")?.text ?? "", n); return; }
    case "match_statement": { const n = node(); add(owner, "switch", `${field(n, "body")?.namedChildren.length ?? 0} ${(field(n, "subject")?.text ?? "").slice(0, 60)}`, n); return; }
    case "identifier": if (owner) { const n = node(), p = n.parent; if ((p?.type === "call" && field(p, "function")?.id === n.id) || (p?.type === "attribute" && field(p, "attribute")?.id === n.id) || p?.type === "keyword_argument" && field(p, "name")?.id === n.id) return; add(owner, "read", n.text, n); } return;
  }
};
/** Names a Python function has declared `global`. */
const shared = new WeakMap<Collector, Set<string>>();

export const families = { c, js, python };
