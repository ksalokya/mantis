import type { ReactNode } from 'react';
import { Segmented } from '@mantis/ui';
import { DOWNLOADS, OS_LABEL, RELEASES, SOURCE, VERSION, downloadUrl, type Os } from './os';

/**
 * The download box, with step-by-step help for the first launch. Mantis builds are not signed with a paid Apple or
 * Microsoft certificate, so Windows SmartScreen and macOS Gatekeeper warn once. The sketches are
 * simplified drawings of those warnings, not screenshots, so they stay readable in both themes.
 */

const file = (os: Os, i = 0) => DOWNLOADS[os][i].file.replace('{v}', VERSION);

type Step = { title: ReactNode; body?: ReactNode };

const STEPS: Record<Os, Step[]> = {
  windows: [
    { title: <>If your browser says the file <i>isn’t commonly downloaded</i>, choose <b>Keep</b>.</>, body: <>In Edge: open the downloads list, then <b>⋯ → Keep → Show more → Keep anyway</b>.</> },
    { title: <>Open the installer. When the blue <b>Windows protected your PC</b> box appears, click <b>More info</b>.</> },
    { title: <>Click <b>Run anyway</b>.</>, body: <>The installer starts. Windows asks only this once.</> },
  ],
  macos: [
    { title: <>Open the DMG and drag <b>Mantis</b> into <b>Applications</b>.</> },
    { title: <>Open Mantis. macOS says it can’t check it for malware. Click <b>Done</b>, not <i>Move to Trash</i>.</> },
    { title: <>Open <b>System Settings → Privacy &amp; Security</b> and scroll down to <b>Security</b>.</>, body: <>Next to <i>“Mantis” was blocked to protect your Mac</i>, click <b>Open Anyway</b> and enter your password.</> },
    { title: <>Open Mantis again and click <b>Open Anyway</b>.</>, body: <>That’s it. macOS won’t ask again.</> },
  ],
  linux: [
    { title: <><b>Debian, Ubuntu:</b></>, body: <Code>sudo apt install ./{file('linux', 2)}</Code> },
    { title: <><b>Fedora:</b></>, body: <Code>sudo dnf install ./{file('linux', 4)}</Code> },
    { title: <><b>AppImage:</b> make it runnable, then start it.</>, body: <><Code>{`chmod +x ${file('linux')}\n./${file('linux')}`}</Code><div className="sub" style={{ marginTop: 6 }}>On Ubuntu 24.04 and later, add <code>--no-sandbox</code> to the second line.</div></> },
  ],
};

const EXTRA: Record<Os, ReactNode> = {
  windows: null,
  macos: <>Does it say <i>“Mantis is damaged and can’t be opened”</i>? Nothing is wrong with it. That’s how macOS treats unsigned downloads. Run this once in Terminal, then open Mantis: <Code>xattr -dr com.apple.quarantine /Applications/Mantis.app</Code></>,
  linux: null,
};

const VERIFY: Record<Os, string> = {
  windows: `Get-FileHash .\\${file('windows')}`,
  macos: `shasum -a 256 ${file('macos')}`,
  linux: `sha256sum ${file('linux')}`,
};

function Code({ children }: { children: ReactNode }) {
  return <pre className="fl-code mono">{children}</pre>;
}

/** A simplified drawing of the SmartScreen box, with the two things to click highlighted. */
function WindowsSketch() {
  return (
    <div className="fl-sketch win" aria-hidden="true">
      <div className="win-x">✕</div>
      <div className="win-title">Windows protected your PC</div>
      <p>Microsoft Defender SmartScreen prevented an unrecognized app from starting. Running this app might put your PC at risk.</p>
      <p><span className="fl-hit">More info</span> <span className="fl-num">1</span></p>
      <p className="win-meta">App: {file('windows')}<br />Publisher: Unknown publisher</p>
      <div className="win-btns"><span className="fl-hit btnish">Run anyway <span className="fl-num">2</span></span><span className="btnish">Don’t run</span></div>
    </div>
  );
}

/** A simplified drawing of the Security part of Privacy & Security. */
function MacSketch() {
  return (
    <div className="fl-sketch mac" aria-hidden="true">
      <div className="mac-bar"><i /><i /><i /><span>Privacy &amp; Security</span></div>
      <div className="mac-body">
        <div className="mac-h">Security</div>
        <div className="mac-row"><span>Allow applications from</span><span className="mac-pop">App Store &amp; Known Developers ⌄</span></div>
        <div className="mac-row"><span>“Mantis” was blocked to protect your Mac.</span><span className="fl-hit btnish">Open Anyway <span className="fl-num">3</span></span></div>
      </div>
    </div>
  );
}

