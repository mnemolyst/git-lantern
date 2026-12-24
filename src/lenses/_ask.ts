import type { Ctx, Job, Setting } from "../core/api.ts";
import { duration } from "../core/words.ts";
import { type Question, type Subject, commitSubject } from "../llm/asker.ts";

export const batchSetting: Setting = { type: "bool", label: "Send as one batch (Claude only): half price, up to a day", default: false };

export const askSettings = (prompt: string, kind: Question["kind"]): Record<string, Setting> => ({
  prompt: { type: "text", label: "Question about each commit", default: prompt },
  kind: { type: "select", label: "Kind of answer", default: kind, options: { score: "Score, 0 to 10", yesno: "Yes or no", choice: "One of these choices" } },
  choices: { type: "text", label: "Choices, separated by commas", default: "feature, fix, refactor, test, docs, chore" },
  detail: { type: "select", label: "Show the model", default: "diff", options: { message: "Message only (fastest)", files: "Message and file list", diff: "Message, files and diff" } },
  model: { type: "model", label: "Model", default: "" },
  batch: batchSetting,
});

/** Fill in a question from a panel's settings, and say what's stopping it from being asked, if anything. */
export async function pose(ctx: Ctx, s: Record<string, any>, extra: Partial<Question> = {}): Promise<{ question: Question; trouble: string | null }> {
  const { ask } = ctx.repo;
  if (!ask) throw new Error("No model is set up.");
  // Unreachable is a normal state: say so, and still show earlier answers if we know which model gave them.
  let trouble: string | null = null, chosen = String(s.model ?? "");
  const { provider } = ask.resolve(chosen);
  if (provider === ask.providers[0]) {
    const models = await provider.models().catch((e: Error) => { trouble = e.message; return [] as string[]; });
    if (!trouble && !models.length) trouble = "Ollama has no model that can answer questions. Try: ollama pull qwen2.5-coder:7b";
    // "First available" only ever means a local model. Claude has to be picked.
    chosen ||= models[0] ?? "";
  }
  const choices = [...new Set(String(s.choices ?? "").split(",").map((c) => c.trim()).filter(Boolean))];
  if (!String(s.prompt).trim()) trouble ??= "Write a question in the panel's settings.";
  if (s.kind === "choice" && choices.length < 2) trouble ??= "Give at least two choices in the panel's settings.";
  return { question: { prompt: String(s.prompt), kind: s.kind, choices, detail: s.detail ?? "diff", model: chosen, ...extra }, trouble };
}

/** The line that says how far a question has got, what is left, and what that would cost or send. */
export async function jobFor(ctx: Ctx, question: Question, subjects: Subject[], noun: string, trouble: string | null = null, batch = false): Promise<Job> {
  const ask = ctx.repo.ask!, answers = ask.answers(question), { provider, name } = ask.resolve(question.model);
  const all = [...new Map(subjects.map((s) => [s.key, s])).values()], open = all.filter((s) => !answers.has(s.key)), left = open.length;
  const st = ask.status(question), allowed = ask.allowed(provider), who = provider.label?.(name) ?? question.model;
  batch &&= !!provider.batch && !question.task;
  const guess = !left ? null : st.costEach ?? (await ask.guessCost(question, open));
  // Prices seen so far may come from either way of asking, so a batch is always estimated afresh.
  const each = batch && guess !== null ? (await ask.guessCost(question, open))! * provider.batch!.price : guess;
  const sum = (n: number) => [st.msEach === null || batch ? "" : duration(n * st.msEach), each === null ? "" : dollars(n * each)].filter(Boolean).join(" and ");
  const about = (n: number) => (sum(n) ? `, about ${sum(n)}` : "");
  const spent = st.spent ? ` Spent so far: ${dollars(st.spent)}.` : "", many = `${noun}${left === 1 ? "" : "s"}`;
  const kind = question.about ?? "commit", sent = kind === "commit" ? SENT[question.detail] : kind === "code" ? "source code" : "file names, commit messages and parts of the README";
  const slow = batch ? " As a batch: it can take up to a day, and Anthropic keeps it for 29 days." : "";
  return {
    running: st.running,
    canRun: !trouble && left > 0 && allowed,
    allow: !trouble && left > 0 && !allowed ? provider.id : undefined,
    label: trouble ?? st.error ?? (st.running
      ? (st.queued ? `Asking ${who}: ${st.queued} to go${about(st.queued)}.` : `Waiting for a batch of ${st.waiting} from ${who}. You can close git-lantern; answers are collected when it's next open.`) + spent
      : !left ? spent.trim()
      : !allowed ? `This would send ${sent} from this repository to ${provider.destination}: ${left} ${many}${about(left)}.${slow} Nothing is sent until you allow it and press Run.`
      : `${left} of ${all.length} ${noun}${all.length === 1 ? "" : "s"} not asked yet${about(left)}. ${provider.needsConsent ? `Sends ${sent} to ${who} at ${provider.destination}.${slow}` : `Runs ${who} on ${provider.destination}.`}${spent}`),
  };
}

export async function runFor(ctx: Ctx, question: Question, subjects: Subject[], on: boolean, trouble: string | null = null, batch = false) {
  const ask = ctx.repo.ask!;
  if (!on) ask.stop(question);
  else if (!trouble) { if (batch) void ask.startBatch(question, subjects); else ask.start(question, subjects); }
}

/** Commits in view, newest first. */
export const commitSubjects = (ctx: Ctx, detail: Question["detail"]) => inView(ctx).map((e) => commitSubject(ctx.model.root, ctx.model.commits[e.commit], detail));
const inView = (ctx: Ctx) => ctx.scopeEdits().filter((e) => e.time >= ctx.window.from && e.time <= ctx.window.to).reverse();

/** The question from the settings, the commits in view (newest first), and the answers so far. */
export async function gather(ctx: Ctx, s: Record<string, any>) {
  const { question, trouble } = await pose(ctx, s), { model } = ctx.repo, answers = ctx.repo.ask!.answers(question);
  const rows = inView(ctx).map((e) => ({ ...e, sha: model.commits[e.commit].sha, subject: model.commits[e.commit].subject, answer: answers.get(model.commits[e.commit].sha) }));
  return { question, rows, trouble, job: await jobFor(ctx, question, commitSubjects(ctx, question.detail), "commit", trouble, s.batch) };
}
export async function run(ctx: Ctx, s: Record<string, any>, on: boolean) {
  const { question, trouble } = await pose(ctx, s);
  await runFor(ctx, question, commitSubjects(ctx, question.detail), on, trouble, s.batch);
}

const SENT = { message: "commit messages", files: "commit messages and file names", diff: "commit messages, file names and code changes" };
const dollars = (n: number) => (n < 0.01 ? "less than $0.01" : `$${n.toFixed(2)}`);

/** "31 yes, 95 no" or "average 4.2". */
export function summary(rows: { answer?: { value: number | string | null } }[], q: Question, noun = "commit"): string {
  const v = rows.map((r) => r.answer?.value).filter((x) => x !== undefined && x !== null);
  if (!v.length) return "";
  if (q.kind === "score") return `Average ${(v.reduce((a: number, b) => a + Number(b), 0) / v.length).toFixed(1)} over ${v.length} ${noun}${v.length === 1 ? "" : "s"}.`;
  const n = new Map<string, number>();
  for (const x of v) n.set(String(x), (n.get(String(x)) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([k, c]) => `${c} ${k}`).join(", ") + ".";
}
