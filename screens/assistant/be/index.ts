import { fmtBytes, parseWhen, reasonText, ruleText, type AiProvider, type Fired, type IconName } from '@mantis/core';
import { defineBackend, type ScreenContext } from '@mantis/platform';
import { meta } from '../meta';
import { providerInfo } from '../providers';
import { analyze, liveAnswer, type Answer } from './analyze';
import { historyFor, historyLines } from './history';
import { chat, listModels, type ChatMessage, type LlmConfig } from './llm';

export type { Answer } from './analyze';
export type { ChatMessage } from './llm';

export interface AssistantSnapshot {
  enabled: boolean;
  provider?: AiProvider;
  model: string;
  baseUrl: string;
  /** Whether a key for the local server is saved (the key itself never leaves the main process). */
  hasKey: boolean;
  /** Starter questions, grouped: about right now, or about the past (from history). */
  suggestions: { q: string; icon: IconName; past?: boolean }[];
  /** A quick look at the readings, shown before the first question. */
  now: { summary: string; measurements: Answer['measurements']; issues: number };
  /** Where answers about the past come from. */
  history: { days: number; bytes: number };
  /** Whether app names go into answers. */
  sharesNames: boolean;
  /** The last 24 hours from history, for the side panel. */
  day: {
    recordedMs: number;
    stats: { label: string; avg: string; peak: string }[];
    apps: { name: string; avgCpu: number }[];
  };
  /** Moments worth asking about: slow stretches from history and alerts that fired. */
  moments: { at: number; text: string; kind: 'slow' | 'alert' }[];
  /** The model server is on another machine and the user has not decided about app names yet. */
  askNames: boolean;
}

export interface ChatReply {
  text?: string;
  answer?: Answer;
}

const KEY = 'ai.local';
/** Keys from the removed cloud providers; deleted from this computer when the screen loads. */
const OLD_KEYS = ['ai.openai', 'ai.anthropic', 'ai.gemini'];

/** App names may go to the model: the user said yes, or the model runs on this very computer. */
function mayShareNames(ctx: ScreenContext): boolean {
  const a = ctx.settings().assistant;
  if (a.shareProcessNames !== 'ask') return a.shareProcessNames === 'always';
  return a.provider === 'local' && isThisComputer(a.baseUrl);
}

/** Whether answers may show app names: the built-in assistant stays on this computer, so only "Never" hides them. */
function showsNames(ctx: ScreenContext): boolean {
  const a = ctx.settings().assistant;
  return !a.provider || a.provider === 'builtin' ? a.shareProcessNames !== 'never' : mayShareNames(ctx);
}

/** The CPU check ends with "Top: <app> at 40%." — cut that when names are private. */
export const withoutApp = (cause: string) => cause.replace(/\s*Top: .*$/, '');

