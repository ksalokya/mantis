import type { IconName } from '@mantis/core';

const PATHS: Record<IconName, string> = {
  overview: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  cpu: 'M6 6h12v12H6zM9 9h6v6H9zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4',
  memory: 'M2 7h20v10H2zM6 17v3M10 17v3M14 17v3M18 17v3M6 10v4M10 10v4M14 10v4M18 10v4',
  gpu: 'M2 6h18v12H2zM20 9h2M20 15h2M5 18v3M7 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
  processes: 'M4 6h16M4 12h16M4 18h10',
  storage: 'M4 5h16v14H4zM4 12h16M8 8.5h.01M8 15.5h.01',
  network: 'M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01',
  power: 'M13 2 4 14h7l-1 8 9-12h-7z',
  thermals: 'M14 14.8V4a2 2 0 0 0-4 0v10.8a4 4 0 1 0 4 0z',
  fans: 'M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 10c0-4 1-7 4-7s3 4-2 7M14 12c4 0 7 1 7 4s-4 3-7-2M12 14c0 4-1 7-4 7s-3-4 2-7M10 12c-4 0-7-1-7-4s4-3 7 2',
  curve: 'M4 20 9 13l4 3 7-10M4 4v16h16',
  hardware: 'M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10',
  alert: 'M12 3 2 20h20zM12 10v4M12 17h.01',
  history: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2',
  gauge: 'M4 17a8 8 0 1 1 16 0M12 17l4-5',
  sparkle: 'M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z',
  overlay: 'M3 4h18v12H3zM13 9h6v4h-6zM8 20h8',
  rocket: 'M12 3c4 2 6 6 6 11l-2 3H8l-2-3C6 9 8 5 12 3zM12 9h.01M9 17l-2 4M15 17l2 4M12 17v4',
  folder: 'M3 6h6l2 2h10v11H3zM3 11h18',
  // Gear (not a sun: that read as a light-mode switch).
  settings: 'M12 15a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33a1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
};

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The Mantis mark: an inverted triangle head with green eyes and cyan antennae. */
export function Logo({ size = 30, word = true }: { size?: number; word?: boolean }) {
  return (
    <span className="row" style={{ gap: 10 }}>
      <svg width={size} height={size} viewBox="0 0 32 32" fill="none" role="img" aria-label="Mantis">
        <path d="M12.5 8.5C10.5 4.5 7.5 3 4 3M19.5 8.5c2-4 5-5.5 8.5-5.5" stroke="var(--cyan)" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M5 9.5 16 28 27 9.5Z" fill="var(--green-soft)" stroke="var(--green)" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="9.8" cy="11.6" r="2.6" fill="var(--green)" />
        <circle cx="22.2" cy="11.6" r="2.6" fill="var(--green)" />
        <path d="M14 20h4" stroke="var(--green)" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      {word && <span className="display sb-hide" style={{ fontWeight: 700, fontSize: 21 }}>mantis</span>}
    </span>
  );
}
