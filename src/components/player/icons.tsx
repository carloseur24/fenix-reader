/** Small inline icons for the player. No icon dependency, no font ligatures. */
export function PlayIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
    </svg>
  );
}

export function PauseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="6" y="5" width="4" height="14" fill="currentColor" />
      <rect x="14" y="5" width="4" height="14" fill="currentColor" />
    </svg>
  );
}

export function NextIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 5.5v13l9.5-6.5z" fill="currentColor" />
      <rect x="16.5" y="5.5" width="2" height="13" fill="currentColor" />
    </svg>
  );
}

export function VolumeIcon({ muted = false }: { muted?: boolean }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 9.5h3l5-4v13l-5-4H4z" fill="currentColor" stroke="none" />
      {muted ? (
        <>
          <path d="M16 9.5l4 5" />
          <path d="M20 9.5l-4 5" />
        </>
      ) : (
        <>
          <path d="M15.5 9a4 4 0 0 1 0 6" />
          <path d="M18 6.8a7.2 7.2 0 0 1 0 10.4" />
        </>
      )}
    </svg>
  );
}

export function HeadphonesIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
      <path d="M4 14h3v5H5.5A1.5 1.5 0 0 1 4 17.5z" fill="currentColor" stroke="none" />
      <path d="M20 14h-3v5h1.5a1.5 1.5 0 0 0 1.5-1.5z" fill="currentColor" stroke="none" />
    </svg>
  );
}
