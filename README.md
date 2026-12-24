# git-lantern

See how a codebase grew, and get a feel for a large project without reading all of it.

It's for people who want to understand code well enough to join an open source project, or to give an AI coding agent good directions.

```sh
bun install
bun src/cli.ts ~/path/to/repo
```

Or run `bun link` once, and then `git lantern` works in any repository.

This opens a page with three parts:

- **The timeline** along the bottom shows every commit. Drag either end of the window, slide it, or press Play.
- **The focus** (top left) is the thing you're looking at: the whole repository, a folder, a file, a class, a function, or a design pattern. Double-click anything to focus it.
- **Lenses** fill the middle. Each answers one question about the focus, during the window. Most can be drawn in 2D or 3D.

Needs [Bun](https://bun.sh) 1.3+ and git. Everything runs on your computer. The repository is only read; caches go in `~/.cache/git-lantern`.

## Getting around

| To | Do this |
|---|---|
| Find a file or function, or add a lens | `Ctrl K` |
| Add a lens next to a panel | Split it with ◫ or ⊟, then pick from the gallery |
| Change a panel's settings | Right-click it, or ⚙ |
| Highlight something in every panel | Click it |
| Pick several results | Ctrl+click them, or Shift+drag a box around them in 2D |
| Use one panel's results in another | ⇢ opens a new panel on them. To change an existing one, use "Look at" in its settings |
| Hand results to an AI agent | Right-click, then "Copy for an AI agent": files and line numbers, ready to paste |
| Draw a metric on the timeline | Choose it above the timeline |
| Focus, pin or hide something | Right-click it |
| Leave files out | Type in the filter: `src !*.obj !vendor/**` |
| Turn, pan or zoom in 3D | Drag, Shift+drag, wheel |

If data files would drown out the code, the filter starts with them left out. Clear it to see everything.

## Lenses so far

- **Structure**: how it fits together (calls, types, globals, imports), objects and where they're made and used, design patterns, where to start reading
- **Shape**: codebase map, and the code as a branching tree
- **Time**: any metric over time, commits, code age strata
- **Ask**: in plain words, questions about code or commits
- **Risk**: functions that only grow, linter findings, TODOs by age, messages that don't match their changes
- **Relations**: compare two metrics (hotspots, bug magnets), change coupling, including coupling the code doesn't explain
- **People** and **code**: lines by author, and source with line ages

What's planned is in [docs/roadmap.md](docs/roadmap.md).

## Using other tools

Numbers from other programs work like any other metric: pick one for size, color, height or an axis. [lizard](https://github.com/terryyin/lizard) (complexity, in many languages) and [ruff](https://docs.astral.sh/ruff) (Python linting) are ready to use once installed. "Findings" lists what a linter said, with who wrote each line and when.

- Nothing runs until you press Run. That checks the files shown; after that, "Check all history" fills in the rest of the timeline.
- Every file version is checked once and remembered. Upgrading the tool starts afresh, so a new version doesn't look like a change in the code.
- Files are checked one version at a time in a temporary folder, without the rest of the project or its linter config. Rules that need to see other files can be wrong.

You can [add your own](docs/adding-a-lens.md#an-outside-tool).

## Asking a model

- **In plain words** explains the focus, or what happened in the window, for the reader you choose.
- **Ask about the code** puts a question to each file or function. "Explain and rebuild" has the model describe the code, write it again from that description, and score what got lost: a measure of how hard the code is to put into words.
- **Ask about each commit** and **Score commits over time** do the same for commits.

Answers become metrics. Use them for size, color or an axis in any lens, or show only the commits that got a certain answer with the menu next to the filter.

By default the model is a local one running in [Ollama](https://ollama.com). Nothing is asked until you press Run. You can stop at any point, and answers are kept, so asking again only covers what is left.

- For commits, the model sees the message, the list of files, and up to about 6,000 characters of the diff. The panel settings can cut that down, which is faster. For code, it sees up to about 6,000 characters of the file or function. Explanations also use names, links, README text and commit messages.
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
- "Send as one batch" halves the price, but answers can take up to a day. You can close git-lantern in the meantime. Anthropic keeps a batch for 29 days.
- To take permission back, press Ctrl K and choose "Stop sending this repository to Claude".

## Adding your own

A metric or lens is one file that returns data. You don't write any drawing code, and 3D comes free. See [docs/adding-a-lens.md](docs/adding-a-lens.md).

## What the numbers mean

- **Lines** are credited as `git blame` would, at every point in history. Merged work belongs to its author, not to whoever merged it.
- **Functions and classes** are read for C, C++, Python, TypeScript and JavaScript. They are matched through history by name, so a renamed function starts over.
- **C and C++** are parsed without running the preprocessor, so heavy macro use can hide or garble functions.
- **Links between code** (calls, uses, patterns) are worked out from names, without compiling. Some are missing and a few are wrong. When a name could mean several things, it is left out.
- **Bug fixes** are commits whose message sounds like one.
- **Branches that were never merged** into the current one are not included.
