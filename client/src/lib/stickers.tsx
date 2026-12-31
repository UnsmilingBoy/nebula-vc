import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface StickerDef {
  id: string;
  name: string;
  tags: string;
  Component: (props: { className?: string }) => JSX.Element;
}

function Frame({
  id,
  label,
  bg,
  bgTo,
  className,
  children,
  defs,
}: {
  id: string;
  label: string;
  bg: string;
  bgTo: string;
  className?: string;
  children: ReactNode;
  defs?: ReactNode;
}) {
  return (
    <svg viewBox="0 0 120 120" className={className} role="img" aria-label={label}>
      <defs>
        <radialGradient id={`st-${id}-bg`} cx="28%" cy="20%" r="95%">
          <stop offset="0%" stopColor={bg} />
          <stop offset="100%" stopColor={bgTo} />
        </radialGradient>
        <clipPath id={`st-${id}-clip`}>
          <rect x="4" y="4" width="112" height="112" rx="30" />
        </clipPath>
        {defs}
      </defs>
      <rect x="4" y="4" width="112" height="112" rx="30" fill={`url(#st-${id}-bg)`} />
      <g clipPath={`url(#st-${id}-clip)`}>{children}</g>
      <rect x="4.75" y="4.75" width="110.5" height="110.5" rx="29.25" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="1.5" />
    </svg>
  );
}

const Stars = ({ points }: { points: [number, number, number][] }) => (
  <>
    {points.map(([x, y, r], i) => (
      <circle key={i} cx={x} cy={y} r={r} fill="#fff" opacity={0.45 + (i % 3) * 0.15} />
    ))}
  </>
);

function RocketSticker({ className }: { className?: string }) {
  return (
    <Frame id="rocket" label="Rocket sticker" bg="#1F4A38" bgTo="#0A1411" className={className}>
      <Stars points={[[22, 26, 1.6], [96, 20, 1.2], [101, 88, 1.7], [18, 88, 1.1], [88, 44, 1]]} />
      <g transform="rotate(38 60 62)">
        <path d="M44 76 C36 81 33 91 35 100 C44 96 50 90 52 82 Z" fill="#2F8A5F" />
        <path d="M76 76 C84 81 87 91 85 100 C76 96 70 90 68 82 Z" fill="#2F8A5F" />
        <path d="M50 78 C52 92 56 100 60 109 C64 100 68 92 70 78 Z" fill="#FB923C" />
        <path d="M55 80 C56 90 58 97 60 102 C62 97 64 90 65 80 Z" fill="#FDE047" />
        <path d="M60 14 C74 27 78 48 74 82 L46 82 C42 48 46 27 60 14 Z" fill="#F8FAF7" />
        <path d="M60 14 C52 22 48 33 47 46 L73 46 C72 33 68 22 60 14 Z" fill="#B6F23A" />
        <circle cx="60" cy="54" r="9" fill="#0F172A" stroke="#94A3B8" strokeWidth="3" />
        <circle cx="57" cy="51" r="2.6" fill="#7DD3FC" />
        <path d="M50 74 H70" stroke="#CBD5E1" strokeWidth="3" strokeLinecap="round" />
      </g>
    </Frame>
  );
}

function AlienSticker({ className }: { className?: string }) {
  return (
    <Frame id="alien" label="Alien sticker" bg="#3B2566" bgTo="#120B22" className={className}>
      <Stars points={[[20, 22, 1.5], [102, 30, 1.2], [96, 94, 1.6], [16, 82, 1]]} />
      <path d="M46 32 C44 21 40 17 34 15" stroke="#86EFAC" strokeWidth="3.5" strokeLinecap="round" fill="none" />
      <circle cx="33" cy="14" r="5" fill="#B6F23A" />
      <path d="M74 32 C76 21 80 17 86 15" stroke="#86EFAC" strokeWidth="3.5" strokeLinecap="round" fill="none" />
      <circle cx="87" cy="14" r="5" fill="#B6F23A" />
      <ellipse cx="60" cy="67" rx="38" ry="36" fill="#86EFAC" />
      <ellipse cx="60" cy="72" rx="38" ry="31" fill="#4ADE80" opacity=".35" />
      <ellipse cx="46" cy="63" rx="8.5" ry="12" fill="#0C0D0C" transform="rotate(-12 46 63)" />
      <ellipse cx="74" cy="63" rx="8.5" ry="12" fill="#0C0D0C" transform="rotate(12 74 63)" />
      <circle cx="43" cy="58" r="2.6" fill="#fff" />
      <circle cx="71" cy="58" r="2.6" fill="#fff" />
      <path d="M52 85 Q60 92 68 85" stroke="#14532D" strokeWidth="3.5" strokeLinecap="round" fill="none" />
    </Frame>
  );
}

