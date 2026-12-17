// Иконки из макета: inline SVG, цвет берётся из currentColor.
import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 24, children, ...rest }: P & { children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

export const HomeIcon = (p: P) => <Svg {...p}><path d="M4 10l8-6 8 6v10H4z" /></Svg>;
export const ListIcon = (p: P) => <Svg {...p}><path d="M5 6h14M5 12h14M5 18h9" /></Svg>;
export const TrophyIcon = (p: P) => (
  <Svg {...p}><path d="M7 4h10v5a5 5 0 0 1-10 0zM12 14v4M8 20h8M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4" /></Svg>
);
export const UserIcon = (p: P) => <Svg {...p}><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></Svg>;
export const BackIcon = (p: P) => <Svg strokeWidth={2} {...p}><path d="M15 5l-7 7 7 7" /></Svg>;
export const HeartIcon = (p: P) => (
  <Svg {...p}><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.5-7 10-7 10z" /></Svg>
);
export const CommentIcon = (p: P) => (
  <Svg {...p}><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></Svg>
);
export const ShareIcon = (p: P) => <Svg {...p}><path d="M4 12l16-8-6 16-2-6-8-2z" /></Svg>;
export const PenIcon = (p: P) => (
  <Svg strokeWidth={2} {...p}><path d="M4 20l4-1 11-11a2.1 2.1 0 0 0-3-3L5 16zM14 7l3 3" /></Svg>
);
export const MicIcon = (p: P) => (
  <Svg strokeWidth={2} {...p}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></Svg>
);
export const ClockIcon = (p: P) => <Svg strokeWidth={2} {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Svg>;
export const SquidIcon = (p: P) => <Svg strokeWidth={2} {...p}><circle cx="12" cy="12" r="8" /><path d="M8 12h8M12 8v8" /></Svg>;
export const SearchIcon = (p: P) => <Svg {...p}><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></Svg>;
export const CrownIcon = (p: P) => <Svg {...p}><path d="M4 18h16M5 15l-1-8 5 4 3-6 3 6 5-4-1 8z" /></Svg>;
export const KeyIcon = (p: P) => <Svg {...p}><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M16 7l3 3M14 9l2 2" /></Svg>;
export const TargetIcon = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="4" /><path d="M12 12l7-7M16 5h3v3" /></Svg>;
export const BellIcon = (p: P & { filled?: boolean }) => {
  const { filled, ...rest } = p;
  return (
    <Svg {...rest}>
      <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" fill={filled ? 'currentColor' : 'none'} />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </Svg>
  );
};
export const IosShareIcon = (p: P) => (
  <Svg {...p}><path d="M12 3v12M8 7l4-4 4 4M6 11H5v10h14V11h-1" /></Svg>
);
export const InsiderIcon = (p: P) => (
  <Svg strokeWidth={2} {...p}><path d="M3 11h18M6 11l1.5-6h9L18 11" /><circle cx="7.5" cy="16" r="3" /><circle cx="16.5" cy="16" r="3" /><path d="M10.5 16h3" /></Svg>
);
