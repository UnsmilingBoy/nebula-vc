import * as React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { Info } from 'lucide-react';
import { cn } from '@/lib/utils';

export const TooltipProvider = TooltipPrimitive.Provider;

interface TipProps {
  content?: React.ReactNode;
  children: React.ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  shortcut?: string;
  /** Wrap in a span so tooltips still fire on disabled buttons. */
  wrapTrigger?: boolean;
  className?: string;
}

export function Tip({ content, children, side = 'top', align = 'center', shortcut, wrapTrigger, className }: TipProps) {
  if (!content) return <>{children}</>;
  const triggerChild = wrapTrigger ? <span className="inline-flex shrink-0">{children}</span> : children;
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{triggerChild}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          align={align}
          sideOffset={7}
          collisionPadding={10}
          className={cn(
            'z-[200] max-w-[290px] select-none rounded-xl border border-white/[0.1] bg-[#1B1F1B] px-3 py-2 text-[11px] leading-relaxed text-ink shadow-[0_12px_32px_rgba(0,0,0,0.6)]',
            className,
          )}
        >
          {shortcut ? (
            <span className="flex items-center gap-2.5">
              <span className="min-w-0 flex-1">{content}</span>
              <kbd className="shrink-0 rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-muted">{shortcut}</kbd>
            </span>
          ) : content}
          <TooltipPrimitive.Arrow className="fill-[#1B1F1B]" />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export function TipLines({ title, detail }: { title: React.ReactNode; detail?: React.ReactNode }) {
  return (
    <span className="block">
      <span className="block font-medium text-ink">{title}</span>
      {detail && <span className="mt-0.5 block text-[11px] leading-relaxed text-muted">{detail}</span>}
    </span>
  );
}

export function InfoLabel({ label, tip, className }: { label: React.ReactNode; tip: React.ReactNode; className?: string }) {
  return (
    <Tip content={tip}>
      <span
        tabIndex={0}
        className={cn('inline-flex cursor-help items-center gap-1 rounded text-xs font-medium text-ink outline-none focus-visible:ring-1 focus-visible:ring-accent', className)}
      >
        {label}
        <Info className="h-3 w-3 text-muted/60" aria-hidden="true" />
      </span>
    </Tip>
  );
}
