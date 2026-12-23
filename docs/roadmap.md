# Roadmap

Not built yet, roughly in order.

1. **Ask a model.** A prompt becomes a metric for each commit. Ollama by default; cloud models only when switched on for that repository, with a clear notice of what is sent. Shows an estimate before running, and caches by commit, prompt and model.
2. **Structure.** Who creates instances of what, who calls what, who reads or writes global state. A graph lens. Found by static analysis, so labelled as approximate.
3. **In plain words.** The focus explained at a chosen reading level, and "what happened in this window?". Builds on 1.
4. **Test coverage.** Reads lcov and Cobertura reports, matched to commits.
5. **Design patterns.** Suggestions that point at the code they're based on. Builds on 1 and 2.
6. **More lenses.** Messages that don't match their diffs, reading order for newcomers, age of TODOs, bug magnets, coupling that no import explains.
7. **Any metric on the timeline.**
8. **Faster restarts.** Index only new commits. Today a new commit means reading the history again.
