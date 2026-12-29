import { useId } from 'react';

/**
 * Minimal, matte planet & moon illustrations.
 * Real-solar-system bodies have authentic restrained palettes and signature details.
 */
type PlanetScheme = 'jupiter' | 'saturn' | 'uranus' | 'neptune' | 'pluto' | 'mars' | 'venus' | 'mercury' | 'earth' | 'fallback';

export function planetScheme(name: string): PlanetScheme {
  const n = name.toLowerCase();
  if (n.includes('jupiter')) return 'jupiter';
  if (n.includes('saturn')) return 'saturn';
  if (n.includes('uranus')) return 'uranus';
  if (n.includes('neptune')) return 'neptune';
  if (n.includes('pluto')) return 'pluto';
  if (n.includes('mars')) return 'mars';
  if (n.includes('venus')) return 'venus';
  if (n.includes('mercury')) return 'mercury';
  if (n.includes('earth') || n.includes('terra')) return 'earth';
  return 'fallback';
}

const FALLBACK_PALETTES = [
  ['#B99B8F', '#7A6258'],
  ['#94AFA1', '#566E64'],
  ['#B4A2C7', '#67587E'],
  ['#C2A97E', '#7A6848'],
  ['#8EABC2', '#526B80'],
  ['#C09292', '#7A5656'],
];

export function PlanetArt({ name, size = 120, className }: { name: string; size?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  const scheme = planetScheme(name);
  const fb = FALLBACK_PALETTES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % FALLBACK_PALETTES.length];

  const palettes: Record<PlanetScheme, [string, string]> = {
    jupiter: ['#DEC8A8', '#7D634C'],
    saturn: ['#E0D0A6', '#9B8A64'],
    uranus: ['#A9D6DC', '#5D96A2'],
    neptune: ['#527BB8', '#243F70'],
    pluto: ['#C2B3A2', '#6E6257'],
    mars: ['#C97C5B', '#763E2C'],
    venus: ['#D9C59A', '#9B8456'],
    mercury: ['#B5B2AE', '#66635F'],
    earth: ['#5C93BF', '#2D5274'],
    fallback: [fb[0], fb[1]],
  };
  const [c1, c2] = palettes[scheme];

  return (
    <svg width={size} height={size} viewBox="-80 -80 160 160" className={className} aria-hidden="true" style={{ overflow: 'visible' }}>
      <defs>
        <radialGradient id={`pg-${id}`} cx="32%" cy="28%" r="78%">
          <stop offset="0%" stopColor={c1} />
          <stop offset="62%" stopColor={c1} stopOpacity="0.92" />
          <stop offset="100%" stopColor={c2} />
        </radialGradient>
        <linearGradient id={`term-${id}`} x1="20%" y1="15%" x2="85%" y2="90%">
          <stop offset="0%" stopColor="#fff" stopOpacity="0.06" />
          <stop offset="55%" stopColor="#000" stopOpacity="0" />
          <stop offset="100%" stopColor="#050605" stopOpacity="0.48" />
        </linearGradient>
        <clipPath id={`pc-${id}`}><circle cx="0" cy="0" r="48" /></clipPath>
      </defs>

      {/* Back half of rings */}
      {scheme === 'saturn' && (
        <ellipse cx="0" cy="0" rx="78" ry="19" transform="rotate(-16)" fill="none" stroke="#CDBD91" strokeWidth="6" opacity="0.42" />
      )}
      {scheme === 'uranus' && (
        <ellipse cx="0" cy="0" rx="15" ry="72" transform="rotate(14)" fill="none" stroke="#BCE2E7" strokeWidth="1.8" opacity="0.28" />
      )}

      {/* Sphere */}
      <circle cx="0" cy="0" r="48" fill={`url(#pg-${id})`} />

      {/* Surface detail */}
      <g clipPath={`url(#pc-${id})`}>
        {scheme === 'jupiter' && (
          <>
            <rect x="-52" y="-34" width="104" height="8" fill="#B79772" opacity="0.45" />
            <rect x="-52" y="-19" width="104" height="11" fill="#EFE0C6" opacity="0.38" />
            <rect x="-52" y="-3" width="104" height="7" fill="#9C7B5A" opacity="0.42" />
            <rect x="-52" y="11" width="104" height="10" fill="#D5B992" opacity="0.5" />
            <rect x="-52" y="27" width="104" height="7" fill="#A98867" opacity="0.4" />
            <ellipse cx="17" cy="15" rx="9" ry="5" fill="#A9684F" opacity="0.58" />
          </>
        )}
        {scheme === 'saturn' && (
          <>
            <rect x="-52" y="-24" width="104" height="7" fill="#BFAE84" opacity="0.32" />
            <rect x="-52" y="-5" width="104" height="9" fill="#EFE3C2" opacity="0.34" />
            <rect x="-52" y="16" width="104" height="6" fill="#A89870" opacity="0.3" />
          </>
        )}
        {scheme === 'neptune' && (
          <>
            <path d="M-50 -12 Q0 -16 50 -10" stroke="#2B4B82" strokeWidth="5" fill="none" opacity="0.42" />
            <ellipse cx="-14" cy="10" rx="7" ry="4" fill="#1F3761" opacity="0.5" />
          </>
        )}
        {scheme === 'pluto' && (
          <>
            <circle cx="-20" cy="-14" r="12" fill="#8C7D70" opacity="0.35" />
            {/* Minimal, recognizable Pluto heart */}
            <path d="M-4 -5 C-13 -17 -27 -7 -17 7 L-6 19 L5 7 C15 -7 5 -17 -4 -5 Z" fill="#E6DDD1" opacity="0.48" />
          </>
        )}
        {scheme === 'earth' && (
          <>
            <ellipse cx="-14" cy="-10" rx="14" ry="9" fill="#7EA877" opacity="0.65" />
            <ellipse cx="18" cy="16" rx="11" ry="8" fill="#7EA877" opacity="0.6" />
            <circle cx="0" cy="-46" r="8" fill="#E8EFEA" opacity="0.7" />
          </>
        )}
        {scheme === 'mars' && <circle cx="-12" cy="-8" r="11" fill="#A95C41" opacity="0.3" />}
        {scheme === 'fallback' && (
          <>
            <rect x="-52" y="-14" width="104" height="7" fill={c2} opacity="0.3" />
            <rect x="-52" y="10" width="104" height="6" fill={c2} opacity="0.25" />
          </>
        )}
      </g>

      {/* Sphere terminator shading */}
      <circle cx="0" cy="0" r="48" fill={`url(#term-${id})`} />

      {/* Front half of Saturn's ring (passes in front of lower hemisphere) */}
      {scheme === 'saturn' && (
        <path d="M -75 21 Q 0 56 75 -21" fill="none" stroke="#E4D6AE" strokeWidth="4.5" strokeLinecap="round" opacity="0.88" transform="rotate(-16)" />
      )}
    </svg>
  );
}

