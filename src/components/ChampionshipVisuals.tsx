import React, { useState } from 'react';
import { Check } from 'lucide-react';

export function sanitizeImageUrl(url?: string | null): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return parsed.toString();
  } catch {
    return '';
  }
  return '';
}

const CREST_PALETTES: Array<[string, string, string]> = [
  ['#0ea5e9', '#0369a1', '#e0f2fe'],
  ['#f5b82e', '#b45309', '#fffbeb'],
  ['#22c55e', '#15803d', '#dcfce7'],
  ['#6366f1', '#4338ca', '#e0e7ff'],
  ['#f43f5e', '#be123c', '#ffe4e6'],
  ['#14b8a6', '#0f766e', '#ccfbf1'],
  ['#a855f7', '#7e22ce', '#f3e8ff'],
  ['#fb923c', '#c2410c', '#ffedd5'],
];

function hashName(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) {
    h = (h * 31 + name.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function getMonogram(name: string): string {
  const clean = name.replace(/^(winner|runner-up)\s+/i, '').trim();
  if (!clean) return '?';
  const parts = clean.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export interface TeamCrestProps {
  name?: string | null;
  photoURL?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  highlighted?: boolean;
  isChampion?: boolean;
  isBye?: boolean;
  isTBD?: boolean;
  className?: string;
}

const CREST_SIZES: Record<NonNullable<TeamCrestProps['size']>, string> = {
  xs: 'w-5 h-5 text-[9px]',
  sm: 'w-6 h-6 text-[10px]',
  md: 'w-8 h-8 text-xs',
  lg: 'w-12 h-12 text-sm',
};

export function TeamCrest({
  name,
  photoURL,
  size = 'sm',
  highlighted = false,
  isChampion = false,
  isBye = false,
  isTBD = false,
  className = '',
}: TeamCrestProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const label = (name || '').trim();
  const safePhoto = !imgFailed && !isBye && !isTBD ? sanitizeImageUrl(photoURL) : '';
  const sizeClass = CREST_SIZES[size];

  if (safePhoto) {
    return (
      <span
        className={`relative inline-flex items-center justify-center shrink-0 rounded-full overflow-hidden border ${
          isChampion
            ? 'border-[#f5b82e] ring-2 ring-[#f5b82e]/35'
            : highlighted
            ? 'border-[#22d3ee] ring-2 ring-[#22d3ee]/30'
            : 'border-white/20'
        } ${sizeClass} ${className}`}
      >
        <img
          src={safePhoto}
          alt={label || 'Team crest'}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      </span>
    );
  }

  if (isBye || isTBD || !label || label === 'TBD' || label === 'BYE') {
    return (
      <svg
        viewBox="0 0 32 36"
        className={`${sizeClass} shrink-0 ${className}`}
        aria-hidden="true"
      >
        <path
          d="M16 2L4 6.5V16.5C4 24.4 9.1 30.8 16 34C22.9 30.8 28 24.4 28 16.5V6.5L16 2Z"
          fill="rgba(255,255,255,0.05)"
          stroke="rgba(148,163,184,0.35)"
          strokeWidth="1.5"
          strokeDasharray={isBye ? '3 2' : undefined}
        />
        <text
          x="16"
          y="21"
          textAnchor="middle"
          fill="#64748b"
          fontSize="9"
          fontWeight="700"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
        >
          {isBye ? '—' : '?'}
        </text>
      </svg>
    );
  }

  const [c1, c2, textCol] = isChampion
    ? ['#f5b82e', '#92400e', '#fffbeb']
    : CREST_PALETTES[hashName(label) % CREST_PALETTES.length];
  const gradId = `crest-${hashName(label)}-${isChampion ? 'gold' : 'std'}`;
  const monogram = getMonogram(label);

  return (
    <svg
      viewBox="0 0 32 36"
      className={`${sizeClass} shrink-0 drop-shadow-sm ${className}`}
      role="img"
      aria-label={`${label} crest`}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={c1} />
          <stop offset="100%" stopColor={c2} />
        </linearGradient>
      </defs>
      <path
        d="M16 2L3.5 6.8V16.8C3.5 24.6 8.8 31 16 34.2C23.2 31 28.5 24.6 28.5 16.8V6.8L16 2Z"
        fill={`url(#${gradId})`}
        stroke={isChampion ? '#fde68a' : highlighted ? '#22d3ee' : 'rgba(255,255,255,0.45)'}
        strokeWidth={isChampion || highlighted ? '2' : '1.2'}
      />
      <path
        d="M16 5.2L6.5 8.8V16.5C6.5 22.8 10.6 28 16 30.8"
        fill="none"
        stroke="rgba(255,255,255,0.18)"
        strokeWidth="1"
      />
      <text
        x="16"
        y="21.5"
        textAnchor="middle"
        fill={textCol}
        fontSize={monogram.length > 2 ? '9' : '11'}
        fontWeight="800"
        letterSpacing="0.5"
        fontFamily="ui-sans-serif, system-ui, sans-serif"
      >
        {monogram}
      </text>
    </svg>
  );
}

export function ChampionshipTrophy({
  size = 'md',
  className = '',
}: {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}) {
  const dims =
    size === 'sm'
      ? 'w-7 h-7'
      : size === 'md'
      ? 'w-11 h-11'
      : size === 'lg'
      ? 'w-16 h-16'
      : 'w-20 h-20';

  return (
    <svg
      viewBox="0 0 64 64"
      className={`${dims} shrink-0 drop-shadow-[0_4px_18px_rgba(245,184,46,0.35)] ${className}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="dls-cup-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fff3b0" />
          <stop offset="40%" stopColor="#f5b82e" />
          <stop offset="85%" stopColor="#b45309" />
          <stop offset="100%" stopColor="#fde68a" />
        </linearGradient>
        <linearGradient id="dls-cup-base" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#334155" />
          <stop offset="100%" stopColor="#0f172a" />
        </linearGradient>
      </defs>
      {/* Handles */}
      <path
        d="M17 16H11C11 26 15 31 21 32"
        fill="none"
        stroke="url(#dls-cup-gold)"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      <path
        d="M47 16H53C53 26 49 31 43 32"
        fill="none"
        stroke="url(#dls-cup-gold)"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      {/* Cup Body */}
      <path
        d="M17 11H47V25C47 34.5 40.3 41 32 41C23.7 41 17 34.5 17 25V11Z"
        fill="url(#dls-cup-gold)"
        stroke="#fef3c7"
        strokeWidth="1.2"
      />
      {/* Rim Highlight */}
      <rect x="15" y="8.5" width="34" height="4" rx="2" fill="#fde68a" />
      {/* Subtle Star Emblem */}
      <path
        d="M32 18L34.1 22.3L38.8 23L35.4 26.3L36.2 31L32 28.8L27.8 31L28.6 26.3L25.2 23L29.9 22.3L32 18Z"
        fill="#fffbeb"
        fillOpacity="0.88"
      />
      {/* Stem */}
      <rect x="28" y="40" width="8" height="8" fill="url(#dls-cup-gold)" />
      <rect x="23" y="46.5" width="18" height="3.5" rx="1.5" fill="#d97706" />
      {/* Pedestal */}
      <path d="M18 50H46L48 56H16L18 50Z" fill="url(#dls-cup-base)" stroke="#f5b82e" strokeWidth="1" />
      <rect x="24" y="51.8" width="16" height="2.4" rx="1" fill="#f5b82e" fillOpacity="0.85" />
    </svg>
  );
}

export function StageProgressBar({
  stages,
  currentStage,
}: {
  stages: string[];
  currentStage: string;
}) {
  if (stages.length === 0) return null;
  const activeIdx = Math.max(
    0,
    stages.findIndex((s) => s.toLowerCase() === currentStage.toLowerCase())
  );

  return (
    <div className="overflow-x-auto pb-1 -mx-1 px-1">
      <div className="flex items-center min-w-max gap-0">
        {stages.map((stage, idx) => {
          const isCompleted = currentStage === 'Champion' ? true : idx < activeIdx;
          const isCurrent = currentStage !== 'Champion' && idx === activeIdx;
          const isChampionEnd = stage === 'Champion' && currentStage === 'Champion';

          return (
            <React.Fragment key={`${stage}-${idx}`}>
              <div className="flex items-center gap-2">
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 border transition-colors ${
                    isChampionEnd
                      ? 'bg-[#f5b82e] border-[#fde68a] text-[#050814]'
                      : isCompleted
                      ? 'bg-[#22c55e]/20 border-[#22c55e] text-[#22c55e]'
                      : isCurrent
                      ? 'bg-[#22d3ee]/20 border-[#22d3ee] text-[#22d3ee]'
                      : 'bg-white/[0.05] border-white/[0.16] text-slate-500'
                  }`}
                >
                  {isCompleted ? <Check className="w-3 h-3" /> : idx + 1}
                </span>
                <span
                  className={`text-[11px] font-semibold uppercase tracking-wider whitespace-nowrap ${
                    isChampionEnd
                      ? 'text-[#f5b82e]'
                      : isCurrent
                      ? 'text-white'
                      : isCompleted
                      ? 'text-slate-300'
                      : 'text-slate-500'
                  }`}
                >
                  {stage}
                </span>
              </div>
              {idx < stages.length - 1 && (
                <div
                  className={`w-7 sm:w-10 h-[2px] mx-2 shrink-0 rounded-full ${
                    idx < activeIdx || currentStage === 'Champion'
                      ? 'bg-[#22c55e]/70'
                      : 'bg-white/[0.12]'
                  }`}
                />
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}
