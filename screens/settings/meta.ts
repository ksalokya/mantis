import type { ScreenMeta } from '@mantis/core';

export const meta: ScreenMeta = { id: 'settings', title: 'Settings', group: 'tools', icon: 'settings', order: 33, refreshMs: 0, tabLabel: 'Preferences' };

/** Where each kind of reading comes from on each OS. Shown on the Settings › Data providers tab. */
export const PROVIDERS: Record<'windows' | 'macos' | 'linux', { name: string; source: string }[]> = {
  windows: [
    { name: 'CPU', source: 'Node os + CIM Win32_Processor, perf counters' },
    { name: 'Memory', source: 'Perf counters, Win32_PhysicalMemory' },
    { name: 'GPU', source: 'nvidia-smi, GPU Engine counters, Win32_VideoController' },
    { name: 'Processes', source: 'Win32_PerfFormattedData_PerfProc_Process' },
    { name: 'Storage', source: 'PhysicalDisk counters, Get-PhysicalDisk' },
    { name: 'Network', source: 'Get-NetAdapter, Get-NetAdapterStatistics' },
    { name: 'Battery', source: 'Win32_Battery, powercfg' },
    { name: 'Temperatures', source: 'LibreHardwareMonitor WMI (when running)' },
    { name: 'Fans', source: 'LibreHardwareMonitor WMI — read-only' },
  ],
  macos: [
    { name: 'CPU', source: 'Node os, sysctl' },
    { name: 'Memory', source: 'vm_stat, sysctl vm.swapusage' },
    { name: 'GPU', source: 'IOKit IOAccelerator, system_profiler' },
    { name: 'Processes', source: 'ps' },
    { name: 'Storage', source: 'df, iostat' },
    { name: 'Network', source: 'netstat -ib' },
    { name: 'Battery', source: 'pmset, AppleSmartBattery' },
    { name: 'Temperatures', source: 'Not available — SMC needs a signed helper' },
    { name: 'Fans', source: 'Not available — SMC needs a signed helper' },
  ],
  linux: [
    { name: 'CPU', source: '/proc/stat, /proc/cpuinfo, cpufreq, RAPL' },
    { name: 'Memory', source: '/proc/meminfo, /proc/vmstat, PSI' },
    { name: 'GPU', source: 'nvidia-smi, /sys/class/drm (amdgpu, i915)' },
    { name: 'Processes', source: '/proc/<pid>' },
    { name: 'Storage', source: '/proc/diskstats, /sys/block, statfs' },
    { name: 'Network', source: '/proc/net/dev, /sys/class/net' },
    { name: 'Battery', source: '/sys/class/power_supply' },
    { name: 'Temperatures', source: '/sys/class/hwmon' },
    { name: 'Fans', source: '/sys/class/hwmon (read) · pwm (write, needs root)' },
  ],
};
