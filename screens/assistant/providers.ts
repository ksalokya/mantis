/** Who answers in the assistant. Shared by FE (labels) and BE (calls). Pure data here. Nothing goes to a cloud service. */
import type { AiProvider } from '@mantis/core';

export interface ProviderInfo {
  id: AiProvider;
  name: string;
  blurb: string;
  /** Suggested model; the user can pick any model the server offers. */
  model: string;
}

export const AI_PROVIDERS: ProviderInfo[] = [
  { id: 'builtin', name: 'Built-in', blurb: 'No AI model. Rule-based answers worked out on this computer', model: '' },
  { id: 'local', name: 'Ollama (local model)', blurb: 'A model running on your own computer: Ollama, LM Studio or any OpenAI-compatible server', model: 'llama3.1' },
];

export const providerInfo = (id?: AiProvider) => AI_PROVIDERS.find((p) => p.id === id);
