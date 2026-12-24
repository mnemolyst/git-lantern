import Anthropic from "@anthropic-ai/sdk";
import type { Provider, Reply } from "./provider.ts";

/** US dollars per million tokens, for prompts under 100,000 tokens. From platform.claude.com/docs/en/about-claude/pricing, December 2026. */
const MODELS: Record<string, { label: string; input: number; output: number }> = {
  "claude-haiku-5-5": { label: "Claude Haiku 5.5", input: 0.1, output: 0.5 },
  "claude-sonnet-5-6": { label: "Claude Sonnet 5.6", input: 2, output: 10 },
  "claude-opus-5-6": { label: "Claude Opus 5.6", input: 4, output: 20 },
};

/** Claude, through the Claude API. The SDK finds credentials itself: ANTHROPIC_API_KEY, or a sign-in from `ant auth login`. */
export function claude(options: ConstructorParameters<typeof Anthropic>[0] = {}): Provider {
  // Made on first use, so people who never pick Claude never touch their credentials.
  let made: Anthropic | undefined;
  const client = () => (made ??= new Anthropic({ maxRetries: 5, ...options }));
  const cost = (model: string, input: number, output: number) => (input * MODELS[model].input + output * MODELS[model].output) / 1e6;
  const body = (model: string, system: string, prompt: string, schema: object) => ({
    model, system, max_tokens: 8000, // thinking counts toward this
    messages: [{ role: "user" as const, content: prompt }],
    output_config: { effort: "low" as const, format: { type: "json_schema" as const, schema: schema as Record<string, unknown> } },
  });
  /** What a finished message says, or null if it's worth sending again. */
  const read = (r: Anthropic.Message, spent: number): Reply | null => {
    // No fallback to another model on a refusal: answers are stored under the model that was asked.
    if (r.stop_reason === "refusal") return { problem: "Claude declined to answer this one.", cost: spent };
    if (r.stop_reason === "max_tokens") return { problem: "The answer was cut off.", cost: spent };
    if (r.stop_reason !== "end_turn") return null;
    const text = r.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    try { return { json: JSON.parse(text), cost: spent }; } catch { return null; }
  };
  return {
    id: "anthropic",
    get destination() {
      const host = new URL(client().baseURL).host;
      return host === "api.anthropic.com" ? "Anthropic" : host;
    },
    needsConsent: true,
    concurrency: 4,
    models: async () => Object.keys(MODELS),
    label: (model) => MODELS[model]?.label ?? model,
    cost,
    async ask(model, system, prompt, schema, signal): Promise<Reply> {
      if (!MODELS[model]) throw new Error(`Unknown Claude model "${model}".`);
      let spent = 0;
      // A reply that failed to match the schema can succeed when sent again.
      for (let attempt = 0; attempt < 2; attempt++) {
        let r: Anthropic.Message;
        try {
          r = await client().messages.create(body(model, system, prompt, schema), { signal });
        } catch (e) { throw signal.aborted ? e : readable(e); }
        spent += cost(model, r.usage.input_tokens, r.usage.output_tokens);
        const reply = read(r, spent);
        if (reply) return reply;
      }
      return { problem: "Claude's answer couldn't be read.", cost: spent };
    },
    batch: {
      price: 0.5,
      async submit(model, system, requests, schema) {
        if (!MODELS[model]) throw new Error(`Unknown Claude model "${model}".`);
        try { return (await client().messages.batches.create({ requests: requests.map((r) => ({ custom_id: r.key, params: body(model, system, r.prompt, schema) })) })).id; }
        catch (e) { throw readable(e); }
      },
      async collect(id, model) {
        try {
          if ((await client().messages.batches.retrieve(id)).processing_status !== "ended") return null;
          const out = new Map<string, Reply>();
          let wrong = "";
          for await (const { custom_id, result } of await client().messages.batches.results(id)) {
            if (result.type === "errored") wrong ||= result.error.error.message;
            // Expired, canceled and failed ones aren't billed, and stay unanswered so they can be asked again.
            if (result.type !== "succeeded") continue;
            const { usage } = result.message, spent = cost(model, usage.input_tokens, usage.output_tokens) / 2;
            out.set(custom_id, read(result.message, spent) ?? { problem: "Claude's answer couldn't be read.", cost: spent });
          }
          if (wrong && !out.size) console.error(`Every request in batch ${id} failed: ${wrong}`);
          return out;
        } catch (e) { throw readable(e); }
      },
      cancel: (id) => client().messages.batches.cancel(id),
    },
  };
}

/** What went wrong, and what to do about it. */
function readable(e: unknown): Error {
  const signIn = "Run `ant auth login` or set ANTHROPIC_API_KEY, then start git-lantern again.";
  if (e instanceof Anthropic.AuthenticationError) return new Error(`Anthropic didn't accept your credentials. ${signIn}`);
  if (e instanceof Anthropic.PermissionDeniedError) return new Error("Your Anthropic account isn't allowed to use this model.");
  if (e instanceof Anthropic.RateLimitError) return new Error("Anthropic's rate or spending limit was reached. Wait a little, then press Run to carry on.");
  if (e instanceof Anthropic.APIConnectionError) return new Error("Can't reach Anthropic. Check your connection.");
  if (e instanceof Anthropic.APIError && e.status) return new Error(`Anthropic: ${(e.error as any)?.error?.message ?? e.message}`);
  if (e instanceof Anthropic.AnthropicError) return new Error(`No usable Anthropic credentials found. ${signIn}`);
  return e as Error;
}
