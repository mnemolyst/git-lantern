# Adding a lens or metric

Put a file in `src/lenses/` or `src/metrics/`. It's picked up at the next start; there's no list to update. Files starting with `_` are ignored, so use that for shared helpers.

To keep one to yourself, put it in `~/.config/git-lantern/lenses/` or `.../metrics/` and export a plain object, without `defineLens` or its import. git-lantern never loads code from the repository being examined.

## A metric

One value per file or function. It can then be used for size, color, height and axes in every lens that takes a metric.

```ts
import { defineMetric } from "../core/api.ts";

export default defineMetric({
  id: "weekend",
  name: "Weekend commits",
  description: "Commits made on a Saturday or Sunday.",
  kind: "activity", // adds up over the window. Use "state" for what's true at its end
  type: "number",   // or "category", "time"
  compute: (node, ctx) => ctx.edits(node).filter((e) => [0, 6].includes(new Date(e.time).getDay())).length,
});
```

`total` says how files or functions add up when a metric is drawn over time: `"sum"` (the default), `"mean"` or `"max"`.

`kind` also decides what "change" means: `state` compares the window's end with its start, `activity` compares the window with the one before it.

## A lens

Answers one question by returning a shape:

| Shape | Good for | 2D | 3D |
|---|---|---|---|
| `tree` | how things nest, and their size | treemap, bubbles | city |
| `series` | change over time | stacked area | ridges |
| `points` | comparing metrics | scatter | scatter |
| `graph` | what's linked to what | network | network |
| `table` | ranked lists | table | |
| `branches` | things that split into smaller things | flat tree | tree |
| `text` | words, with links to what they mention | text | |
| `code` | reading | source | |

```ts
import { defineLens } from "../core/api.ts";

export default defineLens({
  id: "quiet",
  name: "Quiet corners",
  question: "What has nobody touched in this window?",
  category: "Risk",
  shape: "table",
  settings: { min: { type: "number", label: "At least this many lines", default: 100 } },
  compute(ctx, settings) {
    const rows = ctx.nodes()
      .filter((n) => n.state.lines >= settings.min && !ctx.edits(n).length)
      .map((n) => ({ id: n.id, name: n.label, lines: n.state.lines }));
    return { shape: "table", rows, columns: [{ key: "name", label: "File", type: "text" }, { key: "lines", label: "Lines", type: "number" }] };
  },
});
```

`settings` becomes the right-click form. `presets` adds ready-made variations to the gallery. Give rows and items the node's `id` and they join in highlighting, focusing, picking and menus.

`shape` can be a list if the settings or the focus decide which one you return. If your lens reads files or functions from other moments than the window's end, list them in `versions`, so questions are asked about those too.

### Slow work

`compute` runs every time the window moves, so it must be quick. If a lens has slow work to do, give it a `run` function, which is called only when the user presses Run or Stop, and have `compute` return a `job` that says how it is going. `src/lenses/ask.ts` does this.

## What `ctx` offers

- `ctx.nodes()`: files or functions in the focus, at the window's end
- `ctx.edits(node)`: changes inside the window; `ctx.allEdits(node)`: all of them
- `ctx.owners(node, f)`: which commit wrote each run of lines
- `ctx.eachLine(pos, f)`: the same for the whole focus, at any point in history
- `ctx.structure()`: how the code fits together at the window's end: `links` between files, functions, classes and globals, and `into(id)` and `out(id)` for one of them. It is null while being worked out, so return `pending` (see `src/lenses/_structure.ts`)
- `ctx.repo.symbols(state)`: functions and classes in a version of a file
- `ctx.scope`: the focus. The other calls already respect it, along with the filter, picked results and the commit filter
- `ctx.model`: commits, authors, everything else

`tests/lenses.test.ts` runs every lens against every kind of focus and window, so yours is covered as soon as it exists. Run `bun run test` and `bun run check`.

## A design pattern

Put a file in `src/patterns/`, or a plain object in `~/.config/git-lantern/patterns/`. Say what gives the pattern away, and who plays which part:

```ts
import { definePattern } from "../core/api.ts";
import { classes, ends, functions, parts, short } from "./_find.ts";

export default definePattern({
  id: "pool",
  name: "Pool",
  description: "Things that are slow to make are kept and used again.",
  find: (s) => classes(s).filter((c) => /pool$/i.test(short(s, c))).map((c) => ({
    name: short(s, c),
    why: "It's called a pool",
    parts: parts(["The pool", [c]], ["Uses it", functions(s, ends(s, c, "in", "takes", "uses"))]),
  })),
});
```

The first part is the one the pattern is about. Write `description` for someone who has never heard of it.

## An outside tool

If a program reads source files and prints results by line, describe it in `src/tools/`, or in `~/.config/git-lantern/tools/` as a plain object without `defineTool`. This is most of `src/tools/ruff.ts`:

```ts
import { defineTool } from "../core/api.ts";

export default defineTool({
  id: "ruff",
  name: "ruff",
  install: "Try: uv tool install ruff",
  extensions: ["py", "pyi"],
  command: ["ruff", "check", "--isolated", "--no-cache", "--ignore", "EXE001,EXE002,INP001,I001", "--output-format", "sarif", "{files}"],
  read: { format: "sarif" },
  metrics: { findings: { name: "Lint findings", description: "Problems found with ruff's standard rules." } },
});
```

- `read` takes SARIF, which most linters can write, or CSV with column numbers (see `src/tools/lizard.ts`). For anything else, give a function that turns the output into `{ file, line, end, rule, message, values }`.
- A metric counts findings, unless `value` names a column or a key in `values`. `combine` says how functions add up to a file.
- Files are checked outside the repository. Still, tell the tool to ignore config files if it can: some search parent folders or your home folder, and some configs are programs. Turn off rules that need the rest of the project, such as import order, as `--ignore` does here.
- Commands come only from these two folders, never from the repository being examined.

## A model service

Implement `Provider` from `src/llm/provider.ts`; `src/llm/claude.ts` is an example. Add it to the list in `src/server/server.ts`, after Ollama. `destination` must say truthfully where code is sent, because the user sees it before pressing Run. Set `needsConsent` if code leaves the computer.

## A language

Add its tree-sitter grammar with `bun add`, then describe its node types in `src/languages/index.ts`. For calls, types and imports, add its rules to `src/languages/refs.ts` and name them in `family`.
