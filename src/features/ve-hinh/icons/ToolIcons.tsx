import React from 'react';

interface IconProps {
  toolId: string;
  size?: number;
}

const BLUE = '#102896';
const RED = '#c81e1e';
const DARK = '#111827';
const POLY_FILL = '#e9cfc0';
const POLY_STROKE = '#8b4513';

function BlueBadge({ text, size }: { text: string; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id={`bg-${text}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#94b3d8" />
          <stop offset="45%" stopColor="#3c6696" />
          <stop offset="100%" stopColor="#1b365d" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="28" height="28" rx="4" fill={`url(#bg-${text})`} stroke="#2b456d" strokeWidth="1.2" />
      <rect x="3.5" y="3.5" width="25" height="11" rx="2.5" fill="#ffffff" fillOpacity="0.22" />
      <text
        x="16"
        y="21.5"
        textAnchor="middle"
        fill="#ffffff"
        fontWeight="900"
        fontFamily="Georgia, 'Times New Roman', serif"
        fontSize={text.length >= 3 ? '11.5' : '15'}
        style={{ textShadow: '0 1px 2px rgba(0,0,0,0.65)' } as React.CSSProperties}
      >
        {text}
      </text>
    </svg>
  );
}

function SoDoBoxBadge({ kind, size }: { kind: 'double' | 'shadow' | 'oval' | 'square'; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      {kind === 'shadow' && <rect x="5" y="5" width="24" height="24" rx="1.5" fill="#dc2626" />}
      <rect
        x="3"
        y="3"
        width={kind === 'shadow' ? '23' : '26'}
        height={kind === 'shadow' ? '23' : '26'}
        rx={kind === 'oval' ? '7' : '1.5'}
        fill="#ffffff"
        stroke="#dc2626"
        strokeWidth="1.7"
      />
      {kind === 'double' && (
        <rect x="6" y="6" width="20" height="20" rx="1" fill="none" stroke="#dc2626" strokeWidth="1.1" />
      )}
      <text
        x={kind === 'shadow' ? '14.5' : '16'}
        y={kind === 'shadow' ? '18' : '19.5'}
        textAnchor="middle"
        fill="#dc2626"
        fontWeight="800"
        fontFamily="Georgia, serif"
        fontSize="8.8"
      >
        S.Đồ
      </text>
    </svg>
  );
}

function SoDoBranchIcon({ count, horizontal, size }: { count: number; horizontal: boolean; size: number }) {
  const ys: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    ys.push(6 + t * 20);
  }
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      {ys.map((y, idx) => (
        <g key={idx}>
          {horizontal ? (
            <polyline
              points={`4,16 12,${y} 26,${y}`}
              fill="none"
              stroke="#dc2626"
              strokeWidth="1.7"
              strokeLinejoin="round"
            />
          ) : (
            <line x1="4" y1="16" x2="26" y2={y} stroke="#dc2626" strokeWidth="1.7" />
          )}
          <polygon points={`28,${y} 22,${y - 2.6} 23.2,${y} 22,${y + 2.6}`} fill="#dc2626" />
        </g>
      ))}
    </svg>
  );
}

/** Standalone geometric icon for the top-level "Vẽ hình" main navigation button */
export const VeHinhNavIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <circle cx="15" cy="9" r="5.5" stroke="currentColor" strokeWidth="1.8" strokeDasharray="2.5 1.8" opacity="0.85" />
    <polygon points="4,19 11.5,5 19,19" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" fill="currentColor" fillOpacity="0.16" />
    <circle cx="11.5" cy="5" r="1.9" fill="#22d3ee" stroke="currentColor" strokeWidth="1" />
    <circle cx="4" cy="19" r="1.9" fill="#22d3ee" stroke="currentColor" strokeWidth="1" />
    <circle cx="19" cy="19" r="1.9" fill="#22d3ee" stroke="currentColor" strokeWidth="1" />
  </svg>
);