function PlanetSticker({ className }: { className?: string }) {
  return (
    <Frame id="planet" label="Ringed planet sticker" bg="#12305F" bgTo="#070E1F" className={className}>
      <Stars points={[[18, 22, 1.4], [98, 18, 1.8], [104, 74, 1.3], [16, 94, 1.7], [88, 100, 1]]} />
      <g transform="rotate(-22 60 64)">
        <path d="M10 64 A50 13 0 0 1 110 64" stroke="#FDE68A" strokeWidth="5" fill="none" opacity=".55" strokeLinecap="round" />
      </g>
      <circle cx="60" cy="60" r="31" fill="#3B82F6" />
      <circle cx="52" cy="50" r="30" fill="#60A5FA" opacity=".35" />
      <ellipse cx="50" cy="52" rx="8" ry="5" fill="#1D4ED8" opacity=".5" transform="rotate(-20 50 52)" />
      <ellipse cx="70" cy="69" rx="10" ry="6" fill="#1D4ED8" opacity=".45" transform="rotate(15 70 69)" />
      <ellipse cx="64" cy="42" rx="5" ry="3" fill="#1D4ED8" opacity=".4" />
      <g transform="rotate(-22 60 64)">
        <path d="M10 64 A50 13 0 0 0 110 64" stroke="#FDE68A" strokeWidth="5.5" fill="none" strokeLinecap="round" />
      </g>
    </Frame>
  );
}

function MoonSticker({ className }: { className?: string }) {
  return (
    <Frame
      id="moon"
      label="Crescent moon sticker"
      bg="#312E81"
      bgTo="#0D0B24"
      className={className}
      defs={
        <mask id="st-moon-cut">
          <rect width="120" height="120" fill="#fff" />
          <circle cx="78" cy="48" r="31" fill="#000" />
        </mask>
      }
    >
      <Stars points={[[20, 22, 1.5], [98, 24, 1.2], [104, 92, 1.5], [86, 98, 1], [30, 42, 1]]} />
      <circle cx="57" cy="65" r="37" fill="#FDE68A" mask="url(#st-moon-cut)" />
      <path d="M35 58 q5 5 10 0" stroke="#92400E" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      <path d="M40 74 q6 5 12 0" stroke="#92400E" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      <path d="M28 102 C28 96 34 94 38 96 C40 90 50 90 52 96 C58 94 64 98 62 102 Z" fill="#C7D2FE" opacity=".85" />
    </Frame>
  );
}

function UfoSticker({ className }: { className?: string }) {
  return (
    <Frame id="ufo" label="UFO sticker" bg="#12403C" bgTo="#061212" className={className}>
      <Stars points={[[18, 20, 1.5], [102, 26, 1.3], [96, 48, 1], [22, 46, 1.1], [64, 16, 1]]} />
      <path d="M42 70 L78 70 L94 112 L26 112 Z" fill="#86EFAC" opacity=".18" />
      <path d="M48 70 L72 70 L81 112 L39 112 Z" fill="#B6F23A" opacity=".22" />
      <path d="M36 58 C36 34 84 34 84 58 Z" fill="#7DD3FC" />
      <path d="M44 52 C46 42 60 39 66 43" stroke="#E0F2FE" strokeWidth="3" strokeLinecap="round" fill="none" opacity=".85" />
      <ellipse cx="60" cy="63" rx="44" ry="14" fill="#94A3B8" />
      <ellipse cx="60" cy="59" rx="44" ry="12" fill="#CBD5E1" />
      <circle cx="34" cy="65" r="3.5" fill="#FDE047" />
      <circle cx="60" cy="69" r="4" fill="#F472B6" />
      <circle cx="86" cy="65" r="3.5" fill="#7DD3FC" />
    </Frame>
  );
}

