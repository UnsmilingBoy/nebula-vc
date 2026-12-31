import { useEffect } from 'react';
import { Download, X } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { fileUrl } from '@/lib/utils';

export function ChatLightbox() {
  const lightbox = useStore((s) => s.lightbox);
  const close = useStore((s) => s.closeLightbox);
  const apiOrigin = useStore((s) => s.apiOrigin);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, close]);

  if (!lightbox) return null;
  const stored = lightbox.url.startsWith('/uploads/chat/');
  const href = stored ? `${lightbox.url}?download=1` : lightbox.url;
  return (
    <div
      className="fixed inset-0 z-[115] flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Media preview"
      onClick={close}
    >
      <div className="relative max-h-full max-w-full" onClick={(e) => e.stopPropagation()}>
        <img
          src={fileUrl(lightbox.url, apiOrigin)}
          alt={lightbox.name || 'Media preview'}
          className="max-h-[calc(var(--app-vh)*0.86)] max-w-[calc(var(--app-vw)*0.92)] rounded-2xl object-contain shadow-float"
        />
        <div className="absolute right-3 top-3 flex gap-1.5">
          <a
            href={href}
            download={lightbox.name || undefined}
            rel="noopener noreferrer"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-black/70 text-white transition-colors hover:bg-black/90"
            aria-label="Download original"
            title="Download original"
          >
            <Download className="h-4 w-4" />
          </a>
          <button
            type="button"
            onClick={close}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-black/70 text-white transition-colors hover:bg-black/90"
            aria-label="Close preview"
            title="Close (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
