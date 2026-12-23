/** A place that can answer questions. Add one here to support another service. */
export interface Provider {
  id: string;
  /** Where prompts go, in words shown to the user: "this computer" or a host name. */
  destination: string;
  /** Usable models, best guess first. Throws with a readable message if unreachable. */
  models(): Promise<string[]>;
  /** Ask for JSON that fits the schema. */
  ask(model: string, system: string, prompt: string, schema: object, signal: AbortSignal): Promise<unknown>;
}

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/;

/** OLLAMA_HOST may be a bare host, host:port or URL. 0.0.0.0 means "listen everywhere", so talk to loopback. */
export function ollamaUrl(host = process.env.OLLAMA_HOST): URL {
  const u = new URL(!host ? "http://127.0.0.1:11434" : /^https?:\/\//.test(host) ? host : `http://${host}`);
  if (u.hostname === "0.0.0.0") u.hostname = "127.0.0.1";
  if (!u.port && host && !/^https?:\/\//.test(host)) u.port = "11434";
  return u;
}

export function ollama(url = ollamaUrl()): Provider {
  const down = () => new Error(`Can't reach Ollama at ${url.host}. Is it running?`);
  return {
    id: "ollama",
    destination: LOOPBACK.test(url.hostname) ? "this computer" : url.host,
    async models() {
      const r = await fetch(new URL("/api/tags", url), { signal: AbortSignal.timeout(4000) }).catch(() => { throw down(); });
      if (!r.ok) throw new Error(`Ollama answered with an error (${r.status}).`);
      const { models } = (await r.json()) as { models: { name: string; remote_host?: string }[] };
      const usable = models
        // Ollama can pass prompts on to its cloud. That would send code away without saying so.
        .filter((m) => !m.remote_host && !/[:-]cloud$/.test(m.name))
        // These complete code or make embeddings; they don't answer questions.
        .filter((m) => !/embed|bge-|minilm|starcoder|-base\b/i.test(m.name)).map((m) => m.name);
      const rank = (n: string) => { const i = [/qwen.*coder/i, /qwen|gemma|gpt-oss|mistral|devstral/i, /llama|phi/i].findIndex((r) => r.test(n)); return i < 0 ? 9 : i; };
      return usable.sort((a, b) => rank(a) - rank(b));
    },
    async ask(model, system, prompt, schema, signal) {
      const r = await fetch(new URL("/api/chat", url), {
        method: "POST", signal,
        body: JSON.stringify({
          model, stream: false, format: schema, options: { temperature: 0, num_ctx: 4096, num_predict: 200 },
          messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
        }),
      }).catch((e) => { throw signal.aborted ? e : down(); });
      const body: any = await r.json();
      if (!r.ok) throw new Error(`Ollama: ${body.error ?? r.status}`);
      return JSON.parse(body.message.content);
    },
  };
}
