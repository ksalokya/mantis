import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { IconName } from '@mantis/core';
import { ART, Chip, Icon, Logo, Segmented } from '@mantis/ui';
import { AppWindow } from './AppWindow';
import { Everyday, SlowDemo } from './Demos';
import { RELEASE_CHANNEL } from '@mantis/core';
import { DOWNLOADS, OS_LABEL, RELEASES, SOURCE, VERSION, detectOs, downloadUrl, type Os } from './os';

/** Fades sections in as they scroll into view. Without IntersectionObserver everything just shows. */
function useReveal() {
  useEffect(() => {
    const els = document.querySelectorAll<HTMLElement>('.reveal');
    if (!('IntersectionObserver' in window)) { els.forEach((e) => e.setAttribute('data-in', '')); return; }
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.setAttribute('data-in', ''); io.unobserve(e.target); }
    }), { rootMargin: '0px 0px -8% 0px' });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
}

function useScrolled() {
  const [s, setS] = useState(false);
  useEffect(() => {
    const on = () => setS(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return s;
}

/** Tilts the isometric art toward the pointer for a light 3D feel. */
function Tilt({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [t, setT] = useState({ x: 0, y: 0 });
  return (
    <div className="stage" ref={ref}
      onMouseMove={(e: { clientX: number; clientY: number }) => {
        const r = ref.current!.getBoundingClientRect();
        setT({ x: ((e.clientY - r.top) / r.height - 0.5) * -8, y: ((e.clientX - r.left) / r.width - 0.5) * 10 });
      }}
      onMouseLeave={() => setT({ x: 0, y: 0 })}>
      <div className="glow" />
      <div className="stage-inner" style={{ transform: `rotateX(${t.x}deg) rotateY(${t.y}deg)` }}>{children}</div>
    </div>
  );
}

const Tag = ({ x, y, label, value, color = 'var(--cyan)' }: { x: number; y: number; label: string; value: string; color?: string }) => (
  <div className="float card mono" style={{ left: `${x}%`, top: `${y}%`, padding: '6px 10px', fontSize: 11 }}>
    <div className="sub" style={{ fontSize: 10 }}>{label}</div><div style={{ color }}>{value}</div>
  </div>
);

const Head = ({ n, kicker, title, lead }: { n: string; kicker: string; title: ReactNode; lead?: ReactNode }) => (
  <div className="head reveal">
    <div className="kicker"><span className="mono">{n}</span>{kicker}</div>
    <h2 className="display big">{title}</h2>
    {lead && <p className="lead">{lead}</p>}
  </div>
);

const PARTS = {
  cpu: { art: ART.cpu, title: 'Processor', text: 'Every core’s load, clock and temperature. See when one core holds back a game while the rest wait.', stats: [['Per core', 'load + clock'], ['Temp', 'package + cores'], ['Top apps', 'by CPU']] },
  gpu: { art: ART.gpu, title: 'Graphics card', text: 'Load, hotspot, VRAM, board power and each fan — with a warning when one fan falls behind.', stats: [['VRAM', 'used / total'], ['Power', 'board watts'], ['Fans', 'each one']] },
  memory: { art: ART.memory, title: 'Memory', text: 'Usage, cache, pressure and paging, with apps grouped and watched for slow leaks.', stats: [['Pressure', 'and paging'], ['Cache', 'kept apart'], ['Leaks', 'watched']] },
  storage: { art: ART.storage, title: 'Storage', text: 'Read and write speed, free space with a days-until-full estimate, health and temperature.', stats: [['Speed', 'read / write'], ['Full in', 'days estimate'], ['Health', 'and temp']] },
} as const;

const FEATURES: { title: string; text: string; icon: IconName }[] = [
  { title: 'Live 3D view', text: 'Every part glows by its live load. Click it to open the details.', icon: 'hardware' },
  { title: 'Battery over time', text: 'Health month by month, how fast it wears, and which apps work hardest on battery.', icon: 'power' },
  { title: 'Startup apps', text: 'What starts by itself with your computer, and how much memory each one uses now.', icon: 'rocket' },
  { title: 'Health report', text: 'One page about your computer as PDF or text. Hide app names before you share it.', icon: 'gauge' },
  { title: 'Plain-language diagnostics', text: 'What was measured, the likely cause and the next step, for every alert.', icon: 'alert' },
  { title: 'Overlay widgets', text: 'Rings, graphs and numbers on top of any app or game. Clicks pass through.', icon: 'overlay' },
  { title: 'Safe fan control', text: 'Curves and presets only where the hardware allows it. Minimum speed and failsafe stay on.', icon: 'fans' },
  { title: 'Benchmarks', text: 'CPU, memory, GPU and storage. They never start on their own and stop at your temperature limit.', icon: 'curve' },
];

const HONEST: [string, string, IconName][] = [
  ['No fake numbers', 'A missing sensor shows “—” with the reason, never 0. Demo data is off by default and clearly labelled.', 'gauge'],
  ['Your history stays with you', 'Readings and history are files on your computer. No account, no tracking.', 'history'],
  ['No cloud AI', 'The assistant uses built-in rules or a model on your own computer with Ollama. Your questions and readings never go to an AI company.', 'sparkle'],
  ['Nothing happens without you', 'Ending a process, changing fans or running a benchmark always asks first. Startup apps and files are only listed, never changed.', 'settings'],
];

const OS_NOTES: Record<Os, string[]> = {
  windows: ['CPU, memory, disks, network, apps and battery wear', 'GPU through nvidia-smi and Windows counters', 'Temperatures and fans when LibreHardwareMonitor runs', 'Optional admin access adds drive temperature and wear', 'No fan control: Windows has no standard way to do it', 'First launch: if SmartScreen warns, choose More info, then Run anyway'],
  macos: ['CPU, memory, disks, network, apps and battery health', 'CPU and memory in the menu bar', 'Whole-laptop power draw on battery', 'Optional admin access adds chip power and live clock speed, plus temperature and fans on Intel Macs', 'No temperatures or fans on Apple silicon yet', 'First launch: if macOS blocks it, open System Settings → Privacy & Security and choose Open Anyway'],
  linux: ['Everything from /proc and /sys, no extra tools', 'Temperatures and fans through hwmon', 'Fan control through hwmon PWM (needs root or a udev rule)', 'Optional admin access adds drive health and memory details', 'Ubuntu 24.04 and later: the .deb works as is; start the AppImage with --no-sandbox'],
};

const STATS: [string, string][] = [['21', 'screens'], ['3', 'operating systems'], ['0', 'accounts needed'], ['100%', 'on your computer']];

export function Landing() {
  useReveal();
  const scrolled = useScrolled();
  const [os, setOs] = useState<Os>(detectOs);
  const [part, setPart] = useState<keyof typeof PARTS>('cpu');
  const primary = DOWNLOADS[os][0];

  return (
    <>
      <div className="bg-fx" aria-hidden="true"><i className="a" /><i className="b" /><i className="c" /></div>

      <nav className={`nav ${scrolled ? 'scrolled' : ''}`}>
        <div className="site">
          <a href="#top" aria-label="Mantis home" style={{ textDecoration: 'none', color: 'inherit' }}><Logo /></a>
          <div className="links">
            <a href="#explore">3D view</a><a href="#slow">Look back</a><a href="#everyday">Every day</a><a href="#features">Features</a><a href="#honest">Privacy</a><a href={SOURCE}>GitHub</a>
            <a className="btn primary" href="#download">Download</a>
          </div>
        </div>
      </nav>

      <main id="top">
        <section className="hero-top site">
          <div className="hero-copy">
            <a href="#features" className="pill"><span className="pill-tag">v{VERSION} {RELEASE_CHANNEL.toLowerCase()}</span> Free system monitor for Windows, macOS and Linux <span aria-hidden="true">→</span></a>
            <h1 className="display mega">See inside<br /><span className="grad">your machine.</span></h1>
            <p className="lead center">Mantis shows your CPU, GPU, memory, storage and fans as a live 3D model. See what is busy now, and find out why your computer was slow this morning.</p>
            <div className="cta">
              <a className="btn primary lg shine" href={downloadUrl(primary.file)}>⤓ Download for {OS_LABEL[os]}</a>
              <a className="btn lg ghost" href="#explore">▶ Take the 3D tour</a>
            </div>
            <div className="sub">
              We think you use {OS_LABEL[os]}. Also for {(Object.keys(OS_LABEL) as Os[]).filter((o) => o !== os).map((o, i) => <span key={o}>{i ? ' or ' : ''}<a href="#download" onClick={() => setOs(o)} className="link">{OS_LABEL[o]}</a></span>)} · free, no account
            </div>
          </div>
          <div className="hero-shot reveal">
            <div className="shot-glow" />
            <AppWindow />
          </div>
          <div className="sub center" style={{ marginTop: 14 }}>Readings on this page are samples. In the app, every number is measured.</div>
        </section>

        <div className="stats site reveal">
          {STATS.map(([n, l]) => <div key={l}><b className="display grad">{n}</b><span>{l}</span></div>)}
        </div>

        <div className="ticker" aria-hidden="true">
          <div>{[0, 1].map((k) => <span key={k}>{['CPU', 'GPU', 'Memory', 'Storage', 'Network', 'Fans', 'Thermals', 'Power', 'Battery', 'Processes', 'History', 'Alerts'].map((x) => <em key={x}>{x}</em>)}</span>)}</div>
        </div>

        <div className="site">
          <section id="explore" className="split2">
            <div>
              <Head n="01" kicker="Explore" title={<>Click a part.<br />Get the whole story.</>} />
              <p className="lead fade-in" key={part}>{PARTS[part].text}</p>
              <div style={{ marginTop: 18 }}>
                <Segmented label="Part" value={part} onChange={setPart} options={(Object.keys(PARTS) as (keyof typeof PARTS)[]).map((k) => ({ value: k, label: PARTS[k].title }))} />
              </div>
              <div className="mini-stats fade-in" key={`s${part}`}>
                {PARTS[part].stats.map(([a, b]) => <div key={a}><b>{a}</b><span className="sub">{b}</span></div>)}
              </div>
            </div>
            <Tilt><img key={part} className="fade-in" src={PARTS[part].art} alt={`Isometric ${PARTS[part].title.toLowerCase()}`} /></Tilt>
          </section>

          <section id="slow">
            <Head n="02" kicker="Look back" title="“Why was it slow at 1?”" lead="Mantis remembers. It marks each time your computer was at its limit and names the app that was behind it." />
            <div className="reveal"><SlowDemo /></div>
          </section>

          <section id="everyday">
            <Head n="03" kicker="Every day" title="Useful with the window closed." lead="These work right here on the page. Try them." />
            <div className="reveal"><Everyday /></div>
          </section>

          <section id="cooling" className="split2">
            <Tilt>
              <img src={ART.cooling.dark} alt="Cut-away PC case showing intake, radiator, pump and exhaust airflow" />
              <Tag x={58} y={46} label="GPU fan 2" value="Below expected" color="var(--orange)" />
            </Tilt>
            <div>
              <Head n="04" kicker="Cooling" title={<>Every fan.<br />Nothing made up.</>} />
              <p className="lead reveal">See airflow, RPM and duty for each fan and pump. Mantis tells a fan in zero-RPM mode apart from a stopped fan, an empty header and a sensor your system does not expose.</p>
              <p className="lead reveal">Fan control is separate from monitoring. It only appears where your hardware allows it, always asks first, and never goes below the firmware minimum.</p>
            </div>
          </section>

          <section id="features">
            <Head n="05" kicker="Features" title="And the rest." />
            <div className="feature-grid">
              {FEATURES.map((f, i) => (
                <div key={f.title} className="card feature reveal" style={{ transitionDelay: `${(i % 4) * 60}ms` }}>
                  <span className="f-icon"><Icon name={f.icon} size={20} /></span>
                  <h3>{f.title}</h3>
                  <div className="sub">{f.text}</div>
                </div>
              ))}
            </div>
          </section>

          <section id="honest" className="split2 top">
            <div className="sticky">
              <Head n="06" kicker="Honest by design" title={<>Real readings.<br />Your data, your call.</>} lead="Mantis runs on your computer and keeps what it learns there." />
            </div>
            <div className="grid" style={{ gap: 14 }}>
              {HONEST.map(([t, x, ic]) => (
                <div key={t} className="card honest reveal">
                  <span className="f-icon green"><Icon name={ic} size={18} /></span>
                  <div><b>{t}</b><div className="sub" style={{ marginTop: 4 }}>{x}</div></div>
                </div>
              ))}
            </div>
          </section>

          <section id="download">
            <div className="dl-hero reveal">
              <Logo size={46} word={false} />
              <h2 className="display big">Get Mantis <span className="grad">{VERSION}</span></h2>
              <p className="lead center">Free. No account. Pick your system.</p>
              <Segmented label="Operating system" value={os} onChange={setOs} options={(Object.keys(OS_LABEL) as Os[]).map((o) => ({ value: o, label: OS_LABEL[o] }))} />
            </div>
            <div className="os-grid">
              {(Object.keys(OS_LABEL) as Os[]).map((o) => (
                <div key={o} className={`card os reveal ${o === os ? 'on' : ''}`} onClick={() => setOs(o)}>
                  <div className="row" style={{ justifyContent: 'space-between' }}><b style={{ fontSize: 17 }} className="display">{OS_LABEL[o]}</b>{o === os && <Chip tone="cyan">Your system</Chip>}</div>
                  {DOWNLOADS[o].map((d) => (
                    <a key={d.label} className="dl" href={downloadUrl(d.file)}><div><div>{d.label}</div><div className="sub">{d.note}</div></div><span className={`btn ${o === os ? 'primary' : ''}`}>⤓</span></a>
                  ))}
                  <ul className="sub">{OS_NOTES[o].map((n) => <li key={n}>{n}</li>)}</ul>
                </div>
              ))}
            </div>
            <div className="sub center" style={{ marginTop: 18 }}>All builds and checksums are on the <a href={RELEASES} className="link">releases page</a>.</div>
          </section>
        </div>
      </main>

      <footer>
        <div className="site foot">
          <div><Logo size={24} /><div className="sub" style={{ marginTop: 8 }}>See inside your machine.</div></div>
          <div className="foot-links">
            <a href="#features">Features</a><a href="#honest">Privacy</a><a href="#download">Download</a><a href={RELEASES}>Releases</a><a href={SOURCE}>Source on GitHub</a><a href={`${SOURCE}/issues`}>Report a problem</a>
          </div>
          <span className="mono sub">v{VERSION} · {RELEASE_CHANNEL.toLowerCase()}</span>
        </div>
      </footer>
    </>
  );
}
