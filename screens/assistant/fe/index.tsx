import { useEffect, useRef, useState, type ReactNode } from 'react';
import { fmtBytes, type AiProvider, type IconName } from '@mantis/core';
import { Card, Chip, Empty, Icon, Logo, Page, PageSkeleton, Skeleton, Toast, navigate, useAction, useSettings, useSnapshot } from '@mantis/ui';
import type { Answer, AssistantSnapshot, ChatMessage, ChatReply } from '../be';
import { meta } from '../meta';
import { AI_PROVIDERS, providerInfo } from '../providers';

const input = { width: '100%', background: 'var(--panel-2)', border: '1px solid var(--line)', borderRadius: 9, padding: '9px 12px', color: 'var(--ink)', font: 'inherit' } as const;

function AnswerCard({ a }: { a: Answer }) {
  return (
    <>
      <div>{a.summary}</div>
      <div className="kpis" style={{ marginTop: 10 }}>
        {a.measurements.map((m) => <div key={m.label} className="card" style={{ padding: 10 }}><div className="sub">{m.label}</div><div className="mono" style={{ color: m.warn ? 'var(--orange)' : undefined }}>{m.value}</div></div>)}
      </div>
      {!!a.causes.length && (<><div className="label" style={{ marginTop: 12 }}>Likely causes</div><ol style={{ margin: '6px 0', paddingLeft: 18 }}>{a.causes.map((c) => <li key={c}>{c}</li>)}</ol></>)}
      {a.actions.map((x) => (
        <div key={x.label} className="row card" style={{ justifyContent: 'space-between', marginTop: 6, padding: 10 }}>
          <span>{x.label}</span>
          {x.kind === 'review' ? <button className="btn" onClick={() => navigate(x.screen)}>Open</button> : <span className="sub">For you</span>}
        </div>
      ))}
      {!!a.ruledOut.length && <div className="sub" style={{ marginTop: 10 }}>Not caused by: {a.ruledOut.join(', ')}.</div>}
    </>
  );
}

const PROS: Record<AiProvider, { icon: IconName; good: string[]; bad: string }> = {
  builtin: { icon: 'gauge', good: ['Instant answers, works offline', 'Nothing to install'], bad: 'Answers a fixed set of questions' },
  local: { icon: 'sparkle', good: ['Ask anything, in your own words', 'Runs on this computer'], bad: 'Needs Ollama and a model download (about 5 GB). Slower without a graphics card.' },
};

const TOPICS: { icon: IconName; title: string; sub: string }[] = [
  { icon: 'cpu', title: 'CPU and apps', sub: 'Busy cores, the app behind them' },
  { icon: 'memory', title: 'Memory', sub: 'Pressure and what fills it' },
  { icon: 'thermals', title: 'Temperatures', sub: 'CPU and graphics near their limits' },
  { icon: 'fans', title: 'Fans', sub: 'Spinning slower than they should' },
  { icon: 'storage', title: 'Storage', sub: 'Drives running out of space' },
  { icon: 'history', title: 'The past', sub: '“Yesterday”, “last hour”, from history' },
];

/** Small models that run on an ordinary laptop. Sizes are the download, roughly. */
const MODELS: { id: string; size: string; note: string }[] = [
  { id: 'llama3.2:3b', size: '2.0 GB', note: 'Light and quick — good for most laptops' },
  { id: 'llama3.1', size: '4.9 GB', note: 'Better answers, wants 8 GB+ of free memory' },
  { id: 'qwen2.5:7b', size: '4.7 GB', note: 'Strong at reading numbers' },
  { id: 'gemma2:2b', size: '1.6 GB', note: 'Smallest; fine on older computers' },
];

