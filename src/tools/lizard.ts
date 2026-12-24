import { defineTool } from "../core/api.ts";

/** https://github.com/terryyin/lizard */
export default defineTool({
  id: "lizard",
  name: "lizard",
  install: "Try: uv tool install lizard",
  extensions: "c cc cpp cxx h hh hpp hxx m mm java cs js jsx ts tsx py rb go rs swift kt scala php lua".split(" "),
  command: ["lizard", "--csv", "{files}"],
  // Columns: lines, complexity, tokens, parameters, length, place, file, function, signature, start, end
  read: { format: "csv", file: 6, line: 9, end: 10 },
  metrics: {
    complexity: { name: "Highest complexity", description: "Cyclomatic complexity of the most complex function.", value: 1, combine: "max" },
    average: { name: "Average complexity", description: "Mean cyclomatic complexity per function.", value: 1, combine: "mean" },
    nloc: { name: "Function lines", description: "Lines inside functions, without blanks and comments.", unit: "lines", value: 0, combine: "sum" },
  },
});
