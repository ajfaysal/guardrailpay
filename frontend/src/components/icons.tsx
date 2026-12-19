/** Inline SVG icons — stroke-based, currentColor, always visible on dark surfaces. */

interface IconProps {
  className?: string;
  size?: number;
}

function base(size: number | undefined) {
  return {
    width: size ?? 18,
    height: size ?? 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
}

export function LogoMark({ size = 32, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#17171c" stroke="rgba(255,255,255,0.12)" />
      <path
        d="M16 4.5l7.5 2.6v6.2c0 4.9-3.2 8.4-7.5 9.9-4.3-1.5-7.5-5-7.5-9.9V7.1L16 4.5z"
        fill="none"
        stroke="#fafafa"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M11.5 13.5h9M11.5 17.5h6" stroke="#10b981" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function IconX({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

export function IconCopy({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function IconCheck({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function IconCross({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

export function IconShield({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10z" />
    </svg>
  );
}

export function IconShieldCheck({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10z" />
      <path d="m9 11.5 2 2 4-4" />
    </svg>
  );
}

export function IconBan({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="m4.9 4.9 14.2 14.2" />
    </svg>
  );
}

export function IconArrowRight({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

export function IconExternal({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  );
}

export function IconPlay({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <polygon points="6 3 20 12 6 21 6 3" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconStop({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconWallet({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4" />
      <path d="M3 5v14a2 2 0 0 0 2 2h16v-5" />
      <path d="M18 12a2 2 0 0 0 0 4h4v-4Z" />
    </svg>
  );
}

export function IconChevronDown({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function IconEye({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function IconZap({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M13 2 3 14h7l-1 8 10-12h-7l1-8z" />
    </svg>
  );
}

export function IconSnowflake({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 2v20M4 6l16 12M20 6 4 18M12 2l-2 3m2-3 2 3M12 22l-2-3m2 3 2-3" />
    </svg>
  );
}

export function IconGrid({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

export function IconFlask({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M10 2v6L4.5 18a2 2 0 0 0 1.8 3h11.4a2 2 0 0 0 1.8-3L14 8V2" />
      <path d="M8.5 2h7M7 15h10" />
    </svg>
  );
}

export function IconVault({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="12" cy="12" r="3.5" />
      <path d="M12 8.5V7M12 17v-1.5M8.5 12H7M17 12h-1.5" />
    </svg>
  );
}

export function IconKey({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="8" cy="15" r="4.5" />
      <path d="m11.2 11.8 8.3-8.3M16 5l3 3M13.5 7.5l2.5 2.5" />
    </svg>
  );
}

export function IconQr({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M14 14h3v3h-3zM21 14v.01M14 21v.01M18 18h3v3h-3z" />
    </svg>
  );
}

export function IconFingerprint({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 11a3 3 0 0 1 3 3c0 2.5-.5 4.5-1 6.5M9 14c0 3-.3 5-1 7M5.5 10.5A8 8 0 0 1 12 4a8 8 0 0 1 6.5 6.5M3 12a9 9 0 0 1 1-4M21 12a9 9 0 0 0-1-4M12 15v3" />
    </svg>
  );
}

export function IconRefresh({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M21 12a9 9 0 1 1-2.6-6.4" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

export function IconAlert({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
      <path d="M12 9v4M12 17h.01" />
    </svg>
  );
}

export function IconMenu({ className, size }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

export function IconGithub({ className, size }: IconProps) {
  return (
    <svg width={size ?? 18} height={size ?? 18} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.27-.01-1.17-.02-2.12-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.72-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.38-5.25 1.28.41.36.78 1.06.78 2.15 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A10.52 10.52 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" transform="scale(0.96) translate(0.5 0.5)" />
    </svg>
  );
}

/* ---------- wallet brand marks (simplified, inline — no external assets) ---------- */

export function IconMetaMask({ size = 26, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M12 21.6 4.1 10.6 3.6 3.4l5 3 3.4-1 3.4 1 5-3-.5 7.2Z" fill="#F6851B" />
      <path d="M5.2 5.6 8 7.2 6.2 9.8Z" fill="#C9620F" />
      <path d="M18.8 5.6 16 7.2l1.8 2.6Z" fill="#C9620F" />
      <path d="M8.4 14.2 12 21.6l3.6-7.4-3.6 1.4Z" fill="#FFF3E4" />
      <ellipse cx="8.9" cy="12" rx="1.05" ry="1.5" fill="#3B2A20" />
      <ellipse cx="15.1" cy="12" rx="1.05" ry="1.5" fill="#3B2A20" />
      <path d="M10.9 17.4h2.2L12 19Z" fill="#3B2A20" />
    </svg>
  );
}

export function IconTrust({ size = 26, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M12 2.4 20 5.4v5.7c0 5-3.4 8.6-8 10.5-4.6-1.9-8-5.5-8-10.5V5.4Z" fill="#3375BB" />
      <path d="M8.4 11.6 11 14.2l4.6-5.2" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconCoinbase({ size = 26, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="#0052FF" />
      <circle cx="12" cy="12" r="4.7" fill="#fff" />
      <rect x="11.4" y="10.6" width="10.6" height="2.8" fill="#0052FF" />
    </svg>
  );
}

export function IconPhantom({ size = 26, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="phantom-g" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#AB9FF2" />
          <stop offset="100%" stopColor="#6C5CE7" />
        </linearGradient>
      </defs>
      <path d="M12 2.8C7.1 2.8 4 6.7 4 11.4V20l3.3-2.4L10 20l2-2.2 2 2.2 2.7-2.4L20 20v-8.6C20 6.7 16.9 2.8 12 2.8Z" fill="url(#phantom-g)" />
      <ellipse cx="9" cy="11" rx="1.25" ry="2.1" fill="#fff" />
      <ellipse cx="15" cy="11" rx="1.25" ry="2.1" fill="#fff" />
    </svg>
  );
}

export function IconOkx({ size = 26, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#0A0A0A" stroke="rgba(255,255,255,0.25)" />
      <g fill="#fff">
        <rect x="5.4" y="5.4" width="3.9" height="3.9" />
        <rect x="14.7" y="5.4" width="3.9" height="3.9" />
        <rect x="10.05" y="10.05" width="3.9" height="3.9" />
        <rect x="5.4" y="14.7" width="3.9" height="3.9" />
        <rect x="14.7" y="14.7" width="3.9" height="3.9" />
      </g>
    </svg>
  );
}

export function IconRainbow({ size = 26, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#191B20" />
      <g fill="none" strokeWidth="2.1" strokeLinecap="round">
        <path d="M4.5 17.5a7.5 7.5 0 0 1 15 0" stroke="#FF5A5A" />
        <path d="M6.9 17.5a5.1 5.1 0 0 1 10.2 0" stroke="#FFB84D" />
        <path d="M9.3 17.5a2.7 2.7 0 0 1 5.4 0" stroke="#4ADE80" />
      </g>
      <circle cx="5" cy="17.8" r="1.7" fill="#FAFAFA" />
      <circle cx="19" cy="17.8" r="1.7" fill="#FAFAFA" />
    </svg>
  );
}
