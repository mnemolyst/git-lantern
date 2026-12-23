# git-lantern

See how a codebase grew, and get a feel for a large project without reading all of it.

```sh
bun install
bun src/cli.ts ~/path/to/repo
```

This opens a page with three parts:

- **The timeline** along the bottom shows every commit. Drag either end of the window, slide it, or press Play.
- **The focus** (top left) is the thing you're looking at: the whole repository, a folder, a file, a class or a function. Double-click anything to focus it.
- **Lenses** fill the middle. Each answers one question about the focus, during the window. Most can be drawn in 2D or 3D.

Needs [Bun](https://bun.sh) 1.3+ and git. Everything runs on your computer. The repository is only read; caches go in `~/.cache/git-lantern`.

## Getting around

| To | Do this |
|---|---|
| Find a file or function, or add a lens | `Ctrl K` |
| Add a lens next to a panel | Split it with ◫ or ⊟, then pick from the gallery |
| Change a panel's settings | Right-click it, or ⚙ |
| Highlight something in every panel | Click it |
| Focus, pin or hide something | Right-click it |
| Leave files out | Type in the filter: `src !*.obj !vendor/**` |
| Turn, pan or zoom in 3D | Drag, Shift+drag, wheel |

If data files would drown out the code, the filter starts with them left out. Clear it to see everything.

## Lenses so far

Codebase map (treemap or bubbles; size, color and height from any metric), lines by author, code age strata, hotspots, compare any two metrics, change coupling, functions that only grow, commits, and source with line ages.

What's planned is in [docs/roadmap.md](docs/roadmap.md).

## Adding your own

A metric or lens is one file that returns data. You don't write any drawing code, and 3D comes free. See [docs/adding-a-lens.md](docs/adding-a-lens.md).

## What the numbers mean

- **Lines** are credited as `git blame` would, at every point in history. Merged work belongs to its author, not to whoever merged it.
- **Functions and classes** are read for C, C++, Python, TypeScript and JavaScript. They are matched through history by name, so a renamed function starts over.
- **C and C++** are parsed without running the preprocessor, so heavy macro use can hide or garble functions.
- **Branches that were never merged** into the current one are not included.
