import React, { useId } from 'react';

interface WardrobeVLogoProps {
  /** 'sm' = compact toolbar badge (26px), 'md' = standard (40px, matches irisyle.live), 'lg' = hero (56px) */
  size?: 'sm' | 'md' | 'lg';
  /** Show the dark rounded container box (like irisyle.live navbar) or render bare transparent mark */
  framed?: boolean;
  className?: string;
}

const SIZES = {
  sm: { box: 26, radius: 4, icon: 22, offset: 0.75 },
  md: { box: 40, radius: 6, icon: 34, offset: 1 },
  lg: { box: 56, radius: 8, icon: 48, offset: 1.5 },
} as const;

const MarkSvg: React.FC<{ clipId: string; size: number }> = ({ clipId, size }) => (
  <svg
    width={size}
    height={size}
    viewBox="36 150 440 212"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    style={{ display: 'block' }}
  >
    <defs>
      <clipPath id={clipId}>
        <rect x="100" y="196" width="312" height="120" />
      </clipPath>
    </defs>
    <path d="M 90 182 H 56 V 330 H 90" stroke="currentColor" strokeWidth="20" strokeLinecap="square" strokeLinejoin="miter" />
    <path d="M 422 182 H 456 V 330 H 422" stroke="currentColor" strokeWidth="20" strokeLinecap="square" strokeLinejoin="miter" />
    <polyline
      points="118,186 164,326 210,186 256,326 302,186 348,326 394,186"
      stroke="currentColor"
      strokeWidth="21"
      strokeLinejoin="miter"
      strokeMiterlimit="6"
      clipPath={`url(#${clipId})`}
    />
  </svg>
);

/**
 * WardrobeV code-based logo matching the exact irisyle.live [PI] chromatic glitch style,
 * with a seamlessly connected triple-V mark inside brackets representing WV.
 */
export const WardrobeVLogo: React.FC<WardrobeVLogoProps> = ({ size = 'md', framed = true, className }) => {
  const uid = useId();
  const s = SIZES[size];

  const mark = (
    <div style={{ position: 'relative', width: s.icon, height: s.icon, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          color: 'oklch(66% 0.24 336)',
          animation: 'glitchShift 4s infinite',
          mixBlendMode: 'screen',
        }}
      >
        <MarkSvg clipId={`${uid}-m`} size={s.icon} />
      </span>
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: s.offset,
          top: -s.offset,
          color: 'oklch(75% 0.14 210)',
          animation: 'glitchShift 4s infinite reverse',
          mixBlendMode: 'screen',
        }}
      >
        <MarkSvg clipId={`${uid}-c`} size={s.icon} />
      </span>
      <span style={{ position: 'relative', color: 'oklch(80% 0.19 145)' }}>
        <MarkSvg clipId={`${uid}-g`} size={s.icon} />
      </span>
    </div>
  );

  if (!framed) {
    return (
      <div className={className} aria-label="WardrobeV" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
        {mark}
      </div>
    );
  }

  return (
    <div
      className={className}
      aria-label="WardrobeV"
      style={{
        width: s.box,
        height: s.box,
        borderRadius: s.radius,
        background: '#080a08',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        flexShrink: 0,
        border: '1px solid oklch(30% 0.02 145)',
      }}
    >
      {mark}
    </div>
  );
};