const MOON_PALETTES: Record<string, [string, string]> = {
  io: ['#DEC078', '#9E7C34'],
  europa: ['#D8E6E8', '#8DA8B2'],
  ganymede: ['#B7A996', '#6E6559'],
  titan: ['#D5A45B', '#8C612B'],
  enceladus: ['#E8F0F2', '#A4BCC6'],
  rhea: ['#C9C7C0', '#7E7C76'],
  miranda: ['#BFC7CB', '#717C82'],
  titania: ['#CBBDB2', '#837468'],
  oberon: ['#B6ABA4', '#6B625B'],
  triton: ['#D8C3BC', '#937D76'],
  proteus: ['#9DA0A4', '#55585C'],
  nereid: ['#C9CFD2', '#7C8488'],
  charon: ['#B8B0A9', '#5F5852'],
  nix: ['#C5C1B8', '#76726A'],
  hydra: ['#D2D3D0', '#7E807D'],
  luna: ['#CFD2D0', '#7D807E'],
  phobos: ['#B2A393', '#695C4E'],
  deimos: ['#C2B5A4', '#786C5D'],
};

export function MoonArt({ name, size = 36, className }: { name: string; size?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  const key = name.toLowerCase().replace(/[^a-z]/g, '');
  const [c1, c2] = MOON_PALETTES[key] || ['#C8CEC8', '#727A74'];

  return (
    <svg width={size} height={size} viewBox="-50 -50 100 100" className={className} aria-hidden="true">
      <defs>
        <radialGradient id={`mg-${id}`} cx="32%" cy="28%" r="80%">
          <stop offset="0%" stopColor={c1} />
          <stop offset="100%" stopColor={c2} />
        </radialGradient>
        <clipPath id={`mc-${id}`}><circle cx="0" cy="0" r="40" /></clipPath>
      </defs>
      <circle cx="0" cy="0" r="40" fill={`url(#mg-${id})`} />
      <g clipPath={`url(#mc-${id})`}>
        {key === 'charon' && <circle cx="0" cy="-34" r="16" fill="#4E4540" opacity="0.7" />}
        {key === 'europa' && (
          <>
            <path d="M-38 -8 L20 12 M-22 34 L32 -24" stroke="#A98973" strokeWidth="2" opacity="0.4" />
          </>
        )}
        {key !== 'charon' && key !== 'titan' && (
          <>
            <circle cx="-13" cy="-9" r="6" fill={c2} opacity="0.28" />
            <circle cx="14" cy="12" r="8" fill={c2} opacity="0.24" />
            <circle cx="-4" cy="21" r="4" fill={c2} opacity="0.25" />
          </>
        )}
      </g>
      <circle cx="0" cy="0" r="40" fill="#000" opacity="0.1" />
    </svg>
  );
}