export const ToolIcon: React.FC<IconProps> = ({ toolId, size = 26 }) => {
  // Custom group badges matching Screenshots 11..15
  if (toolId.startsWith('oxy-')) return <BlueBadge text="OXY" size={size} />;
  if (toolId.startsWith('plane-')) return <BlueBadge text="2D" size={size} />;
  if (toolId.startsWith('solid-')) return <BlueBadge text="3D" size={size} />;

  if (toolId === 'diagram-01' || toolId === 'diagram-05') return <SoDoBoxBadge kind="double" size={size} />;
  if (toolId === 'diagram-02' || toolId === 'diagram-06') return <SoDoBoxBadge kind="shadow" size={size} />;
  if (toolId === 'diagram-03' || toolId === 'diagram-07') return <SoDoBoxBadge kind="oval" size={size} />;
  if (toolId === 'diagram-04' || toolId === 'diagram-08') return <SoDoBoxBadge kind="square" size={size} />;
  if (toolId === 'diagram-09') return <SoDoBranchIcon count={2} horizontal={false} size={size} />;
  if (toolId === 'diagram-10') return <SoDoBranchIcon count={3} horizontal={false} size={size} />;
  if (toolId === 'diagram-11') return <SoDoBranchIcon count={2} horizontal={true} size={size} />;
  if (toolId === 'diagram-12') return <SoDoBranchIcon count={3} horizontal={true} size={size} />;
  if (toolId === 'diagram-13') return <SoDoBranchIcon count={4} horizontal={true} size={size} />;
  if (toolId === 'diagram-14') return <SoDoBranchIcon count={5} horizontal={true} size={size} />;

  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      {renderStandardGeoIcon(toolId)}
    </svg>
  );
};

function Dot({ x, y, color = BLUE, r = 2.7 }: { x: number; y: number; color?: string; r?: number }) {
  return <circle cx={x} cy={y} r={r} fill={color} stroke={DARK} strokeWidth="0.9" />;
}

