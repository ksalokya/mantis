/**
 * Shared by the fans BE and FE (no Node or DOM imports here).
 *
 * Each fan gets exactly one state. The three "no number" states are kept apart:
 *  - unsupported:   the OS / board has no way to read this header
 *  - no-reading:    the sensor exists but did not answer
 *  - not-connected: the header reports nothing plugged in
 * and a real 0 RPM is either "stopped" (zero-RPM mode, fine) or "not-spinning" (asked to spin, but 0).
 */
export type FanState = 'normal' | 'stopped' | 'below-expected' | 'not-spinning' | 'unstable' | 'not-connected' | 'no-reading' | 'unsupported';

const STATE_LABEL: Record<FanState, string> = {
  normal: 'Normal',
  stopped: 'Zero-RPM mode',
  'below-expected': 'Below expected',
  'not-spinning': 'Not spinning',
  unstable: 'Unstable',
  'not-connected': 'Not connected',
  'no-reading': 'No reading',
  unsupported: 'Unsupported',
};

export const fanStateLabel = (s: FanState) => STATE_LABEL[s];