function CometSticker({ className }: { className?: string }) {
  return (
    <Frame id="comet" label="Comet sticker" bg="#1B2A57" bgTo="#070B1C" className={className}>
      <Stars points={[[20, 44, 1.2], [100, 30, 1.5], [94, 100, 1.2], [24, 86, 1], [106, 58, 1]]} />
      <path d="M28 30 L82 66" stroke="#FDE68A" strokeWidth="12" strokeLinecap="round" opacity=".22" />
      <path d="M23 24 L77 61" stroke="#FDBA74" strokeWidth="7" strokeLinecap="round" opacity=".55" />
      <path d="M18 18 L71 55" stroke="#FEF3C7" strokeWidth="3" strokeLinecap="round" opacity=".9" />
      <path d="M86 60 L92 73 L105 75 L95 84 L98 98 L86 91 L74 98 L77 84 L67 75 L80 73 Z" fill="#FDE047" stroke="#F59E0B" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="83" cy="77" r="2" fill="#78350F" />
      <circle cx="91" cy="77" r="2" fill="#78350F" />
      <path d="M84 84 Q87 87 90 84" stroke="#78350F" strokeWidth="2" fill="none" strokeLinecap="round" />
    </Frame>
  );
}

function BlackHoleSticker({ className }: { className?: string }) {
  return (
    <Frame id="blackhole" label="Black hole sticker" bg="#2C1838" bgTo="#08050D" className={className}>
      <Stars points={[[18, 20, 1.4], [102, 22, 1.6], [100, 100, 1.3], [20, 100, 1.2], [60, 12, 1]]} />
      <g transform="rotate(-18 60 60)">
        <path d="M12 60 A48 20 0 0 1 108 60" stroke="#F97316" strokeWidth="8" fill="none" opacity=".65" strokeLinecap="round" />
        <path d="M24 60 A36 13 0 0 1 96 60" stroke="#FDE047" strokeWidth="4" fill="none" opacity=".6" strokeLinecap="round" />
      </g>
      <circle cx="60" cy="60" r="23" fill="#050308" />
      <circle cx="60" cy="60" r="26" fill="none" stroke="#FB923C" strokeWidth="2.5" opacity=".85" />
      <g transform="rotate(-18 60 60)">
        <path d="M12 60 A48 20 0 0 0 108 60" stroke="#F97316" strokeWidth="8" fill="none" strokeLinecap="round" />
        <path d="M24 60 A36 13 0 0 0 96 60" stroke="#FDE047" strokeWidth="4" fill="none" strokeLinecap="round" />
      </g>
    </Frame>
  );
}

function AstroCatSticker({ className }: { className?: string }) {
  return (
    <Frame id="astroc" label="Space cat sticker" bg="#401F4D" bgTo="#120A18" className={className}>
      <Stars points={[[18, 24, 1.4], [102, 20, 1.2], [100, 96, 1.5], [20, 88, 1]]} />
      <circle cx="60" cy="62" r="41" fill="rgba(255,255,255,0.08)" stroke="#E2E8F0" strokeWidth="4" />
      <path d="M36 48 L38 24 L54 38 Z" fill="#FB923C" />
      <path d="M84 48 L82 24 L66 38 Z" fill="#FB923C" />
      <path d="M40 38 L41 28 L48 34 Z" fill="#F9A8D4" />
      <path d="M80 38 L79 28 L72 34 Z" fill="#F9A8D4" />
      <circle cx="60" cy="62" r="27" fill="#FDBA74" />
      <ellipse cx="49" cy="60" rx="4" ry="5.5" fill="#1F2937" />
      <ellipse cx="71" cy="60" rx="4" ry="5.5" fill="#1F2937" />
      <circle cx="47.6" cy="58" r="1.5" fill="#fff" />
      <circle cx="69.6" cy="58" r="1.5" fill="#fff" />
      <path d="M57 68 L63 68 L60 72 Z" fill="#F472B6" />
      <path d="M60 72 Q56 78 51 75 M60 72 Q64 78 69 75" stroke="#7C2D12" strokeWidth="2" fill="none" strokeLinecap="round" />
      <path d="M34 72 L22 70 M34 78 L23 82 M86 72 L98 70 M86 78 L97 82" stroke="#FDBA74" strokeWidth="2" strokeLinecap="round" />
      <path d="M30 46 C34 25 86 25 90 46" stroke="#E2E8F0" strokeWidth="4" fill="none" strokeLinecap="round" opacity=".9" />
      <path d="M40 40 C46 32 58 30 66 32" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" opacity=".65" />
    </Frame>
  );
}

