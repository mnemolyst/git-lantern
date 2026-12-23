import { defineLens } from "../core/api.ts";
import { askSettings, gather, run, summary } from "./_ask.ts";

export default defineLens({
  id: "ask",
  name: "Ask about each commit",
  question: "Put any question to a local model, commit by commit.",
  category: "Ask",
  shape: "table",
  settings: {
    ...askSettings("Does this commit fix a bug?", "yesno"),
    only: { type: "text", label: "Show only this answer (blank for all)", default: "" },
  },
  presets: [
    { name: "Bug fixes", question: "Which commits fixed something that was broken?", settings: { only: "yes" } },
    { name: "Kinds of work", question: "What kind of work was each commit?", settings: { prompt: "What kind of work is this commit, mainly?", kind: "choice" } },
    { name: "Honest messages?", question: "Do the commit messages match what was really done?", settings: { prompt: "How completely and accurately does the commit message describe the diff?", kind: "score" } },
  ],
  async compute(ctx, s) {
    const { question, rows, job } = await gather(ctx, s);
    const only = String(s.only).trim().toLowerCase();
    const shown = only ? rows.filter((r) => String(r.answer?.value ?? "").toLowerCase() === only) : rows;
    const { commits, authors } = ctx.model;
    return {
      shape: "table", job,
      note: [summary(rows, question), shown.length > 500 ? `Showing the latest 500 of ${shown.length}.` : ""].filter(Boolean).join(" ") || undefined,
      columns: [
        { key: "time", label: "When", type: "time" }, { key: "answer", label: "Answer", type: "text" }, { key: "subject", label: "Message", type: "text" },
        { key: "reason", label: "Why", type: "text" }, { key: "author", label: "Author", type: "text" }, { key: "sha", label: "Commit", type: "text" },
      ],
      rows: shown.slice(0, 500).map((r) => ({
        time: r.time, answer: !r.answer ? "" : r.answer.value === null ? "no answer" : String(r.answer.value), subject: r.subject,
        reason: r.answer?.reason ?? "", author: authors[commits[r.commit].author].name, sha: r.sha.slice(0, 8),
      })),
    };
  },
  run,
});
