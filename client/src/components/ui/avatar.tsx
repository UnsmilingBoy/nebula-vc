import * as AvatarPrimitive from '@radix-ui/react-avatar';
import { MicOff, HeadphoneOff, Ear, ShieldCheck } from 'lucide-react';
import { cn, initials } from '@/lib/utils';

interface Props {
  name: string;
  avatarUrl?: string;
  accentColor?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  speaking?: boolean;
  micMuted?: boolean;
  deafened?: boolean;
  isGuest?: boolean;
  edge?: boolean;
  ring?: boolean;
  className?: string;
}

const sizes = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-xs',
  lg: 'h-14 w-14 text-base',
  xl: 'h-20 w-20 text-xl',
};

export function Avatar({
  name, avatarUrl, accentColor = '#3A9A6C', size = 'md', speaking, micMuted, deafened, isGuest, edge, ring = true, className,
}: Props) {
  return (
    <div className={cn('relative inline-block shrink-0 rounded-full', speaking && 'speaking-ring', sizes[size], className)} title={name}>
      <div
        className={cn(
          'relative h-full w-full overflow-hidden rounded-full border-2 bg-raised',
          ring ? 'border-white/[0.07]' : 'border-transparent',
          isGuest && 'border-dashed'
        )}
          style={{
          borderColor: speaking ? undefined : accentColor || undefined,
          boxShadow: !speaking && accentColor ? `inset 0 0 18px ${accentColor}22` : undefined,
        }}
      >
        <AvatarPrimitive.Root className="h-full w-full">
          {avatarUrl ? <AvatarPrimitive.Image src={avatarUrl} alt={name} className="h-full w-full object-cover" /> : null}
          <AvatarPrimitive.Fallback
            className="flex h-full w-full items-center justify-center font-semibold"
            style={{ background: `linear-gradient(135deg, ${accentColor}30, #1E211E)`, color: accentColor }}
            delayMs={200}
          >
            {initials(name)}
          </AvatarPrimitive.Fallback>
        </AvatarPrimitive.Root>
      </div>

      {(micMuted || deafened || edge || isGuest) && (
        <span
          className={cn(
            'absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border border-surface text-[10px]',
            edge ? 'bg-accent text-on-accent' : deafened ? 'bg-danger text-bg' : micMuted ? 'bg-raised text-muted' : 'bg-accent/90 text-on-accent'
          )}
          aria-label={edge ? 'Overhearing at edge' : deafened ? 'Deafened' : micMuted ? 'Muted' : 'Guest'}
        >
          {edge ? <Ear className="h-2.5 w-2.5" /> : deafened ? <HeadphoneOff className="h-2.5 w-2.5" /> : micMuted ? <MicOff className="h-2.5 w-2.5" /> : <ShieldCheck className="h-2.5 w-2.5" />}
        </span>
      )}
    </div>
  );
}
