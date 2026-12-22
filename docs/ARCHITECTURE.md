# Architecture

## How one reading travels

```
OS (/proc, sysctl, CIM, hwmon, nvidia-smi …)
   │
packages/platform  ── LinuxAdapter / DarwinAdapter / WindowsAdapter / DemoAdapter
   │                  every value wrapped as Reading<T>: ok | unavailable | unsupported
screens/<id>/be    ── snapshot(ctx) turns readings into what the screen needs (checks, states, totals)
   │                  actions(ctx, args) for side effects
apps/desktop/main  ── ipcMain: 'mantis:snapshot' and 'mantis:action' route by screen id
   │                  actions with a `confirm` spec show a native dialog first
apps/desktop/preload ─ contextBridge exposes window.mantis (nothing else)
   │
screens/<id>/fe    ── useSnapshot(id, refreshMs) polls; @mantis/ui draws it
```

The renderer is sandboxed (`contextIsolation`, `sandbox`, no Node, strict CSP). It can only ask for snapshots and request actions. It cannot run an action without the main-process dialog.

## Screen contract

```ts
// packages/core/src/screen.ts
interface ScreenMeta { id; title; group: 'monitor' | 'cooling' | 'system' | 'tools'; icon; order; refreshMs }

// packages/platform/src/context.ts
defineBackend({
  meta,
  snapshot: (ctx, params) => Promise<Snapshot>,
  actions: { name: { confirm?: { title, detail(args), okLabel }, run: (ctx, args) => Promise<ActionResult> } },
});
```

`ScreenContext` gives a back end the platform adapter, settings, local history, a few safe helpers (copy, save file, reveal in folder, toggle overlay) and a shared map for cross-screen state. Back ends never import Electron.

Front ends import only types from their back end (`import type`). Code shared by both sides lives next to them, for example `screens/fans/shared.ts` and `screens/fan-control/curve.ts`. This keeps Node code out of the renderer bundle.

## Cross-platform layer

| Concern | Linux | macOS | Windows |
|---|---|---|---|
| CPU load | `os.cpus()` deltas | same | same |
| Clocks / temps / power | cpufreq, hwmon, RAPL | sysctl; temps unsupported | CIM; temps from LibreHardwareMonitor |
| Memory | /proc/meminfo, vmstat, PSI | vm_stat, sysctl | perf counters |
| Processes | /proc/&lt;pid&gt; | ps | PerfProc counters |
| Disks | /proc/diskstats, statfs | df, iostat | PhysicalDisk counters |
| Network | /proc/net/dev | netstat -ib | Get-NetAdapter(Statistics) |
| Fans (read) | hwmon fan*_input | unsupported | LibreHardwareMonitor |
| Fans (write) | hwmon pwm* (root) | never | never |

Slow Windows and macOS calls are batched into one PowerShell or `system_profiler` call and cached. Counters become per-second rates through `RateTracker`. The first sample of a rate is "Measuring", not 0.

## Fan-control safety

`screens/fan-control/be` owns the only write path:

1. The platform must report `fanControl().available` and list the fan as writable.
2. `apply` has a confirm spec, so the main process shows a native dialog with the fans, interface, minimum and failsafe.
3. Duty is clamped to `minDutyPct`, and forced to 100% at `failsafeC`, in curve and manual modes alike.
4. Hysteresis stops the fans from hunting. If the source sensor disappears, the group goes back to firmware.
5. The renderer shows a 15-second keep-or-revert prompt. On quit, every touched fan goes back to firmware.

## Theme and sizing

`data-theme` on `<html>` switches the tokens in `packages/ui/src/tokens.css`. *Auto* follows the OS through Electron's `nativeTheme`, which drives `prefers-color-scheme` on all three OSes.

The shell fills the window on 14-inch screens and larger (1366 px wide and up). Between 1100 and 1365 px the sidebar shrinks to icons. Below that the UI scales to 90%, then to 80%, and finally scrolls sideways. Settings can override both.
