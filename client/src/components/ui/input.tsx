import * as React from 'react';
import { cn } from '@/lib/utils';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      ref={ref}
      className={cn(
        'flex h-11 w-full rounded-control border border-border bg-bg/80 px-3.5 py-2 text-sm text-ink placeholder:text-muted/60 transition-colors focus:border-accent/60 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
      {...props}
    />
  )
);
Input.displayName = 'Input';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        'flex min-h-[80px] w-full rounded-control border border-border bg-bg/80 px-3.5 py-2.5 text-sm text-ink placeholder:text-muted/60 focus:border-accent/60 focus:outline-none',
        className
      )}
      {...props}
    />
  )
);
Textarea.displayName = 'Textarea';