function StarSticker({ className }: { className?: string }) {
  return (
    <Frame id="star" label="Happy star sticker" bg="#5A3F10" bgTo="#1A1205" className={className}>
      <Stars points={[[20, 88, 1.4], [102, 26, 1.3], [98, 98, 1.1], [26, 34, 1]]} />
      <path d="M60 18 L71 44 L99 47 L78 66 L84 94 L60 80 L36 94 L42 66 L21 47 L49 44 Z" fill="#FDE047" stroke="#F59E0B" strokeWidth="3" strokeLinejoin="round" />
      <circle cx="50" cy="56" r="3.2" fill="#78350F" />
      <circle cx="70" cy="56" r="3.2" fill="#78350F" />
      <path d="M52 66 Q60 74 68 66" stroke="#78350F" strokeWidth="3" fill="none" strokeLinecap="round" />
      <circle cx="42" cy="65" r="3.5" fill="#FB923C" opacity=".55" />
      <circle cx="78" cy="65" r="3.5" fill="#FB923C" opacity=".55" />
      <path d="M22 22 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 z" fill="#FEF3C7" opacity=".85" />
    </Frame>
  );
}

function SatelliteSticker({ className }: { className?: string }) {
  return (
    <Frame id="sat" label="Satellite sticker" bg="#12325C" bgTo="#06111F" className={className}>
      <Stars points={[[18, 20, 1.4], [100, 96, 1.4], [26, 100, 1.1], [96, 12, 1.1]]} />
      <rect x="12" y="52" width="32" height="24" rx="3" fill="#1D4ED8" stroke="#93C5FD" strokeWidth="2" />
      <path d="M23 52 V76 M34 52 V76 M12 64 H44" stroke="#93C5FD" strokeWidth="1.5" opacity=".7" />
      <rect x="76" y="52" width="32" height="24" rx="3" fill="#1D4ED8" stroke="#93C5FD" strokeWidth="2" />
      <path d="M87 52 V76 M98 52 V76 M76 64 H108" stroke="#93C5FD" strokeWidth="1.5" opacity=".7" />
      <rect x="44" y="64" width="8" height="4" fill="#94A3B8" />
      <rect x="68" y="64" width="8" height="4" fill="#94A3B8" />
      <rect x="50" y="48" width="20" height="36" rx="5" fill="#E2E8F0" />
      <rect x="50" y="61" width="20" height="6" fill="#3A9A6C" />
      <circle cx="60" cy="54.5" r="2.5" fill="#0F172A" />
      <path d="M46 44 C46 29 74 29 74 44 Z" fill="#7DD3FC" />
      <path d="M60 44 V58" stroke="#94A3B8" strokeWidth="2.5" />
      <path d="M78 22 C86 27 86 39 78 44" stroke="#B6F23A" strokeWidth="3" fill="none" strokeLinecap="round" />
      <path d="M86 16 C98 24 98 42 86 50" stroke="#B6F23A" strokeWidth="3" fill="none" strokeLinecap="round" opacity=".55" />
    </Frame>
  );
}