const SKETCH: Record<Os, (() => ReactNode) | null> = { windows: WindowsSketch, macos: MacSketch, linux: null };

const OS_NOTES: Record<Os, string[]> = {
  windows: ['CPU, memory, disks, network, apps and battery wear', 'GPU through nvidia-smi and Windows counters', 'Temperatures and fans when LibreHardwareMonitor runs', 'Optional admin access adds drive temperature and wear', 'No fan control: Windows has no standard way to do it'],
  macos: ['CPU, memory, disks, network, apps and battery health', 'CPU and memory in the menu bar', 'Whole-laptop power draw on battery', 'Optional admin access adds chip power and live clock speed, plus temperature and fans on Intel Macs', 'No temperatures or fans on Apple silicon yet'],
  linux: ['Everything from /proc and /sys, no extra tools', 'Temperatures and fans through hwmon', 'Fan control through hwmon PWM (needs root or a udev rule)', 'Optional admin access adds drive health and memory details', 'Ubuntu 24.04 and later: the .deb works as is; start the AppImage with --no-sandbox'],
};

/**
 * One box per chosen OS: the downloads on the left and how to open Mantis the first time on the
 * right, so nobody downloads without seeing the steps that follow.
 */
export function DownloadBox({ os, setOs, detected }: { os: Os; setOs: (o: Os) => void; detected: Os }) {
  const Sketch = SKETCH[os];
  return (
    <div className="card dlbox reveal" id="first-launch">
      <div className="dlbox-top">
        <Segmented label="Operating system" value={os} onChange={setOs} options={(Object.keys(OS_LABEL) as Os[]).map((o) => ({ value: o, label: o === detected ? `${OS_LABEL[o]} · yours` : OS_LABEL[o] }))} />
      </div>
      <div className="dlbox-body">
        <div>
          <div className="dlbox-eyebrow">Download for {OS_LABEL[os]}</div>
          {DOWNLOADS[os].map((d, i) => (
            <a key={d.label} className="dl" href={downloadUrl(d.file)}><div><div>{d.label}</div><div className="sub">{d.note}</div></div><span className={`btn ${i === 0 ? 'primary' : ''}`}>⤓</span></a>
          ))}
          <div className="dlbox-eyebrow" style={{ marginTop: 22 }}>What works on {OS_LABEL[os]}</div>
          <ul className="sub dlbox-notes">{OS_NOTES[os].map((n) => <li key={n}>{n}</li>)}</ul>
        </div>
        <div className="dlbox-guide">
          <div className="dlbox-eyebrow">{os === 'linux' ? 'Install' : 'Then open it the first time'}</div>
          <p className="sub fl-intro">
            {os === 'linux'
              ? 'Linux doesn’t show a warning. Install the way you normally would.'
              : <>{OS_LABEL[os]} will warn you once, because Mantis isn’t signed with a paid {os === 'macos' ? 'Apple' : 'Microsoft'} certificate yet. Nothing is wrong with the app. Here’s how to get past it.</>}
          </p>
          <ol className="fl-steps">
            {STEPS[os].map((st, i) => (
              <li key={i}><span className="fl-n">{i + 1}</span><div><div>{st.title}</div>{st.body && <div className="sub fl-sb">{st.body}</div>}</div></li>
            ))}
            {EXTRA[os] && <li className="fl-extra"><span className="fl-n">?</span><div className="sub">{EXTRA[os]}</div></li>}
          </ol>
          {Sketch && (
            <div className="fl-side">
              <Sketch />
              <div className="sub fl-cap">Simplified drawing. Yours may look a little different.</div>
            </div>
          )}
        </div>
      </div>
      <div className="fl-verify sub">
        <b>Want to check your download?</b> Compare this with <i>SHA256SUMS.txt</i> on the <a href={RELEASES} className="link">releases page</a>:
        <Code>{VERIFY[os]}</Code>
        All of the code is <a href={SOURCE} className="link">on GitHub</a> if you’d like to read it or build Mantis yourself.
      </div>
    </div>
  );
}
