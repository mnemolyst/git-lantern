import { defineTool } from "../core/api.ts";

/** https://docs.astral.sh/ruff */
export default defineTool({
  id: "ruff",
  name: "ruff",
  install: "Try: uv tool install ruff",
  extensions: ["py", "pyi"],
  // --isolated: use ruff's standard rules, whatever config is lying around.
  // Ignored: rules about file permissions, packages and import order, which need the real project around the file.
  command: ["ruff", "check", "--isolated", "--no-cache", "--ignore", "EXE001,EXE002,INP001,I001", "--output-format", "sarif", "{files}"],
  read: { format: "sarif" },
  metrics: {
    findings: { name: "Lint findings", description: "Problems found with ruff's standard rules." },
    syntax: { name: "Syntax errors", description: "Places that aren't valid Python 3, such as Python 2 code.", rule: "^invalid-syntax$" },
  },
});
