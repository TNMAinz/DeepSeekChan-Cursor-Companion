import type { ReactNode, SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function IconBase({ children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function GeneralIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 6h4.2M12.8 6H20M4 12h8.2M16.8 12H20M4 18h2.2M10.8 18H20" />
      <circle cx="10.5" cy="6" r="2.3" />
      <circle cx="14.5" cy="12" r="2.3" />
      <circle cx="8.5" cy="18" r="2.3" />
    </IconBase>
  );
}

export function AppearanceIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M11 3.5l1.75 4.75L17.5 10l-4.75 1.75L11 16.5l-1.75-4.75L4.5 10l4.75-1.75L11 3.5z" />
      <path d="M18.5 15l.85 2.15L21.5 18l-2.15.85L18.5 21l-.85-2.15L15.5 18l2.15-.85L18.5 15z" />
      <path d="M5.2 16.8l.45 1.15 1.15.45-1.15.45-.45 1.15-.45-1.15-1.15-.45 1.15-.45.45-1.15z" />
    </IconBase>
  );
}

export function BehaviorIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M3 8.2c2.6-2.8 5.2 2.8 7.8 0s5.2 2.8 7.8 0 2.6 0 2.6 0" />
      <path d="M3 13c2.6-2.8 5.2 2.8 7.8 0s5.2 2.8 7.8 0 2.6 0 2.6 0" />
      <path d="M3 17.8c2.6-2.8 5.2 2.8 7.8 0s5.2 2.8 7.8 0 2.6 0 2.6 0" />
    </IconBase>
  );
}

export function SoundIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 9.5h3.2L12 5.6v12.8l-4.8-3.9H4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1z" />
      <path d="M15.5 9a4.2 4.2 0 0 1 0 6" />
      <path d="M18.2 6.4a8 8 0 0 1 0 11.2" />
    </IconBase>
  );
}

export function PerformanceIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4.2 16.5a8 8 0 1 1 15.6 0" />
      <path d="M12 16.2l4.1-4.4" />
      <circle cx="12" cy="16.5" r="1.4" fill="currentColor" stroke="none" />
      <path d="M5.5 19.5h13" />
    </IconBase>
  );
}

export function AboutIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <circle cx="12" cy="7.8" r="1" fill="currentColor" stroke="none" />
    </IconBase>
  );
}

export function PlayIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M8 5.5l10 6.5-10 6.5v-13z" fill="currentColor" stroke="none" />
    </IconBase>
  );
}

export function PauseIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="6.5" y="5" width="3.8" height="14" rx="1.2" fill="currentColor" stroke="none" />
      <rect x="13.7" y="5" width="3.8" height="14" rx="1.2" fill="currentColor" stroke="none" />
    </IconBase>
  );
}

export function RestartIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5" />
      <path d="M4 4.5v4.8h4.8" />
    </IconBase>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 12.5l4.3 4.2L19.2 6.8" />
    </IconBase>
  );
}

export function AlertIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 4.2l8.8 15.3H3.2L12 4.2z" />
      <path d="M12 9.5v4.3" />
      <circle cx="12" cy="16.6" r="1" fill="currentColor" stroke="none" />
    </IconBase>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M6 9l6 6 6-6" />
    </IconBase>
  );
}

export function ExternalIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M13.5 5H19v5.5" />
      <path d="M19 5l-8 8" />
      <path d="M10.5 6.2H7.2A2.2 2.2 0 0 0 5 8.4v8.4A2.2 2.2 0 0 0 7.2 19h8.4a2.2 2.2 0 0 0 2.2-2.2v-3.3" />
    </IconBase>
  );
}

export function EyeIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M2.8 12s3.3-6.2 9.2-6.2S21.2 12 21.2 12s-3.3 6.2-9.2 6.2S2.8 12 2.8 12z" />
      <circle cx="12" cy="12" r="2.7" />
    </IconBase>
  );
}

export function MonitorIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3.2" y="4.5" width="17.6" height="11.8" rx="2" />
      <path d="M8.5 20h7M12 16.3V20" />
    </IconBase>
  );
}

export function SparkIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 3.2l2.1 6.1 6.1 2.1-6.1 2.1L12 19.6l-2.1-6.1-6.1-2.1 6.1-2.1L12 3.2z" />
    </IconBase>
  );
}

export function ShieldIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 3.2l7.2 2.8v5.5c0 4.3-2.8 7.6-7.2 9.3-4.4-1.7-7.2-5-7.2-9.3V6l7.2-2.8z" />
      <path d="M8.7 12.1l2.3 2.3 4.4-4.6" />
    </IconBase>
  );
}

export function HeartIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z" />
    </IconBase>
  );
}

export function SunIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.8v2.2M12 19v2.2M2.8 12H5M19 12h2.2M5.5 5.5l1.6 1.6M16.9 16.9l1.6 1.6M18.5 5.5l-1.6 1.6M7.1 16.9l-1.6 1.6" />
    </IconBase>
  );
}

export function MoonIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M19.7 14.4A8.2 8.2 0 0 1 9.6 4.3 8.2 8.2 0 1 0 19.7 14.4Z" />
    </IconBase>
  );
}


/** DeepSeek-chan's little blue hair bow. */
export function BowIcon({ className, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 34 22"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        d="M16 10.6C12.2 3.8 3 2.8 3 10.8s9.2 7 13 0.2z"
        fill="#7899f5"
        stroke="#fffdf8"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M18 10.6c3.8-6.8 13-7.8 13 0.2s-9.2 7-13 0.2z"
        fill="#4d70df"
        stroke="#fffdf8"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M15.2 12.6c-1.4 1.9-2.5 4-2.4 6.3 1.8-.4 3.3-1.7 3.9-3.5.6 1.8 2.1 3.1 3.9 3.5.1-2.3-1-4.4-2.4-6.3z"
        fill="#3d5fcb"
        stroke="#fffdf8"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="17" cy="10.8" r="3.4" fill="#3858c4" stroke="#fffdf8" strokeWidth="2" />
    </svg>
  );
}
