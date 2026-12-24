# Roadmap

Not built yet, roughly in order.

1. **Reports from tools.** Test coverage (lcov, Cobertura) and profiles, matched to commits. Then tools that need a whole checkout, on a sample of commits.

2. **Watching it run.** Builds on 1. Pick a commit and a use case, and see the path it takes through the code. Start by recording a run with an ordinary profiler or debugger. Then let a model drive the debugger: choose breakpoints, follow values and explain what it saw. This runs the repository's code, which nothing else here does, so it needs a sandbox and has to be asked for each time.

3. **Fairer explain-and-rebuild scores.** A model can rebuild well-known code from memory, which makes it look easier than it is. Try rebuilding from the name and signature alone, and take that off. Judging whether two versions do the same thing by running tests on both would be better than asking a model, but needs the sandbox from 2.

4. **More certain structure.** Links are worked out from names. Where a language server or compiler is at hand, use what it knows.

5. **Structure over time.** When did two parts become entangled? When did a pattern appear?

6. **More patterns, more languages.** Go, Rust and Java first. Good places to start contributing: see [adding-a-lens.md](adding-a-lens.md).

7. **A graph editor for chained panels**, if people build chains too long to follow by their titles.