function isThisComputer(url: string): boolean {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** What the model is told about this computer. App names only when allowed. */
async function systemPrompt(ctx: ScreenContext, question: string): Promise<string> {
  const share = mayShareNames(ctx);
  const a = await liveAnswer(ctx, question, share);
  const now = Date.now();
  const asked = parseWhen(question, now);
  const day = { from: now - 86_400_000, to: now };
  const history = [
    ...(asked ? historyLines(await historyFor(ctx, asked), `${asked.label} (what the user asked about)`, share) : []),
    ...historyLines(await historyFor(ctx, day), 'the last 24 hours', share),
  ];
  const procs = share ? (await ctx.platform.processes()).sort((x, y) => y.cpuPct - x.cpuPct).slice(0, 8) : [];
  const os = await ctx.platform.osInfo();
  return [
    'You are the assistant inside Mantis, a system monitor. Explain the user\'s computer performance in simple, everyday English for beginners.',
    'Use only the readings below; if something is not measured, say so. Keep answers short. You cannot change anything on the computer —',
    'when a fix needs an action, name the Mantis screen where the user can do it (Processes, Memory, Storage, Hardware & Cooling, Settings).',
    `The time on this computer is ${new Date(now).toLocaleString()}.`,
    '',
    `Computer: ${os.release} (${os.arch})${ctx.demo ? ' — DEMO DATA, not real readings' : ''}`,
    'Live readings:',
    ...a.measurements.map((m) => `- ${m.label}: ${m.value}${m.warn ? ' (over the user\'s limit)' : ''}`),
    a.causes.length ? `Local checks found: ${a.causes.map((c) => (share ? c : withoutApp(c))).join(' ')}` : 'Local checks found nothing over the user\'s limits.',
    a.ruledOut.length ? `Ruled out: ${a.ruledOut.join(', ')}.` : '',
    procs.length ? `Busiest processes: ${procs.map((p) => `${p.name} ${p.cpuPct.toFixed(0)}% CPU ${fmtBytes(p.memBytes)}`).join('; ')}` : 'Process names are not shared.',
    '',
    ...history,
  ].filter((x) => x !== '').join('\n');
}

async function config(ctx: ScreenContext, over?: Partial<LlmConfig> & { key?: string }): Promise<LlmConfig> {
  const s = ctx.settings().assistant;
  return {
    provider: 'local',
    model: over?.model ?? s.model,
    baseUrl: over?.baseUrl ?? s.baseUrl,
    key: over?.key || (await ctx.secrets.get(KEY)),
  };
}

/** The last 24 hours, summed up, plus the moments worth asking about. */
async function recent(ctx: ScreenContext, names: boolean): Promise<Pick<AssistantSnapshot, 'day' | 'moments'>> {
  const now = Date.now();
  const h = await historyFor(ctx, { from: now - 86_400_000, to: now }).catch(() => undefined);
  const stat = (k: string, label: string, unit: string) => {
    const m = h?.metrics[k];
    return m ? [{ label, avg: `${m.avg.toFixed(0)}${unit}`, peak: `${m.peak.toFixed(0)}${unit}` }] : [];
  };
  const log = ctx.shared.get('rules:log') as (() => Fired[]) | undefined;
  const moments: AssistantSnapshot['moments'] = [
    ...(h?.slow ?? []).map((x) => ({ at: x.from, kind: 'slow' as const, text: `Slow for ${Math.max(1, Math.round((x.to - x.from) / 60_000))} min — ${reasonText(x.reasons)} at the limit${names && x.apps[0] ? `, mostly ${x.apps[0].name}` : ''}` })),
    ...(log?.() ?? []).filter((f) => f.at > now - 86_400_000).map((f) => ({ at: f.at, kind: 'alert' as const, text: `Alert: ${ruleText(f.rule)}` })),
  ].sort((a, b) => b.at - a.at).slice(0, 4);
  return {
    day: {
      recordedMs: h?.recordedMs ?? 0,
      stats: [...stat('cpu.load', 'CPU', '%'), ...stat('mem.used', 'Memory', '%'), ...stat('cpu.temp', 'CPU temp', ' °C'), ...stat('gpu.load', 'GPU', '%')],
      apps: names ? (h?.apps ?? []).slice(0, 3).map((a) => ({ name: a.name, avgCpu: a.avgCpu })) : [],
    },
    moments,
  };
}

export default defineBackend<AssistantSnapshot>({
  meta,
  async snapshot(ctx) {
    const s = ctx.settings().assistant;
    for (const k of OLD_KEYS) if (await ctx.secrets.has(k)) await ctx.secrets.set(k, undefined);
    return {
      enabled: s.enabled,
      provider: s.provider,
      model: s.model,
      baseUrl: s.baseUrl,
      hasKey: await ctx.secrets.has(KEY),
      askNames: !!s.provider && s.provider !== 'builtin' && s.shareProcessNames === 'ask' && !mayShareNames(ctx),
      suggestions: [
        { q: 'Why is my computer slow?', icon: 'gauge' },
        { q: 'What is using my CPU?', icon: 'cpu' },
        { q: 'Is memory pressure high?', icon: 'memory' },
        { q: 'Am I running hot?', icon: 'thermals' },
        { q: 'Why was it slow in the last hour?', icon: 'history', past: true },
        { q: 'What was using my CPU yesterday?', icon: 'processes', past: true },
      ],
      now: await liveAnswer(ctx, 'general', showsNames(ctx)).then((a) => ({ summary: a.summary.replace(/^Looking at system health: (.)/, (_, c: string) => c.toUpperCase()), measurements: a.measurements, issues: a.causes.length })),
      history: { days: ctx.settings().historyDays, bytes: await ctx.history.sizeBytes().catch(() => 0) },
      sharesNames: showsNames(ctx),
      ...(await recent(ctx, showsNames(ctx))),
    };
  },
  // The assistant reads and explains. None of these actions change anything on the computer.
  actions: {
    saveProvider: {
      async run(ctx, a: { provider: AiProvider; model?: string; baseUrl?: string; key?: string }) {
        const info = providerInfo(a.provider);
        if (!info) return { ok: false, message: 'Unknown provider' };
        if (a.key !== undefined && a.provider === 'local') await ctx.secrets.set(KEY, a.key.trim() || undefined);
        const cur = ctx.settings().assistant;
        await ctx.updateSettings({ assistant: { ...cur, enabled: true, provider: a.provider, model: (a.model ?? '').trim() || info.model, baseUrl: (a.baseUrl ?? cur.baseUrl).trim() } });
        return { ok: true, message: `Using ${info.name}.` };
      },
    },
    listModels: {
      async run(ctx, a: { provider: AiProvider; baseUrl?: string; key?: string }) {
        if (a.provider === 'builtin') return { ok: true, message: '', data: [] };
        try {
          const models = await listModels(await config(ctx, { baseUrl: a.baseUrl, key: a.key }));
          return { ok: true, message: `Connected · ${models.length} models`, data: models };
        } catch (e) {
          return { ok: false, message: `Could not connect: ${(e as Error).message}` };
        }
      },
    },
    forgetKey: {
      async run(ctx) {
        await ctx.secrets.set(KEY, undefined);
        return { ok: true, message: 'Key removed from this computer.' };
      },
    },
    chat: {
      async run(ctx, a: { messages: ChatMessage[] }) {
        const s = ctx.settings().assistant;
        const msgs = (a.messages ?? []).slice(-12).map((m) => ({ role: m.role, content: String(m.content).slice(0, 4000) }));
        const q = [...msgs].reverse().find((m) => m.role === 'user')?.content ?? '';
        if (!s.enabled) return { ok: false, message: 'The assistant is off.' };
        if (!s.provider || s.provider === 'builtin') return { ok: true, message: '', data: { answer: await analyze(ctx, q.slice(0, 300), showsNames(ctx)) } satisfies ChatReply };
        try {
          const text = await chat(await config(ctx), await systemPrompt(ctx, q), msgs);
          return { ok: true, message: '', data: { text: text || '(The model sent an empty reply.)' } satisfies ChatReply };
        } catch (e) {
          return { ok: false, message: `${providerInfo(s.provider)?.name}: ${(e as Error).message}` };
        }
      },
    },
  },
});
