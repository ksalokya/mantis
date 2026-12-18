/** HTTP calls to a local, OpenAI-compatible model server (Ollama, LM Studio, llama.cpp). Runs in the main process. */
export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LlmConfig {
  provider: 'local';
  model: string;
  baseUrl: string;
  /** Only if the server asks for one. */
  key?: string;
}

const trimSlash = (u: string) => u.replace(/\/+$/, '');
const bearer = (key?: string): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {});

async function post(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<any> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const text = await r.text();
  let j: any;
  try {
    j = JSON.parse(text);
  } catch {
    j = undefined;
  }
  if (!r.ok) throw new Error(j?.error?.message ?? j?.message ?? `${r.status} ${r.statusText}`);
  return j;
}

async function get(url: string, headers: Record<string, string>): Promise<any> {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  const j = await r.json().catch(() => undefined);
  if (!r.ok) throw new Error(j?.error?.message ?? `${r.status} ${r.statusText}`);
  return j;
}

export async function chat(c: LlmConfig, system: string, messages: ChatMessage[]): Promise<string> {
  // Local models can be slow on the first reply while they load.
  const j = await post(`${trimSlash(c.baseUrl)}/chat/completions`, bearer(c.key), { model: c.model, messages: [{ role: 'system', content: system }, ...messages] }, 180_000);
  return String(j.choices?.[0]?.message?.content ?? '').trim();
}

/** Lists the models the server offers — doubles as a connection test. */
export async function listModels(c: Omit<LlmConfig, 'model'>): Promise<string[]> {
  const j = await get(`${trimSlash(c.baseUrl)}/models`, bearer(c.key));
  return (j.data ?? j.models ?? []).map((m: any) => String(m.id ?? m.name));
}
