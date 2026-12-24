# Roadmap

Not built yet, roughly in order. Early items make later ones easier.

1. **Follow the links.** Select something in Change coupling and its links stand out, with the other ends labelled. 2D partly does this, but drops labels that would overlap. 3D doesn't yet.

2. **Answers as data.** A model's answers become ordinary metrics, so every view that takes a metric can show them, in 2D and 3D.
   - Commit answers as a filter for every panel ("only bug fixes"), and added up per file or function.
   - Questions about files and functions themselves, not only commits, for whichever part of the repository you choose. Each version is asked about once and remembered.
   - One answer plotted against another, or against any other metric.
   - Answers as layers over time, like the code age strata.
   - Half-price batches for large histories.

3. **Any metric over time.** On the timeline, and as a panel of its own.

4. **Lenses that feed lenses.** Send what one panel found to another: the files in a cluster, the rows of a table, a region of a plot. Start with "use this panel's result as the filter here". Add a graph editor if people build chains too long to follow that way.

5. **Structure.** Found by static analysis, so labelled as approximate.
   - Who calls what, and who reads or writes global state, as a graph.
   - Objects: focus a class or struct to see where it's created, how it's passed around, and what uses it.
   - Coupling that no import or call explains.

6. **In plain words.** Builds on 2.
   - The focus explained at a chosen reading level, and "what happened in this window?".
   - Explain and rebuild, a measure of complexity: a model explains a function, then the code is rebuilt from the explanation alone. The more that is lost, the harder the code is to understand. Open questions: how to judge that two versions do the same thing, and how to allow for well-known code the model has already seen.

7. **Design patterns.** Builds on 2 and 5. A catalogue of patterns. Each one found becomes a thing you can focus, showing which code takes part, what role it plays, and which other patterns it shares code with. Always points at the code it's based on.

8. **Code as a tree.** The syntax tree in 3D, branching like a real one, down to a chosen depth or complexity.

9. **Reports from tools.** Test coverage (lcov, Cobertura) and profiles, matched to commits. Then tools that need a whole checkout, on a sample of commits.

10. **Watching it run.** Builds on 9. Pick a commit and a use case, and see the path it takes through the code. Start by recording a run with an ordinary profiler or debugger. Then let a model drive the debugger: choose breakpoints, follow values and explain what it saw. This runs the repository's code, which nothing else here does, so it needs a sandbox and has to be asked for each time.

11. **More lenses.** Messages that don't match their diffs, reading order for newcomers, age of TODOs, bug magnets.

12. **Faster restarts.** Index only new commits. Today a new commit means reading the history again. Doesn't depend on anything above, so it can be done at any time.
