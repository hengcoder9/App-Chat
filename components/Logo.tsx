import { useId } from "react";

/**
 * The Chating mark: two overlapping chat bubbles on the ink square. The blue one behind runs from
 * Telegram's blue to Messenger's; the white one in front is the one inbox both feed into.
 * Same drawing as app/icon.svg (made by scripts/make-icons.cjs); keep the two in step.
 */
export function Logo({ className = "size-10" }: { className?: string }) {
  // Own gradient id per instance (useId may contain characters url(#…) doesn't accept).
  const id = `logo-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="Chating">
      <defs>
        <linearGradient id={id} x1="52" y1="11" x2="26" y2="35" gradientUnits="userSpaceOnUse">
          <stop stopColor="#229ed9" />
          <stop offset="1" stopColor="#0866ff" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="#0f1419" />
      <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="14.25" fill="none" strokeWidth="1.5" className="stroke-transparent dark:stroke-white/15" />
      <rect x="23" y="11" width="30" height="23" rx="9" fill={`url(#${id})`} />
      <g fill="#0f1419" stroke="#0f1419" strokeWidth="5" strokeLinejoin="round">
        <rect x="11" y="23" width="33" height="24" rx="9" />
        <path d="M15.5 42 13 53.5 25.5 45z" />
      </g>
      <g fill="#fff">
        <rect x="11" y="23" width="33" height="24" rx="9" />
        <path d="M15.5 42 13 53.5 25.5 45z" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
      </g>
      <g fill="#0f1419">
        <circle cx="20" cy="35" r="2.6" />
        <circle cx="27.5" cy="35" r="2.6" />
        <circle cx="35" cy="35" r="2.6" />
      </g>
    </svg>
  );
}
