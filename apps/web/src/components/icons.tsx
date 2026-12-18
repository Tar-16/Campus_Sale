import type { ReactNode } from 'react';

/** The app's line icons. All decorative: the control around one carries the name. */
function Icon({
  children,
  className = 'size-5',
  filled = false,
}: {
  children: ReactNode;
  className?: string;
  filled?: boolean;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`shrink-0 ${className}`}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="2"
    >
      {children}
    </svg>
  );
}

export const BellIcon = () => (
  <Icon>
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </Icon>
);

export const MenuIcon = () => (
  <Icon>
    <path d="M3 6h18M3 12h18M3 18h18" />
  </Icon>
);

export const BookmarkIcon = ({ filled }: { filled: boolean }) => (
  <Icon className="size-4.5" filled={filled}>
    <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
  </Icon>
);

export const CameraIcon = () => (
  <Icon className="size-7">
    <rect x="3" y="5" width="18" height="14" />
    <circle cx="12" cy="12" r="3.5" />
    <path d="M8 5l1.5-2h5L16 5" />
  </Icon>
);

export const LockIcon = () => (
  <Icon className="size-4.5">
    <rect x="4" y="11" width="16" height="10" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </Icon>
);