function renderStandardGeoIcon(id: string): React.ReactNode {
  switch (id) {
    // 4.1 Move
    case 'move-01':
      return (
        <path d="M9 5L9 24L14 19.5L17.5 27L20.5 25.5L17 18L23.5 18L9 5Z" fill="#ffffff" stroke={DARK} strokeWidth="1.5" strokeLinejoin="round" />
      );
    case 'move-02':
      return (
        <>
          <path d="M6 22C6 15 11 10 18 10" stroke="#64748b" strokeWidth="1.2" strokeDasharray="2 2" />
          <Dot x={10} y={24} color={RED} />
          <path d="M13 6L13 20L16.5 17L19 22L21.5 21L19 16L23.5 16L13 6Z" fill="#ffffff" stroke={DARK} strokeWidth="1.3" strokeLinejoin="round" />
        </>
      );
    case 'move-03':
      return (
        <>
          <path d="M4 25C8 9 13 9 16 18C19 26 23 18 26 7" stroke={RED} strokeWidth="1.7" />
          <path d="M23 5L14 23L17 24.5L26 6.5Z" fill="#f8fafc" stroke={DARK} strokeWidth="1.3" />
        </>
      );
    case 'move-04':
      return (
        <>
          <path d="M5 24C7 17 11 17 13 23C15 27 20 26 23 19" stroke={RED} strokeWidth="1.7" />
          <path d="M23 5L14 22L17 23.5L26 6.5Z" fill="#f8fafc" stroke={DARK} strokeWidth="1.3" />
        </>
      );

    // 4.2 Point
    case 'point-01':
      return (
        <>
          <Dot x={10} y={22} r={3.2} />
          <text x="16" y="16" fill={BLUE} fontSize="14" fontWeight="800" fontFamily="sans-serif">A</text>
        </>
      );
    case 'point-02':
      return (
        <>
          <polygon points="5,26 7,10 21,5 27,21" fill={POLY_FILL} stroke={POLY_STROKE} strokeWidth="1.4" />
          <Dot x={11} y={21} r={2.8} />
          <text x="15" y="16" fill={BLUE} fontSize="11" fontWeight="800" fontFamily="sans-serif">A</text>
        </>
      );
    case 'point-03':
      return (
        <>
          <line x1="7" y1="25" x2="25" y2="7" stroke={DARK} strokeWidth="1.5" />
          <polygon points="16,16 11,18 14,21" fill={DARK} />
          <polygon points="21,11 16,13 19,16" fill={DARK} />
          <Dot x={7} y={25} color={RED} />
          <Dot x={25} y={7} color={RED} />
        </>
      );
    case 'point-04':
      return (
        <>
          <path d="M4 9C11 15 16 20 21 28" stroke={DARK} strokeWidth="1.4" />
          <path d="M4 24C12 19 20 15 28 11" stroke={DARK} strokeWidth="1.4" />
          <Dot x={14.8} y={17.6} color={RED} r={3} />
        </>
      );
    case 'point-05':
      return (
        <>
          <Dot x={7} y={25} />
          <Dot x={16} y={16} color={RED} />
          <Dot x={25} y={7} />
        </>
      );
    case 'point-06':
      return (
        <>
          <Dot x={10} y={22} r={3.2} />
          <text x="16" y="16" fill={BLUE} fontSize="14" fontWeight="800" fontFamily="sans-serif">Z</text>
        </>
      );
    case 'point-07':
      return (
        <>
          <path d="M4 25C7 6 12 6 16 16C20 26 25 26 28 7" stroke={DARK} strokeWidth="1.5" />
          <Dot x={10} y={10.5} color={RED} r={2.6} />
          <Dot x={22} y={21.5} color={RED} r={2.6} />
        </>
      );
    case 'point-08':
      return (
        <>
          <line x1="3" y1="16" x2="29" y2="16" stroke="#94a3b8" strokeWidth="1.2" />
          <path d="M4 26C7 4 12 4 16 16C20 28 25 28 28 6" stroke={DARK} strokeWidth="1.5" />
          <Dot x={6} y={16} color={RED} r={2.4} />
          <Dot x={16} y={16} color={RED} r={2.4} />
          <Dot x={26} y={16} color={RED} r={2.4} />
        </>
      );

    // 4.3 Line & Vector
    case 'line-01':
      return (
        <>
          <line x1="3" y1="26" x2="29" y2="6" stroke={DARK} strokeWidth="1.6" />
          <Dot x={11} y={20} />
          <Dot x={21} y={12} />
        </>
      );
    case 'line-02':
      return (
        <>
          <line x1="7" y1="24" x2="25" y2="8" stroke={DARK} strokeWidth="1.7" />
          <Dot x={7} y={24} />
          <Dot x={25} y={8} />
        </>
      );
    case 'line-03':
      return (
        <>
          <line x1="7" y1="24" x2="25" y2="8" stroke={RED} strokeWidth="1.6" />
          <Dot x={7} y={24} />
          <Dot x={25} y={8} color={RED} />
          <text x="9" y="13" fill="#64748b" fontSize="11" fontWeight="700" fontFamily="sans-serif">a</text>
        </>
      );
    case 'line-04':
      return (
        <>
          <line x1="7" y1="24" x2="29" y2="6" stroke={DARK} strokeWidth="1.6" />
          <Dot x={7} y={24} />
          <Dot x={19} y={14} />
        </>
      );
    case 'line-05':
      return (
        <>
          <line x1="7" y1="25" x2="25" y2="7" stroke={DARK} strokeWidth="1.2" strokeDasharray="3 2" />
          <polyline points="7,25 25,22 7,9 25,7" stroke={RED} strokeWidth="1.5" fill="none" />
          <Dot x={7} y={25} />
          <Dot x={25} y={22} />
          <Dot x={7} y={9} />
          <Dot x={25} y={7} />
        </>
      );
    case 'line-06':
      return (
        <>
          <line x1="7" y1="24" x2="24" y2="9" stroke={DARK} strokeWidth="1.7" />
          <polygon points="24,9 17,11 21,15" fill={DARK} />
          <Dot x={7} y={24} />
          <Dot x={25} y={8} />
        </>
      );
    case 'line-07':
      return (
        <>
          <line x1="7" y1="27" x2="22" y2="16" stroke={DARK} strokeWidth="1.5" />
          <polygon points="23,15 16,17 19,21" fill={DARK} />
          <line x1="7" y1="18" x2="23" y2="7" stroke={RED} strokeWidth="1.6" />
          <polygon points="24,6 17,8 20,12" fill={RED} />
          <Dot x={7} y={18} />
          <Dot x={24} y={6} color={RED} />
        </>
      );

    // 4.4 Special constructions
    case 'construct-01':
      return (
        <>
          <line x1="3" y1="23" x2="29" y2="17" stroke={DARK} strokeWidth="1.6" />
          <line x1="13" y1="3" x2="19" y2="29" stroke={RED} strokeWidth="1.6" />
          <Dot x={14.7} y={10.5} />
        </>
      );
    case 'construct-02':
      return (
        <>
          <line x1="3" y1="25" x2="29" y2="18" stroke={DARK} strokeWidth="1.6" />
          <line x1="3" y1="14" x2="29" y2="7" stroke={RED} strokeWidth="1.6" />
          <Dot x={13} y={11.3} />
        </>
      );
    case 'construct-03':
      return (
        <>
          <line x1="8" y1="23" x2="24" y2="10" stroke={DARK} strokeWidth="1.5" />
          <line x1="8" y1="5" x2="24" y2="27" stroke={RED} strokeWidth="1.5" />
          <Dot x={8} y={23} />
          <Dot x={24} y={10} />
        </>
      );
    case 'construct-04':
      return (
        <>
          <line x1="8" y1="18" x2="20" y2="7" stroke={DARK} strokeWidth="1.5" />
          <line x1="8" y1="18" x2="24" y2="23" stroke={DARK} strokeWidth="1.5" />
          <line x1="4" y1="19" x2="29" y2="13" stroke={RED} strokeWidth="1.5" />
          <Dot x={8} y={18} />
          <Dot x={19} y={8} />
          <Dot x={23} y={22.5} />
        </>
      );
    case 'construct-05':
      return (
        <>
          <circle cx="20" cy="14" r="7.5" stroke={DARK} strokeWidth="1.5" />
          <line x1="4" y1="27" x2="20" y2="4" stroke={RED} strokeWidth="1.4" />
          <line x1="3" y1="24" x2="29" y2="21" stroke={RED} strokeWidth="1.4" />
          <Dot x={7.5} y={23.5} />
        </>
      );
    case 'construct-06':
      return (
        <>
          <circle cx="20" cy="14" r="7.5" stroke={DARK} strokeWidth="1.5" />
          <line x1="9" y1="4" x2="27" y2="28" stroke={RED} strokeWidth="1.5" />
          <Dot x={7.5} y={24} />
        </>
      );
    case 'construct-07':
      return (
        <>
          <line x1="4" y1="27" x2="26" y2="5" stroke={RED} strokeWidth="1.6" />
          <Dot x={8} y={24} r={2.2} />
          <Dot x={10} y={16} r={2.2} />
          <Dot x={17} y={11} r={2.2} />
          <Dot x={19} y={18} r={2.2} />
          <Dot x={25} y={9} r={2.2} />
        </>
      );
    case 'construct-08':
      return (
        <>
          <line x1="10" y1="6" x2="28" y2="23" stroke={DARK} strokeWidth="1.3" />
          <path d="M5 24C8 14 21 10 27 8" stroke={RED} strokeWidth="1.5" />
          <path d="M5 24C12 27 21 25 22 18C22 14 14 14 11 19" stroke={RED} strokeWidth="1.4" />
          <Dot x={13} y={25} r={2.3} />
          <Dot x={22} y={17.5} color="#60a5fa" r={2.4} />
        </>
      );

    // 4.5 Polygon
    case 'polygon-01':
      return (
        <>
          <polygon points="7,26 11,6 26,17" fill={POLY_FILL} stroke={POLY_STROKE} strokeWidth="1.5" />
          <Dot x={7} y={26} />
          <Dot x={11} y={6} />
          <Dot x={26} y={17} />
        </>
      );
    case 'polygon-02':
      return (
        <>
          <polygon points="8,24 6,12 16,6 26,12 22,25" fill={POLY_FILL} stroke={POLY_STROKE} strokeWidth="1.5" />
          <Dot x={8} y={24} />
          <Dot x={22} y={25} />
          <Dot x={6} y={12} color={RED} />
          <Dot x={16} y={6} color={RED} />
          <Dot x={26} y={12} color={RED} />
        </>
      );
    case 'polygon-03':
      return (
        <>
          <polygon points="7,26 10,7 26,18" fill={POLY_FILL} stroke={POLY_STROKE} strokeWidth="1.5" />
          <path d="M25 16L13 7" stroke={DARK} strokeWidth="1.6" />
          <polygon points="12,6 18,8 15,12" fill={DARK} />
          <Dot x={7} y={26} />
          <Dot x={10} y={7} />
          <Dot x={26} y={18} />
        </>
      );
    case 'polygon-04':
      return (
        <>
          <polygon points="7,26 10,7 26,18" fill={POLY_FILL} stroke={POLY_STROKE} strokeWidth="1.5" />
          <line x1="7" y1="26" x2="23" y2="19" stroke={DARK} strokeWidth="1.6" />
          <polygon points="24,18.5 17,18.5 19,22.5" fill={DARK} />
          <Dot x={7} y={26} />
          <Dot x={10} y={7} />
          <Dot x={26} y={18} />
        </>
      );

    // 4.6 Circle
    case 'circle-01':
      return (
        <>
          <circle cx="16" cy="16" r="11" stroke={DARK} strokeWidth="1.6" />
          <Dot x={16} y={16} />
          <Dot x={23.8} y={8.2} />
        </>
      );
    case 'circle-02':
      return (
        <>
          <circle cx="16" cy="16" r="11" stroke={DARK} strokeWidth="1.6" />
          <line x1="16" y1="16" x2="24" y2="8" stroke={DARK} strokeWidth="1.5" />
          <Dot x={16} y={16} />
        </>
      );
    case 'circle-03':
      return (
        <>
          <circle cx="15" cy="13" r="9.5" stroke={RED} strokeWidth="1.5" />
          <line x1="15" y1="13" x2="24.5" y2="13" stroke={DARK} strokeWidth="1.4" />
          <Dot x={15} y={13} />
          <line x1="15" y1="27" x2="26" y2="27" stroke={DARK} strokeWidth="1.6" />
          <Dot x={15} y={27} r={2.3} />
          <Dot x={26} y={27} r={2.3} />
        </>
      );
    case 'circle-04':
      return (
        <>
          <circle cx="16" cy="16" r="10.5" stroke={DARK} strokeWidth="1.6" />
          <Dot x={6} y={16} />
          <Dot x={23.5} y={8.5} />
          <Dot x={20} y={25.5} />
        </>
      );
    case 'circle-05':
      return (
        <>
          <path d="M8 24A10.5 10.5 0 1 1 24 11" stroke={DARK} strokeWidth="1.6" />
          <Dot x={8} y={24} />
          <Dot x={24} y={11} />
        </>
      );
    case 'circle-06':
      return (
        <>
          <path d="M16 6A12 12 0 0 1 24 24" stroke={DARK} strokeWidth="1.6" />
          <Dot x={10} y={19} />
          <Dot x={16} y={6} />
          <Dot x={24} y={24} />
        </>
      );
    case 'circle-07':
      return (
        <>
          <path d="M6 16A10.5 10.5 0 1 1 20 26" stroke={DARK} strokeWidth="1.6" />
          <Dot x={6} y={16} />
          <Dot x={24} y={11} />
          <Dot x={20} y={26} />
        </>
      );
    case 'circle-08':
      return (
        <>
          <path d="M9 21L16 6A13 13 0 0 1 25 25Z" fill="#e2e8f0" stroke={DARK} strokeWidth="1.5" />
          <Dot x={9} y={21} />
          <Dot x={16} y={6} />
          <Dot x={25} y={25} />
        </>
      );
    case 'circle-09':
      return (
        <>
          <path d="M16 16L6 16A10.5 10.5 0 1 1 20 26Z" fill="#e2e8f0" stroke={DARK} strokeWidth="1.5" />
          <Dot x={6} y={16} />
          <Dot x={24} y={11} />
          <Dot x={20} y={26} />
        </>
      );

    // 4.7 Conic
    case 'conic-01':
      return (
        <>
          <ellipse cx="16" cy="16" rx="12" ry="8.5" transform="rotate(-35 16 16)" stroke={DARK} strokeWidth="1.6" />
          <Dot x={10} y={20} />
          <Dot x={21} y={11} />
          <Dot x={8} y={11} />
        </>
      );
    case 'conic-02':
      return (
        <>
          <path d="M3 7C11 14 19 16 29 14" stroke={RED} strokeWidth="1.6" />
          <path d="M3 20C11 19 19 21 25 29" stroke={RED} strokeWidth="1.6" />
          <Dot x={16} y={10} />
          <Dot x={8} y={24} />
          <Dot x={19} y={26} />
        </>
      );
    case 'conic-03':
      return (
        <>
          <line x1="3" y1="18" x2="21" y2="29" stroke={DARK} strokeWidth="1.6" />
          <path d="M7 4C11 16 17 20 29 17" stroke={RED} strokeWidth="1.6" />
          <Dot x={18} y={12} />
        </>
      );
    case 'conic-04':
      return (
        <>
          <ellipse cx="16" cy="16" rx="11" ry="9" stroke={DARK} strokeWidth="1.5" />
          <Dot x={11} y={8} />
          <Dot x={25} y={11} />
          <Dot x={25} y={21} />
          <Dot x={14} y={25} />
          <Dot x={6} y={18} />
        </>
      );

    // 4.8 Measure
    case 'measure-01':
      return (
        <>
          <path d="M7 22L17 16A11 11 0 0 1 18 24Z" fill="#fca5a5" stroke={RED} strokeWidth="1.2" />
          <line x1="7" y1="22" x2="22" y2="9" stroke={DARK} strokeWidth="1.6" />
          <line x1="7" y1="22" x2="26" y2="25" stroke={DARK} strokeWidth="1.6" />
          <Dot x={7} y={22} />
          <Dot x={22} y={9} />
          <Dot x={26} y={25} />
          <text x="20" y="20" fill={RED} fontSize="10" fontWeight="700">α</text>
        </>
      );
    case 'measure-02':
      return (
        <>
          <path d="M7 22L17 16A11 11 0 0 1 18 24Z" fill="#fca5a5" stroke={RED} strokeWidth="1.2" />
          <line x1="7" y1="22" x2="26" y2="25" stroke={DARK} strokeWidth="1.6" />
          <Dot x={7} y={22} />
          <Dot x={22} y={9} color={RED} />
          <Dot x={26} y={25} />
          <text x="20" y="20" fill={RED} fontSize="10" fontWeight="700">α</text>
        </>
      );
    case 'measure-03':
      return (
        <>
          <line x1="6" y1="26" x2="26" y2="7" stroke={DARK} strokeWidth="1.7" />
          <polygon points="5,27 12,24 8,20" fill={DARK} />
          <polygon points="27,6 20,9 24,13" fill={DARK} />
          <text x="4" y="13" fill={DARK} fontSize="9.5" fontWeight="800" fontFamily="sans-serif">cm</text>
        </>
      );
    case 'measure-04':
      return (
        <>
          <polygon points="11,26 11,16 17,18 26,11 26,24" fill="#9ca3af" stroke={DARK} strokeWidth="1.4" />
          <text x="3" y="12" fill={DARK} fontSize="9.5" fontWeight="800" fontFamily="sans-serif">cm²</text>
        </>
      );
    case 'measure-05':
      return (
        <>
          <polygon points="10,24 23,24 23,11" fill="#fecaca" stroke={RED} strokeWidth="1.4" />
          <line x1="4" y1="28" x2="28" y2="4" stroke={DARK} strokeWidth="1.6" />
        </>
      );
    case 'measure-06':
      return (
        <text x="16" y="21" textAnchor="middle" fill="#15803d" fontSize="13.5" fontWeight="800" fontFamily="sans-serif">{'{1,2}'}</text>
      );
    case 'measure-07':
      return (
        <>
          <text x="16" y="14" textAnchor="middle" fill={RED} fontSize="12" fontWeight="800">?</text>
          <text x="16" y="26" textAnchor="middle" fill={DARK} fontSize="11.5" fontWeight="800" fontFamily="sans-serif">a = b</text>
        </>
      );
    case 'measure-08':
      return (
        <>
          <path d="M4 21C11 29 22 28 28 6" stroke={DARK} strokeWidth="1.4" />
          <path d="M11 25C16 27 21 24 24 17" stroke={RED} strokeWidth="2.1" />
          <rect x="6" y="6" width="11" height="10" fill="#ffffff" stroke="#475569" strokeWidth="1.1" />
          <rect x="6" y="6" width="11" height="3" fill="#4f46e5" />
          <line x1="6" y1="12" x2="17" y2="12" stroke="#94a3b8" strokeWidth="0.9" />
        </>
      );

    // 4.9 Transform
    case 'transform-01':
      return (
        <>
          <line x1="6" y1="4" x2="26" y2="28" stroke={DARK} strokeWidth="1.6" />
          <Dot x={10} y={22} />
          <Dot x={22} y={10} color={RED} />
        </>
      );
    case 'transform-02':
      return (
        <>
          <Dot x={8} y={24} />
          <Dot x={16} y={16} />
          <Dot x={24} y={8} color={RED} />
        </>
      );
    case 'transform-03':
      return (
        <>
          <path d="M11 4A18 18 0 0 0 28 21" stroke={DARK} strokeWidth="1.6" />
          <Dot x={9} y={23} />
          <Dot x={22} y={11} color={RED} />
        </>
      );
    case 'transform-04':
      return (
        <>
          <path d="M9 24L13 13A11 11 0 0 1 20 21Z" fill="#cbd5e1" stroke="#64748b" strokeWidth="1.2" />
          <Dot x={9} y={24} />
          <Dot x={23} y={21} />
          <Dot x={13} y={9} color={RED} />
          <text x="12" y="21" fill="#475569" fontSize="9">α</text>
        </>
      );
    case 'transform-05':
      return (
        <>
          <line x1="8" y1="27" x2="23" y2="16" stroke={DARK} strokeWidth="1.6" />
          <polygon points="24,15 17,17 20,21" fill={DARK} />
          <line x1="8" y1="19" x2="23" y2="8" stroke="#64748b" strokeWidth="1.5" />
          <polygon points="24,7 17,9 20,13" fill="#64748b" />
          <Dot x={8} y={19} />
          <Dot x={24} y={7} color={RED} />
        </>
      );
    case 'transform-06':
      return (
        <>
          <line x1="12" y1="20" x2="24" y2="8" stroke="#64748b" strokeWidth="1.3" strokeDasharray="2 2" />
          <Dot x={8} y={24} />
          <Dot x={13} y={19} />
          <Dot x={24} y={8} color={RED} />
          <text x="15" y="12" fill="#475569" fontSize="9.5" fontWeight="700">k</text>
        </>
      );

    // 4.10 Control
    case 'control-01':
      return (
        <>
          <text x="16" y="13" textAnchor="middle" fill={DARK} fontSize="10" fontWeight="700" fontFamily="sans-serif">a = 2</text>
          <line x1="5" y1="22" x2="27" y2="22" stroke={DARK} strokeWidth="1.7" />
          <circle cx="16" cy="22" r="3" fill={DARK} />
        </>
      );
    case 'control-02':
      return (
        <text x="16" y="21" textAnchor="middle" fill={DARK} fontSize="13" fontWeight="800" fontFamily="sans-serif">ABC</text>
      );
    case 'control-03':
      return (
        <>
          <rect x="4" y="6" width="24" height="20" rx="2" fill="#eef2ff" stroke="#4f46e5" strokeWidth="1.4" />
          <circle cx="11" cy="12" r="2.5" fill="#818cf8" />
          <polygon points="6,24 13,15 19,21 23,17 26,24" fill="#6366f1" />
        </>
      );
    case 'control-04':
      return (
        <>
          <rect x="4" y="8" width="24" height="16" rx="3" fill="#ffffff" stroke={DARK} strokeWidth="1.5" />
          <text x="16" y="20" textAnchor="middle" fill={DARK} fontSize="10.5" fontWeight="800" fontFamily="sans-serif">OK</text>
        </>
      );
    case 'control-05':
      return (
        <>
          <rect x="4" y="10" width="12" height="12" rx="2" fill="#ffffff" stroke="#64748b" strokeWidth="1.4" />
          <polyline points="6.5,16 9.5,19 14,12.5" stroke={DARK} strokeWidth="1.8" fill="none" />
          <circle cx="23" cy="11" r="4" fill="#6366f1" />
          <circle cx="23" cy="22" r="4" fill="#ffffff" stroke="#64748b" strokeWidth="1.3" />
        </>
      );
    case 'control-06':
      return (
        <>
          <text x="4" y="21" fill={DARK} fontSize="11" fontWeight="800" fontFamily="sans-serif">a=</text>
          <rect x="17" y="9" width="11" height="15" rx="1.5" fill="#ffffff" stroke="#64748b" strokeWidth="1.3" />
          <text x="22.5" y="20.5" textAnchor="middle" fill={DARK} fontSize="11" fontWeight="700" fontFamily="sans-serif">1</text>
        </>
      );

    // View tools (4-way arrow & sub-tools)
    case 'view-pan':
      return (
        <>
          <line x1="16" y1="5" x2="16" y2="27" stroke={DARK} strokeWidth="2.2" />
          <line x1="5" y1="16" x2="27" y2="16" stroke={DARK} strokeWidth="2.2" />
          <polygon points="16,3 12,8 20,8" fill={DARK} />
          <polygon points="16,29 12,24 20,24" fill={DARK} />
          <polygon points="3,16 8,12 8,20" fill={DARK} />
          <polygon points="29,16 24,12 24,20" fill={DARK} />
        </>
      );
    case 'view-zoom-in':
      return (
        <>
          <circle cx="14" cy="14" r="8" stroke={DARK} strokeWidth="1.7" />
          <line x1="20" y1="20" x2="27" y2="27" stroke={DARK} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="10.5" y1="14" x2="17.5" y2="14" stroke={BLUE} strokeWidth="1.8" />
          <line x1="14" y1="10.5" x2="14" y2="17.5" stroke={BLUE} strokeWidth="1.8" />
        </>
      );
    case 'view-zoom-out':
      return (
        <>
          <circle cx="14" cy="14" r="8" stroke={DARK} strokeWidth="1.7" />
          <line x1="20" y1="20" x2="27" y2="27" stroke={DARK} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="10.5" y1="14" x2="17.5" y2="14" stroke={RED} strokeWidth="1.8" />
        </>
      );
    case 'view-show-hide':
      return (
        <>
          <circle cx="12" cy="12" r="5" fill="#6366f1" />
          <circle cx="21" cy="21" r="5" fill="#ffffff" stroke="#64748b" strokeWidth="1.6" />
        </>
      );
    case 'view-label':
      return (
        <text x="16" y="21" textAnchor="middle" fill={BLUE} fontSize="14" fontWeight="800" fontFamily="serif" fontStyle="italic">AA</text>
      );
    case 'view-delete':
      return (
        <>
          <rect x="9" y="10" width="14" height="16" rx="2" fill="#fee2e2" stroke={RED} strokeWidth="1.5" />
          <line x1="7" y1="10" x2="25" y2="10" stroke={RED} strokeWidth="1.8" />
          <line x1="13" y1="7" x2="19" y2="7" stroke={RED} strokeWidth="1.8" />
          <line x1="13.5" y1="14" x2="13.5" y2="22" stroke={RED} strokeWidth="1.3" />
          <line x1="18.5" y1="14" x2="18.5" y2="22" stroke={RED} strokeWidth="1.3" />
        </>
      );

    default:
      return <Dot x={16} y={16} />;
  }
}
