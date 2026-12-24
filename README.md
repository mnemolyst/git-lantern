# git-lantern

See how a codebase grew, and get a feel for a large project without reading all of it.

```sh
bun install
bun src/cli.ts ~/path/to/repo
```

Or run `bun link` once, and then `git lantern` works in any repository.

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

Codebase map (treemap or bubbles; size, color and height from any metric), lines by author, code age strata, hotspots, compare any two metrics, change coupling, functions that only grow, linter findings, commits, and source with line ages.

What's planned is in [docs/roadmap.md](docs/roadmap.md).

## Using other tools

Numbers from other programs work like any other metric: pick one for size, color, height or an axis. [lizard](https://github.com/terryyin/lizard) (complexity, in many languages) and [ruff](https://docs.astral.sh/ruff) (Python linting) are ready to use once installed. "Findings" lists what a linter said, with who wrote each line and when.

- Nothing runs until you press Run. That checks the files shown; after that, "Check all history" fills in the rest of the timeline.
- Every file version is checked once and remembered. Upgrading the tool starts afresh, so a new version doesn't look like a change in the code.
- Files are checked one version at a time in a temporary folder, without the rest of the project or its linter config. Rules that need to see other files can be wrong.

You can [add your own](docs/adding-a-lens.md#an-outside-tool).

## Asking a model

"Ask about each commit" and "Score commits over time" put your question to a model about each commit. By default that is a local model running in [Ollama](https://ollama.com). Nothing is asked until you press Run. You can stop at any point, and answers are kept, so asking again only covers what is left.

- The model sees the commit message, the list of files, and up to about 6,000 characters of the diff. The panel settings can cut that down, which is faster.
- Models that Ollama runs in its cloud are left out, so code stays on your computer unless you choose Claude. If `OLLAMA_HOST` points to another machine, the panel names it before you press Run.
- Models make mistakes, small ones especially. The "Why" column is there so you can check.

### Using Claude

Claude is faster than most local models, but it sends your commits to Anthropic and costs money. It is never used unless you pick it.

```sh
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

Then start `git lantern`, open the panel's settings, and choose a Claude model. Haiku 5.5 is the cheapest and suits sorting commits.

- The panel says what would be sent and roughly what it would cost. Nothing is sent until you allow it for that repository and press Run.
- Once answers come in, the estimate uses their real token counts, and the panel shows what has been spent on that question.
- Stop sends no new requests. The few already on their way are paid for, so their answers are kept.
- To take permission back, press Ctrl K and choose "Stop sending this repository to Claude".

## Adding your own

A metric or lens is one file that returns data. You don't write any drawing code, and 3D comes free. See [docs/adding-a-lens.md](docs/adding-a-lens.md).

## What the numbers mean

- **Lines** are credited as `git blame` would, at every point in history. Merged work belongs to its author, not to whoever merged it.
- **Functions and classes** are read for C, C++, Python, TypeScript and JavaScript. They are matched through history by name, so a renamed function starts over.
- **C and C++** are parsed without running the preprocessor, so heavy macro use can hide or garble functions.
- **Branches that were never merged** into the current one are not included.