/** What an answer looks like, so the choice is concrete. Sample data, not this computer's. */
function Example({ p }: { p: AiProvider }) {
  const q = p === 'builtin' ? 'Why is my computer slow?' : 'Why was my laptop slow around 3 pm yesterday?';
  return (
    <div className="grid">
      <div className="row" style={{ justifyContent: 'space-between' }}><div className="label">Example answer</div><span className="sub">Sample, not your data</span></div>
      <div className="card" style={{ padding: 18, display: 'grid', gap: 12 }}>
        <div className="card" style={{ justifySelf: 'end', padding: '8px 13px', background: 'var(--panel-2)' }}>{q}</div>
        <div className="card" style={{ padding: 14, maxWidth: '92%' }}>
          <div className="row" style={{ marginBottom: 8 }}><Logo size={18} word={false} /><b style={{ fontSize: 12.5 }}>{p === 'builtin' ? 'Built-in' : 'Ollama · llama3.2:3b'}</b></div>
          {p === 'builtin' ? (
            <>
              <div>Memory is nearly full (91%), so the system pages to disk. 1 more thing could add to it.</div>
              <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                {[['CPU now', '38%'], ['CPU temp', '64 °C'], ['Memory', '91% · 1.3 GB free', true]].map(([k, v, w]) => (
                  <span key={k as string} className="card" style={{ padding: '6px 10px' }}><span className="sub">{k} </span><span className="mono" style={{ color: w ? 'var(--orange)' : undefined }}>{v}</span></span>
                ))}
              </div>
              <div className="row card" style={{ justifyContent: 'space-between', marginTop: 10, padding: 10 }}><span>Find what is using memory</span><span className="btn" style={{ pointerEvents: 'none' }}>Open</span></div>
              <div className="sub" style={{ marginTop: 8 }}>Not caused by: fans, GPU temperature, CPU temperature.</div>
            </>
          ) : (
            <div style={{ lineHeight: 1.55 }}>
              Around 3 pm your CPU stayed near 95% for about 20 minutes, and most of it was your web browser. Memory and temperatures were normal, so it was not heat or a full memory. If it happens again, check the browser’s tabs on the <b>Processes</b> screen.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const Step = ({ n, children }: { n: number; children: ReactNode }) => (
  <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
    <span className="mono" style={{ flex: 'none', width: 22, height: 22, borderRadius: 99, display: 'grid', placeItems: 'center', fontSize: 11, background: 'var(--cyan-soft)', color: 'var(--cyan)' }}>{n}</span>
    <div style={{ paddingTop: 2 }}>{children}</div>
  </div>
);

/** Step 1: pick who answers and connect it. */
function Setup({ d, onDone, cancel }: { d: AssistantSnapshot; onDone: () => void; cancel?: () => void }) {
  const { run, pending, result } = useAction(meta.id);
  const [p, setP] = useState<AiProvider>(d.provider ?? 'builtin');
  const info = providerInfo(p)!;
  const [key, setKey] = useState('');
  const [model, setModel] = useState(d.provider === p ? d.model : '');
  const [baseUrl, setBaseUrl] = useState(d.baseUrl);
  const [models, setModels] = useState<string[]>([]);
  useEffect(() => {
    setModel(d.provider === p ? d.model : '');
    setModels([]);
    setKey('');
  }, [p, d.provider, d.model]);

  // Quietly checks whether a model server answers at the address; no toast.
  const probe = useAction(meta.id);
  const [found, setFound] = useState<string[] | null>();
  const detect = async () => {
    const r = await probe.run('listModels', { provider: 'local', baseUrl, key: key || undefined });
    setFound(r.ok ? ((r.data as string[]) ?? []) : null);
    if (r.ok) setModels((r.data as string[]) ?? []);
  };
  useEffect(() => void detect(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const test = async () => {
    const r = await run('listModels', { provider: p, baseUrl, key: key || undefined });
    setFound(r.ok ? ((r.data as string[]) ?? []) : null);
    if (r.ok) setModels((r.data as string[]) ?? []);
  };
  const save = async () => {
    const r = await run('saveProvider', { provider: p, model, baseUrl, key: key || undefined });
    if (r.ok) onDone();
  };

  return (
    <div className="split fill setup" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(340px, 440px)' }}>
      <div className="grid" style={{ alignContent: 'start', gap: 18 }}>
        <div className="grid">
          <div className="label">1 · Choose who answers</div>
          <div className="cards">
            {AI_PROVIDERS.map((x) => (
              <Card key={x.id} selected={p === x.id} onClick={() => setP(x.id)} style={{ padding: 18 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="row" style={{ gap: 10 }}>
                    <span className="empty-icon" style={{ margin: 0 }}><Icon name={PROS[x.id].icon} size={20} /></span>
                    <b style={{ fontSize: 15 }}>{x.name}</b>
                  </span>
                  {d.provider === x.id ? <Chip tone="green">In use</Chip> : <Chip tone="green">On this PC</Chip>}
                </div>
                <div className="sub" style={{ marginTop: 10, fontSize: 12.5 }}>{x.blurb}.</div>
                <div className="grid" style={{ gap: 6, marginTop: 12 }}>
                  {PROS[x.id].good.map((g) => <div key={g} className="row" style={{ fontSize: 12.5 }}><span style={{ color: 'var(--green)' }}>✓</span>{g}</div>)}
                  <div className="row sub" style={{ fontSize: 12, alignItems: 'flex-start' }}><span>–</span>{PROS[x.id].bad}</div>
                </div>
              </Card>
            ))}
          </div>
        </div>
        <div className="grid">
          <div className="label">What it looks at</div>
          <div className="cards" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            {TOPICS.map((t) => (
              <div key={t.title} className="card row" style={{ gap: 12, padding: 14 }}>
                <span style={{ color: 'var(--cyan)', display: 'grid' }}><Icon name={t.icon} size={22} /></span>
                <div><div style={{ fontWeight: 600 }}>{t.title}</div><div className="sub">{t.sub}</div></div>
              </div>
            ))}
          </div>
          <div className="sub">Both read your live readings and history only. Neither can end apps or change fans — answers point to the screen where you decide.</div>
        </div>
        <Example p={p} />
      </div>

      <div className="grid" style={{ alignContent: 'start' }}>
      <Card style={{ padding: 18 }}>
        <div className="label">2 · {p === 'builtin' ? 'Ready to use' : `Connect ${info.name}`}</div>
        {p === 'builtin' ? (
          <div className="grid" style={{ gap: 12, marginTop: 14 }}>
            <div>No setup needed. Answers come from checks on your live readings and the history Mantis keeps.</div>
            <Step n={1}>Pick a question or type your own.</Step>
            <Step n={2}>Mantis compares your readings with your alert limits.</Step>
            <Step n={3}>You get the likely cause, what was ruled out, and where to fix it.</Step>
          </div>
        ) : (
          <div className="grid" style={{ gap: 14, marginTop: 14 }}>
            <Step n={1}>Install Ollama from <span className="mono">ollama.com</span></Step>
            <Step n={2}>In a terminal, run <span className="mono" style={{ background: 'var(--panel-2)', padding: '1px 6px', borderRadius: 6 }}>ollama pull llama3.1</span></Step>
            <Step n={3}>Check the address, then test the connection.</Step>
            <label className="grid" style={{ gap: 4 }}><span className="sub">Server address</span>
              <input style={input} value={baseUrl} onChange={(e: { target: { value: string } }) => setBaseUrl(e.target.value)} placeholder="http://localhost:11434/v1" />
              <span className="sub">Ollama: http://localhost:11434/v1 · LM Studio: http://localhost:1234/v1</span>
            </label>
            <label className="grid" style={{ gap: 4 }}><span className="sub">Model</span>
              <div className="row">
                <input style={{ ...input, flex: 1 }} list="ai-models" value={model} onChange={(e: { target: { value: string } }) => setModel(e.target.value)} placeholder={info.model} />
                <button className="btn" onClick={test} disabled={!!pending}>{pending === 'listModels' ? 'Checking…' : 'Test'}</button>
              </div>
              <datalist id="ai-models">{models.map((m) => <option key={m} value={m} />)}</datalist>
              {models.length > 0 && <span className="sub" style={{ color: 'var(--green)' }}>Connected · {models.length} models — pick one above</span>}
            </label>
            <details>
              <summary className="sub" style={{ cursor: 'pointer' }}>API key (only if your server asks for one)</summary>
              <input style={{ ...input, marginTop: 6 }} type="password" autoComplete="off" value={key} onChange={(e: { target: { value: string } }) => setKey(e.target.value)} placeholder={d.hasKey ? '•••••••• saved — type to replace' : 'Leave empty for Ollama'} />
              {d.hasKey && <button className="btn" style={{ marginTop: 6 }} onClick={() => run('forgetKey', {})}>Remove saved key</button>}
            </details>
          </div>
        )}
        <div className="card row" style={{ marginTop: 16, padding: 10, gap: 10, borderColor: 'color-mix(in srgb, var(--green) 45%, transparent)' }}>
          <span style={{ color: 'var(--green)' }}>●</span>
          <span className="sub">{p === 'local' ? 'Questions and readings go only to the address above. Keep it on this computer.' : 'Everything stays on this computer.'}</span>
        </div>
        <div className="row" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
          {cancel && <button className="btn" onClick={cancel}>Cancel</button>}
          <button className="btn primary" onClick={save} disabled={!!pending}>{p === 'builtin' ? 'Start asking' : 'Save & start chatting'}</button>
        </div>
      </Card>

      <Card style={{ padding: 18 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="label">Ollama on this computer</div>
          {probe.pending ? <Chip tone="muted">Checking…</Chip> : found ? <Chip tone="green"><span className="dot" /> Running</Chip> : <Chip tone="muted">Not found</Chip>}
        </div>
        <div className="sub" style={{ marginTop: 8, fontSize: 12 }}>
          {found
            ? found.length ? `${found.length} model${found.length > 1 ? 's' : ''} installed at ${baseUrl}.` : `Running at ${baseUrl}, but no models yet. Pull one from the list below.`
            : `Nothing answers at ${baseUrl}. Start the Ollama app, then check again.`}
        </div>
        {!!found?.length && (
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
            {found.slice(0, 8).map((m) => <button key={m} className="btn" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => { setP('local'); setTimeout(() => setModel(m)); }}>{m}</button>)}
          </div>
        )}
        <button className="btn" style={{ marginTop: 12 }} onClick={detect} disabled={!!probe.pending}>Check again</button>
      </Card>

      <Card style={{ padding: 18 }}>
        <div className="label">Models that suit a laptop</div>
        <div className="grid" style={{ gap: 0, marginTop: 8 }}>
          {MODELS.map((m) => (
            <button key={m.id} className="row" onClick={() => { setP('local'); setTimeout(() => setModel(m.id)); }}
              style={{ justifyContent: 'space-between', padding: '9px 0', background: 'none', border: 0, borderTop: '1px solid var(--line)', cursor: 'pointer', textAlign: 'left', width: '100%' }}>
              <span><span className="mono" style={{ color: model === m.id ? 'var(--cyan)' : undefined }}>{m.id}</span>{found?.some((x) => x.startsWith(m.id.split(':')[0])) && <span className="sub" style={{ color: 'var(--green)' }}> · installed</span>}<div className="sub">{m.note}</div></span>
              <span className="mono sub">{m.size}</span>
            </button>
          ))}
        </div>
        <div className="sub" style={{ marginTop: 8 }}>Click one to use it. To download: <span className="mono">ollama pull &lt;name&gt;</span></div>
      </Card>
      </div>
      <Toast message={result?.message} ok={result?.ok} />
    </div>
  );
}

/**
 * Height left in the main area below this element, so the chat fills the window and the page never scrolls.
 * Measured, not 100vh: the interface-size setting zooms the app, and then 100vh no longer matches.
 */
function useFitHeight(ref: { current: HTMLElement | null }): number | undefined {
  const [h, setH] = useState<number>();
  useEffect(() => {
    const fit = () => {
      const el = ref.current;
      const main = el?.closest('.m-main') as HTMLElement | null;
      if (!el || !main) return;
      const z = parseFloat(getComputedStyle(main.closest('.m-shell') ?? main).zoom) || 1;
      const top = (el.getBoundingClientRect().top - main.getBoundingClientRect().top) / z + main.scrollTop;
      const padBottom = parseFloat(getComputedStyle(main).paddingBottom) || 0;
      setH(Math.max(420, Math.floor(main.clientHeight - top - padBottom)));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [ref]);
  return h;
}

type Msg = { role: 'user' | 'assistant'; text?: string; answer?: Answer; error?: string };

/** "Why was it slow at 3:05 pm yesterday?" — a question the built-in time parser understands. */
function askAbout(at: number): string {
  const d = new Date(at);
  const yesterday = d.toDateString() !== new Date().toDateString();
  return `Why was it slow at ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()}${yesterday ? ' yesterday' : ''}?`;
}
const clock = (t: number) => new Date(t).toLocaleString([], { weekday: new Date(t).toDateString() === new Date().toDateString() ? undefined : 'short', hour: 'numeric', minute: '2-digit' });

const Fact = ({ k, v, ok }: { k: string; v: string; ok?: boolean }) => (
  <div className="row" style={{ justifyContent: 'space-between', padding: '7px 0', borderTop: '1px solid var(--line)' }}>
    <span className="sub">{k}</span><span style={{ color: ok ? 'var(--green)' : undefined, textAlign: 'right' }}>{v}</span>
  </div>
);

/** Step 2: chat. Messages live only in this window. */
function Chat({ d, onChange }: { d: AssistantSnapshot; onChange: () => void }) {
  const { run, pending } = useAction(meta.id);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const FIT = useFitHeight(box);
  const [settings, setSettings] = useSettings();
  const info = providerInfo(d.provider)!;
  const names = (shareProcessNames: 'always' | 'never') => setSettings({ assistant: { ...settings.assistant, shareProcessNames } });
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs.length, pending]);

  const ask = async (q: string) => {
    q = q.trim();
    if (!q || pending) return;
    const next: Msg[] = [...msgs, { role: 'user', text: q }];
    setMsgs(next);
    setDraft('');
    const history: ChatMessage[] = next.map((m) => ({ role: m.role, content: m.text ?? m.answer?.summary ?? '' })).filter((m) => m.content);
    const r = await run('chat', { messages: history });
    const rep = r.data as ChatReply | undefined;
    setMsgs((m) => [...m, r.ok && rep ? { role: 'assistant', text: rep.text, answer: rep.answer } : { role: 'assistant', error: r.message }]);
  };

  const group = (past: boolean) => (
    <div className="grid" style={{ gap: 8, alignContent: 'start' }}>
      <div className="label">{past ? 'Looking back' : 'Right now'}</div>
      {d.suggestions.filter((s) => !!s.past === past).map((s) => (
        <button key={s.q} className="btn" style={{ justifyContent: 'flex-start', gap: 10, padding: '8px 14px', textAlign: 'left' }} onClick={() => ask(s.q)}>
          <span style={{ color: 'var(--cyan)', display: 'grid' }}><Icon name={s.icon} size={18} /></span>{s.q}
        </button>
      ))}
    </div>
  );

  return (
    <div ref={box} className="split" style={{ gridTemplateColumns: 'minmax(0, 1fr) 320px', height: FIT }}>
      <Card style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto' }}>
          {!msgs.length && (
            <div style={{ margin: 'auto', width: '100%', maxWidth: 940, padding: '4px 8px' }}>
              <div className="row" style={{ gap: 14, justifyContent: 'center' }}>
                <Logo size={40} word={false} />
                <div>
                <h3 style={{ margin: '0 0 2px', fontSize: 19 }}>Ask about your computer</h3>
                <div className="sub" style={{ fontSize: 12.5 }}>{info.name} answers from your live readings and history{info.id === 'builtin' ? ', worked out on this computer.' : '.'}</div>
                </div>
              </div>
              <div className="card" style={{ marginTop: 16, padding: '12px 14px', background: 'var(--panel-2)', borderColor: d.now.issues ? 'color-mix(in srgb, var(--orange) 45%, transparent)' : undefined }}>
                <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <span className="label">Quick check</span>
                  {d.now.issues ? <Chip tone="orange">{d.now.issues} to look at</Chip> : <Chip tone="green">All normal</Chip>}
                </div>
                <div style={{ marginTop: 8 }}>{d.now.summary}</div>
                <div className="kpis" style={{ marginTop: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
                  {d.now.measurements.map((m) => <div key={m.label}><div className="sub">{m.label}</div><div className="mono" style={{ color: m.warn ? 'var(--orange)' : undefined, marginTop: 2, fontSize: 12.5 }}>{m.value}</div></div>)}
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 18, marginTop: 16 }}>
                {group(false)}
                {group(true)}
              </div>
              <div className="grid" style={{ gap: 8, marginTop: 16 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}><div className="label">Worth asking about</div><span className="sub">Last 24 hours</span></div>
                {d.moments.length ? d.moments.map((m) => (
                  <div key={m.at + m.text} className="card row" style={{ padding: '10px 14px', gap: 12 }}>
                    <span style={{ color: m.kind === 'alert' ? 'var(--orange)' : 'var(--cyan)', display: 'grid' }}><Icon name={m.kind === 'alert' ? 'alert' : 'history'} size={18} /></span>
                    <span className="mono sub" style={{ minWidth: 86 }}>{clock(m.at)}</span>
                    <span style={{ flex: 1 }}>{m.text}</span>
                    <button className="btn" onClick={() => ask(askAbout(m.at))}>Ask why</button>
                  </div>
                )) : (
                  <div className="card row" style={{ padding: '12px 14px', gap: 12 }}>
                    <span style={{ color: 'var(--green)', display: 'grid' }}><Icon name="history" size={18} /></span>
                    <span className="sub">No slow moments or alerts in the last 24 hours. When something happens, it shows up here so you can ask about it.</span>
                  </div>
                )}
              </div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className="fade-in" style={{ alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: m.role === 'user' ? '75%' : '92%' }}>
              {m.role === 'user' ? (
                <div className="card" style={{ padding: '9px 13px', background: 'var(--panel-2)' }}>{m.text}</div>
              ) : (
                <div className="card" style={{ padding: 13, borderColor: m.error ? 'var(--orange)' : undefined }}>
                  <div className="row" style={{ marginBottom: 6 }}><Logo size={18} word={false} /><b style={{ fontSize: 12.5 }}>{info.name}{d.model && info.id !== 'builtin' ? ` · ${d.model}` : ''}</b></div>
                  {m.error ? <div style={{ color: 'var(--orange)' }}>{m.error}</div> : m.answer ? <AnswerCard a={m.answer} /> : <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.55 }}>{m.text}</div>}
                </div>
              )}
            </div>
          ))}
          {pending === 'chat' && <div className="card" style={{ padding: 13, maxWidth: '60%' }}><Skeleton h={14} w="70%" /><Skeleton h={14} style={{ marginTop: 8 }} /></div>}
          <div ref={end} />
        </div>
        {d.askNames && (
          <div className="card" style={{ padding: 10, marginTop: 12, borderColor: 'var(--orange)' }}>
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <span className="sub" style={{ flex: 1, minWidth: 220 }}>Questions like “what was using my CPU?” need app names. Your model server is on another machine — send app names to it?</span>
              <span className="row"><button className="btn" onClick={() => names('always')}>Allow</button><button className="btn" onClick={() => names('never')}>Never</button></span>
            </div>
          </div>
        )}
        <form className="row" style={{ marginTop: 12 }} onSubmit={(e: { preventDefault(): void }) => { e.preventDefault(); void ask(draft); }}>
          <input aria-label="Message" placeholder="Ask about your system… e.g. “why was it slow at 3 pm?”" value={draft} onChange={(e: { target: { value: string } }) => setDraft(e.target.value)} style={{ ...input, flex: 1, padding: '11px 14px' }} />
          <button className="btn primary" type="submit" disabled={!!pending || !draft.trim()}>Send</button>
        </form>
      </Card>
      <div className="grid" style={{ alignContent: 'start', minHeight: 0, overflowY: 'auto' }}>
        <Card>
          <div className="label">Answered by</div>
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 10 }}>
            <span className="row" style={{ gap: 10 }}><span className="empty-icon" style={{ margin: 0 }}><Icon name={PROS[info.id].icon} size={22} /></span><b>{info.name}</b></span>
            <Chip tone="green">On this PC</Chip>
          </div>
          {info.id !== 'builtin' && <div className="sub mono" style={{ marginTop: 8 }}>{d.model} · {d.baseUrl}</div>}
          <div className="sub" style={{ marginTop: 10, fontSize: 12 }}>Reads and explains. It never ends apps or changes fans — it points you to the screen where you decide.</div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn" style={{ flex: 1, justifyContent: 'center' }} onClick={onChange}>Change</button>
            {msgs.length > 0 && <button className="btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setMsgs([])}>New chat</button>}
            <button className="btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setSettings({ assistant: { ...settings.assistant, enabled: false } })}>Turn off</button>
          </div>
        </Card>
        <Card>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <div className="label">Last 24 hours</div>
            <span className="sub">{d.day.recordedMs ? `${Math.round(d.day.recordedMs / 3_600_000 * 10) / 10} h recorded` : 'Nothing yet'}</span>
          </div>
          {d.day.stats.length ? (
            <>
              <div className="row sub" style={{ justifyContent: 'flex-end', gap: 0, fontSize: 10.5 }}><span style={{ width: 64, textAlign: 'right' }}>AVG</span><span style={{ width: 64, textAlign: 'right' }}>PEAK</span></div>
              {d.day.stats.map((x) => (
                <div key={x.label} className="row" style={{ padding: '6px 0', borderTop: '1px solid var(--line)', gap: 0 }}>
                  <span className="sub" style={{ flex: 1 }}>{x.label}</span>
                  <span className="mono" style={{ width: 64, textAlign: 'right' }}>{x.avg}</span>
                  <span className="mono" style={{ width: 64, textAlign: 'right' }}>{x.peak}</span>
                </div>
              ))}
              {!!d.day.apps.length && <div className="sub" style={{ marginTop: 10 }}>Busiest: {d.day.apps.map((a) => `${a.name} ${a.avgCpu.toFixed(1)}%`).join(' · ')}</div>}
              <button className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }} onClick={() => navigate('history')}>Open history</button>
            </>
          ) : <div className="sub">Mantis records while it runs. Come back later to ask about the past.</div>}
        </Card>
        <Card>
          <div className="label" style={{ marginBottom: 8 }}>What it uses</div>
          <Fact k="Live readings" v="CPU, memory, GPU, fans" />
          <Fact k="History" v={`Last ${d.history.days} days · ${fmtBytes(d.history.bytes)}`} />
          <Fact k="App names" v={d.sharesNames ? 'Used' : 'Not used'} />
          <Fact k="Leaves this PC" v="Nothing" ok />
        </Card>
      </div>
    </div>
  );
}

export default function AssistantPage() {
  const { data: d, error, refresh } = useSnapshot<AssistantSnapshot>(meta.id, 0);
  const [settings, setSettings] = useSettings();
  const [editing, setEditing] = useState(false);
  useEffect(() => void refresh(), [settings.assistant, refresh]);

  if (error && !d) return <Empty title="Assistant unavailable">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  const configured = !!d.provider && !editing;

  return (
    <Page crumb="Tools" title="AI Assistant" width="read" demo={settings.demoTelemetry}
      chips={<><span className="sub">Reads metrics only · cannot change anything</span><Chip tone={d.enabled ? 'green' : 'muted'}><span className="dot" /> {d.enabled ? (d.provider ? providerInfo(d.provider)?.name : 'Not set up') : 'Off'}</Chip></>}>
      {!d.enabled ? (
        <Empty title="The assistant is off" icon="sparkle">
          <button className="btn primary" style={{ marginTop: 10 }} onClick={() => setSettings({ assistant: { ...settings.assistant, enabled: true } })}>Turn it on</button>
        </Empty>
      ) : configured ? (
        <Chat d={d} onChange={() => setEditing(true)} />
      ) : (
        <Setup d={d} onDone={() => { setEditing(false); void refresh(); }} cancel={d.provider ? () => setEditing(false) : undefined} />
      )}
    </Page>
  );
}
