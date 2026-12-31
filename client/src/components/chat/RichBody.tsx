import type { EmoteResolver } from '@/lib/chat-text';
import { parseRichText } from '@/lib/chat-text';
import { cn } from '@/lib/utils';

export function RichBody({
  body,
  resolveEmote,
  className,
}: {
  body: string;
  resolveEmote?: EmoteResolver;
  className?: string;
}) {
  const segments = parseRichText(body, resolveEmote);
  return (
    <p className={cn('whitespace-pre-wrap break-words text-xs leading-relaxed text-ink/90', className)}>
      {segments.map((seg, i) => {
        if (seg.type === 'link') {
          return (
            <a
              key={i}
              href={seg.href}
              target="_blank"
              rel="noopener noreferrer"
              className="break-all text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
            >
              {seg.text}
            </a>
          );
        }
        if (seg.type === 'emote') {
          return (
            <img
              key={i}
              src={seg.url}
              alt={`:${seg.name}:`}
              title={`:${seg.name}:`}
              loading="lazy"
              draggable={false}
              className="mx-0.5 inline-block h-[1.45em] w-[1.45em] translate-y-[0.28em] object-contain"
            />
          );
        }
        return <span key={i}>{seg.text}</span>;
      })}
    </p>
  );
}
