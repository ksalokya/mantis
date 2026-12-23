<div align="center">

<img src="apps/desktop/build/icon.png" width="96" alt="Mantis logo" />

# Mantis

### See inside your machine.

A system monitor for **Windows, macOS and Linux** that shows your hardware as a live 3D model,<br/>
explains problems in plain language, and never changes anything without asking you first.

![Electron](https://img.shields.io/badge/Electron-33-47848F?logo=electron&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Platforms](https://img.shields.io/badge/Windows%20·%20macOS%20·%20Linux-supported-2ea44f)
![License](https://img.shields.io/badge/license-PolyForm%20Noncommercial-blue)
![Version](https://img.shields.io/badge/version-1.0.1%20stable-brightgreen)

<br/>

<img src="docs/media/tour.gif" alt="A tour of Mantis: Overview, CPU, GPU, Thermals, Fans, Fan Control, Processes, Diagnostics, Power, Storage and Assistant" width="900" />

**[github.com/ksalokya/mantis](https://github.com/ksalokya/mantis)** · [Releases](https://github.com/ksalokya/mantis/releases) · [Report a problem](https://github.com/ksalokya/mantis/issues)

<sub>All screenshots use Mantis's built-in demo data, which the app always labels <b>DEMO DATA</b>.</sub>

</div>

---

## Why Mantis

Most system monitors give you a wall of numbers. Mantis gives you answers.

- **🧩 See it, don't decode it.** CPU, GPU, memory, drives, fans and power appear on an interactive 3D motherboard. Click a part to open it.
- **🩺 Answers, not just alerts.** Every warning says what happened, the likely cause, and what to do next.
- **🔒 Honest numbers.** If a sensor doesn't answer, you see "—" and the reason, never a fake 0.
- **✋ You stay in control.** Ending a process, changing a fan curve or running a benchmark always asks you first, in a dialog the app's own window cannot skip.
- **🏠 Private by default.** Your history stays in a local file. The assistant runs on your computer. Nothing goes to a cloud service.

---

## Everything it does

21 screens in four groups:

| | Screens |
|---|---|
| **📊 Monitor** | **Overview** · **CPU** · **Memory** (pressure, paging, leak detection) · **GPU** · **Processes** (search, tree, end / suspend / priority) · **Startup apps** · **Storage** · **Explorer** (folder sizes as a map, never deletes) · **Network** (adapters, router latency, connections) · **Power** |
| **❄️ Cooling** | **Thermals** · **Fans** (airflow view, diagnostics, temperature/fan correlations) · **Fan Control** (curves, presets, manual, hard safety limits) |
| **🛠️ System** | **Hardware** (inventory, JSON/CSV export) · **Diagnostics** (alerts, custom rules, PDF/text health report) · **History** (slow moments and the app behind them, timelines, snapshots) |
| **✨ Tools** | **Benchmarks** (CPU, memory, storage, GPU, never run on their own) · **Assistant** · **Gaming overlay** (click-through, always on top) · **Mini view** (from the tray or menu bar) · **Settings** (Light / Dark / Auto, thresholds, providers) |

---

## Built on trust

| Promise | What it means in practice |
|---|---|
| **No made-up numbers** | Every metric is a real value, *unavailable* (the sensor didn't answer) or *unsupported* (this OS can't read it). A fan really at 0 RPM is shown differently from a missing fan. |
| **Demo data is labelled** | Simulated readings only appear when *Demo telemetry* is switched on, always with a **DEMO DATA** badge. |
| **Watching is separate from control** | Fan control is only offered where the system reports a writable interface. Today that is Linux hwmon PWM. Mantis never assumes Windows or macOS fans are writable. |
| **Firmware limits stay on** | Fans never go below their minimum, are forced to 100% at the failsafe temperature, and go back to firmware control if a sensor stops reporting or the app quits. |
| **Nothing happens without you** | Every action that changes something goes through a confirmation dialog owned by the main process. |
| **Your data stays with you** | History is a local file. Latency is measured to your own router only. The assistant uses built-in rules or a model on your own computer. |

---

## Works on your system

| | Windows | macOS | Linux |
|---|:---:|:---:|:---:|
| CPU, memory, processes, disks, network | ✅ | ✅ | ✅ |
| Battery health and cycles | ✅ | ✅ | ✅ |
| Per-core clocks and temps, P/E cores, AMD CCDs | ✅ ¹ | Apple P/E clusters, Intel Macs | ✅ |
| NVIDIA graphics | ✅ nvidia-smi | — | ✅ nvidia-smi |
| AMD graphics | ✅ ¹ or Windows counters | Load (Intel Macs) | ✅ amdgpu, incl. hotspot, power, fan |
| Intel graphics (UHD, Iris, Arc) | ✅ ¹ or Windows counters | Load | ✅ i915 / xe |
| Integrated and separate graphics together | ✅ | ✅ | ✅ |
| Temperatures and fans | ✅ ¹ | — ² | ✅ hwmon |
| Fan control | — | — | ✅ hwmon PWM (root or udev rule) |
| Light / Dark / Auto theme | ✅ | ✅ | ✅ |

<sub>¹ With LibreHardwareMonitor running. ² The macOS SMC needs a signed helper.</sub>

---

## Get started

You need **Node 20+** and **pnpm 9**.

```bash
pnpm install
pnpm dev          # launch the desktop app with hot reload
```

> 💡 **No sensors? No problem.** Turn on *Settings → Demo telemetry* to explore every screen with simulated, clearly labelled data.

<details>
<summary><b>More commands</b></summary>

```bash
pnpm dev:web        # landing page
pnpm probe          # print what this machine can read (add --demo for simulated data)
pnpm screen fans    # run one screen's back end in the terminal
pnpm typecheck
pnpm test           # parsers, alert rules, history
pnpm check          # types, tests and both builds — run before pushing
```

</details>

<details>
<summary><b>Build installers</b></summary>

**Release (all three systems):** set `version` in `apps/desktop/package.json`, commit, then tag and push:

```bash
git tag v1.0.0 && git push origin v1.0.0
```

The [Release workflow](.github/workflows/release.yml) builds on Windows, macOS and Linux runners, then publishes a GitHub release with every installer and `SHA256SUMS.txt`. The website's download links point at these file names. To test a build without releasing, run the workflow by hand from the Actions tab and download the files from the run.

| System | Files |
|---|---|
| Windows | `.exe` installer (NSIS), x64 and ARM64 |
| macOS | `.dmg`, universal (Apple silicon and Intel) |
| Linux | `.AppImage`, `.deb` and `.rpm`, x64 and ARM64 |

**Build on your own computer:**

```bash
pnpm --filter @mantis/desktop dist:win     # on Windows
pnpm --filter @mantis/desktop dist:mac     # on a Mac
pnpm --filter @mantis/desktop dist:linux   # on Linux (the .rpm needs: sudo apt install rpm)
```

The files land in `apps/desktop/release/<version>/`.

The builds are not code-signed. Windows SmartScreen asks once (More info → Run anyway). The Mac app is ad-hoc signed, so macOS asks once too (System Settings → Privacy & Security → Open Anyway).

</details>

---

## For developers

<details>
<summary><b>How the repo is laid out</b></summary>

The desktop app (Electron + React + TypeScript), the landing page, and 21 screens. Each screen has its own front end (FE) and back end (BE).

```
mantis/
├─ apps/
│  └─ desktop/          Electron app: main process, preload bridge, renderer shell
├─ website/             Landing page (Vite + React) with 3D views and OS-aware downloads
├─ packages/
│  ├─ core/             Shared types: Reading, screen contract, IPC, settings, formatters
│  ├─ platform/         OS adapters: linux.ts, darwin.ts, win32.ts, demo.ts
│  └─ ui/               Design system: tokens (light/dark), components, hooks, 3D art
├─ screens/             One package per screen
│  └─ <screen>/
│     ├─ meta.ts        id, title, sidebar group, icon, refresh rate
│     ├─ be/index.ts    back end: runs in Electron main, reads through the platform layer
│     └─ fe/index.tsx   front end: runs in the renderer, draws the screen from the BE snapshot
└─ scripts/             probe.ts (what can this PC read?), screen.ts (run one BE in the terminal)
```

</details>

<details>
<summary><b>Adding a screen</b></summary>

1. Create `screens/<id>/` with `package.json`, `meta.ts`, `be/index.ts` (`defineBackend`) and `fe/index.tsx` (default export).
2. Add one line to `apps/desktop/src/main/registry.ts` and one entry to `apps/desktop/src/renderer/screens.ts`.
3. Add `@mantis/screen-<id>` to `apps/desktop/package.json`.

</details>

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the pieces talk to each other.

---

## License

Mantis is **source-available** under the [PolyForm Noncommercial License 1.0.0](LICENSE).

- ✅ Use it, study it, change it and share it for **personal and other noncommercial** purposes (hobby projects, research, schools, charities).
- ❌ **Commercial use is not allowed**, including selling it, bundling it into a paid product or using it in a business's operations.

Want to use Mantis commercially? [Open an issue](https://github.com/ksalokya/mantis/issues) to ask about a separate license.

<div align="center">
<br/>
<sub>Made for people who want to know what their computer is really doing.</sub>
</div>
