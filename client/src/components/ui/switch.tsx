import * as React from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cn } from '@/lib/utils';

export const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    className={cn(
      'peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-border bg-raised transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent data-[state=checked]:bg-accent data-[state=checked]:border-accent',
      className
    )}
    {...props}
    ref={ref}
  >
    <SwitchPrimitive.Thumb className="pointer-events-none block h-4 w-4 rounded-full bg-muted shadow-lg transition-transform data-[state=checked]:translate-x-5 data-[state=checked]:bg-on-accent data-[state=unchecked]:translate-x-1" />
  </SwitchPrimitive.Root>
));
Switch.displayName = 'Switch';

export const Badge = ({ children, className, tone = 'neutral' }: { children: React.ReactNode; className?: string; tone?: 'neutral' | 'accent' | 'guest' | 'live' | 'danger' }) => {
  const tones = {
    neutral: 'bg-white/[0.06] text-muted border-white/[0.07]',
    accent: 'bg-accent/12 text-accent border-accent/30',
    guest: 'bg-amber-400/10 text-amber-300 border-amber-400/25',
    live: 'bg-emerald-400/10 text-emerald-300 border-emerald-400/25',
    danger: 'bg-danger/10 text-danger border-danger/25',
  };
  return <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4', tones[tone], className)}>{children}</span>;
};
