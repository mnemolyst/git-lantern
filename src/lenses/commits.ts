import { defineLens } from "../core/api.ts";

export default defineLens({
  id: "commits",
  name: "Commits",
  question: "What was done here, and when?",
  category: "Time",
  shape: "table",
  compute(ctx) {
    const { commits, authors } = ctx.model;
    const rows = ctx.scopeEdits().filter((e) => e.time >= ctx.window.from && e.time <= ctx.window.to).reverse();
    return {
      shape: "table",
      note: rows.length > 500 ? `Showing the latest 500 of ${rows.length}.` : undefined,
      columns: [
        { key: "time", label: "When", type: "time" }, { key: "subject", label: "Message", type: "text" }, { key: "author", label: "Author", type: "text" },
        { key: "added", label: "Added", type: "number" }, { key: "deleted", label: "Deleted", type: "number" }, { key: "sha", label: "Commit", type: "text" },
      ],
      rows: rows.slice(0, 500).map((e) => ({ time: e.time, subject: commits[e.commit].subject, author: authors[e.author].name, added: e.added, deleted: e.deleted, sha: commits[e.commit].sha.slice(0, 8) })),
    };
  },
});
