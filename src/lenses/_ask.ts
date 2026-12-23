import type { Ctx, Job, Setting } from "../core/api.ts";
import type { Question } from "../llm/asker.ts";

export const askSettings = (prompt: string, kind: Question["kind"]): Record<string, Setting> => ({
  prompt: { type: "text", label: "Question about each commit", default: prompt },
  kind: { type: "select", label: "Kind of answer", default: kind, options: { score: "Score, 0 to 10", yesno: "Yes or no", choice: "One of these choices" } },
  choices: { type: "text", label: "Choices, separated by commas", default: "feature, fix, refactor, test, docs, chore" },
  detail: { type: "select", label: "Show the model", default: "diff", options: { message: "Message only (fastest)", files: "Message and file list", diff: "Message, files and diff" } },
  model: { type: "model", label: "Model", default: "" },
});

/** The question from the settings, the commits in view (newest first), and the answers so far. */
export async function gather(ctx: Ctx, s: Record<string, any>) {
  const { ask, model } = ctx.repo;
  if (!ask) throw new Error("No model is set up.");
  const edits = ctx.scopeEdits().filter((e) => e.time >= ctx.window.from && e.time <= ctx.window.to).reverse();
  // Unreachable is a normal state: say so, and still show earlier answers if we know which model gave them.
  let trouble: string | null = null;
  const { provider, name } = ask.resolve(s.model || "");
  let chosen = s.model as string;
  if (provider === ask.providers[0]) {
    const models = await provider.models().catch((e: Error) => { trouble = e.message; return [] as string[]; });
    if (!trouble && !models.length) trouble = "Ollama has no model that can answer questions. Try: ollama pull qwen2.5-coder:7b";
    // "First available" only ever means a local model. Claude has to be picked.
    chosen ||= models[0] ?? "";
  }
  const choices = [...new Set(String(s.choices).split(",").map((c) => c.trim()).filter(Boolean))];
  if (!String(s.prompt).trim()) trouble ??= "Write a question in the panel's settings.";
  if (s.kind === "choice" && choices.length < 2) trouble ??= "Give at least two choices in the panel's settings.";
  const question: Question = { prompt: String(s.prompt), kind: s.kind, choices, detail: s.detail, model: chosen };
  const answers = ask.answers(question);
  const rows = edits.map((e) => ({ ...e, sha: model.commits[e.commit].sha, subject: model.commits[e.commit].subject, answer: answers.get(model.commits[e.commit].sha) }));
  const left = rows.filter((r) => !r.answer).length;
  const st = ask.status(question);
  const allowed = ask.allowed(provider);
  const who = provider.label?.(name) ?? chosen;
  const each = !left ? null : st.costEach ?? (await ask.guessCost(question, rows.filter((r) => !r.answer).map((r) => model.commits[r.commit])));
  const sum = (n: number) => [st.msEach === null ? "" : duration(n * st.msEach), each === null ? "" : dollars(n * each)].filter(Boolean).join(" and ");
  const about = (n: number) => (sum(n) ? `, about ${sum(n)}` : "");
  const spent = st.spent ? ` Spent so far: ${dollars(st.spent)}.` : "";
  const job: Job = {
    running: st.running,
    canRun: !trouble && left > 0 && allowed,
    allow: !trouble && left > 0 && !allowed ? provider.id : undefined,
    label: trouble ?? st.error ?? (st.running
      ? `Asking ${who}: ${st.queued} to go${about(st.queued)}.${spent}`
      : !left ? spent.trim()
      : !allowed ? `This would send ${SENT[question.detail]} from this repository to ${provider.destination}: ${left} commit${left === 1 ? "" : "s"}${about(left)}. Nothing is sent until you allow it and press Run.`
      : `${left} of ${rows.length} commits not asked yet${about(left)}. ${provider.needsConsent ? `Sends ${SENT[question.detail]} to ${who} at ${provider.destination}.` : `Runs ${who} on ${provider.destination}.`}${spent}`),
  };
  return { question, rows, job, commits: rows.map((r) => model.commits[r.commit]) };
}

export async function run(ctx: Ctx, s: Record<string, any>, on: boolean) {
  const { question, commits, job } = await gather(ctx, s);
  if (!on) ctx.repo.ask!.stop(question);
  else if (job.canRun) ctx.repo.ask!.start(question, commits);
}

const SENT = { message: "commit messages", files: "commit messages and file names", diff: "commit messages, file names and code changes" };
const dollars = (n: number) => (n < 0.01 ? "less than $0.01" : `$${n.toFixed(2)}`);
function duration(ms: number) {
  const s = ms / 1000;
  return s < 90 ? `${Math.max(1, Math.round(s))} seconds` : s < 5400 ? `${Math.round(s / 60)} minutes` : `${(s / 3600).toFixed(1)} hours`;
}

/** "31 yes, 95 no" or "average 4.2". */
export function summary(rows: { answer?: { value: number | string | null } }[], q: Question): string {
  const v = rows.map((r) => r.answer?.value).filter((x) => x !== undefined && x !== null);
  if (!v.length) return "";
  if (q.kind === "score") return `Average ${(v.reduce((a: number, b) => a + Number(b), 0) / v.length).toFixed(1)} over ${v.length} commits.`;
  const n = new Map<string, number>();
  for (const x of v) n.set(String(x), (n.get(String(x)) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([k, c]) => `${c} ${k}`).join(", ") + ".";
}