function GhostSticker({ className }: { className?: string }) {
  return (
    <Frame id="ghost" label="Space ghost sticker" bg="#4C1D95" bgTo="#140826" className={className}>
      <Stars points={[[18, 24, 1.4], [102, 22, 1.2], [100, 92, 1.5], [22, 86, 1]]} />
      <path d="M34 94 V56 C34 36 46 24 60 24 C74 24 86 36 86 56 V94 L76 86 L68 94 L60 86 L52 94 L44 86 Z" fill="#F8FAFC" />
      <ellipse cx="50" cy="55" rx="5" ry="7" fill="#1E1B4B" />
      <ellipse cx="70" cy="55" rx="5" ry="7" fill="#1E1B4B" />
      <circle cx="48.5" cy="52.5" r="1.8" fill="#fff" />
      <circle cx="68.5" cy="52.5" r="1.8" fill="#fff" />
      <ellipse cx="60" cy="69" rx="5" ry="6.5" fill="#1E1B4B" />
      <circle cx="40" cy="67" r="4" fill="#F9A8D4" opacity=".7" />
      <circle cx="80" cy="67" r="4" fill="#F9A8D4" opacity=".7" />
    </Frame>
  );
}

function HeartSticker({ className }: { className?: string }) {
  return (
    <Frame id="heart" label="Heart sticker" bg="#5B1535" bgTo="#180610" className={className}>
      <Stars points={[[98, 22, 1.3], [20, 92, 1.4], [100, 100, 1.1]]} />
      <path d="M60 95 C22 70 25 41 44 37 C52 35 58 41 60 47 C62 41 68 35 76 37 C95 41 98 70 60 95 Z" fill="#FB7185" />
      <path d="M60 95 C24 71 25 42 43 38 C38 48 38 68 60 88 Z" fill="#FDA4AF" opacity=".55" />
      <path d="M42 48 C44 44 48 43 51 44" stroke="#fff" strokeWidth="3" strokeLinecap="round" fill="none" opacity=".8" />
      <path d="M20 24 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 z" fill="#FDE68A" opacity=".9" />
      <path d="M98 76 l1.5 4 4 1.5 -4 1.5 -1.5 4 -1.5 -4 -4 -1.5 4 -1.5 z" fill="#FDE68A" opacity=".7" />
    </Frame>
  );
}

export const STICKERS: StickerDef[] = [
  { id: 'nebula-rocket', name: 'Rocket', tags: 'rocket launch space ship go blast off', Component: RocketSticker },
  { id: 'nebula-alien', name: 'Alien', tags: 'alien ufo green space hello hi', Component: AlienSticker },
  { id: 'nebula-planet', name: 'Ringed planet', tags: 'planet saturn space orbit rings', Component: PlanetSticker },
  { id: 'nebula-moon', name: 'Crescent moon', tags: 'moon night sleep crescent stars dream', Component: MoonSticker },
  { id: 'nebula-ufo', name: 'UFO', tags: 'ufo alien spaceship beam abduct', Component: UfoSticker },
  { id: 'nebula-comet', name: 'Comet', tags: 'comet shooting star wish fast zoom', Component: CometSticker },
  { id: 'nebula-blackhole', name: 'Black hole', tags: 'blackhole space galaxy void orbit', Component: BlackHoleSticker },
  { id: 'nebula-astroc', name: 'Space cat', tags: 'cat astronaut space helmet cute meow', Component: AstroCatSticker },
  { id: 'nebula-star', name: 'Happy star', tags: 'star happy smile shine sparkle', Component: StarSticker },
  { id: 'nebula-satellite', name: 'Satellite', tags: 'satellite dish signal comms antenna', Component: SatelliteSticker },
  { id: 'nebula-ghost', name: 'Space ghost', tags: 'ghost boo spooky cute halloween', Component: GhostSticker },
  { id: 'nebula-heart', name: 'Heart', tags: 'heart love like valentine crush', Component: HeartSticker },
];

export function stickerUrl(id: string): string {
  return `sticker:${id}`;
}

export function StickerView({ id, className }: { id: string; className?: string }) {
  const def = STICKERS.find((s) => s.id === id);
  if (!def) {
    return (
      <div className={cn('flex h-24 w-24 items-center justify-center rounded-2xl border border-dashed border-border px-2 text-center text-[10px] leading-tight text-muted', className)}>
        Sticker unavailable
      </div>
    );
  }
  const Comp = def.Component;
  return <Comp className={className} />;
}
