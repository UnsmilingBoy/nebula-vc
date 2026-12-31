import { useEffect, useState } from 'react';
import {
  Download, File as FileIcon, FileArchive, FileAudio, FileCode2, FileImage, FileSpreadsheet, FileText, FileVideo, Maximize2,
} from 'lucide-react';
import type { MessageAttachment as Attachment } from '@/types/models';
import { useStore } from '@/store/useStore';
import { cn, fileUrl } from '@/lib/utils';
import { formatBytes, guessFileCategory } from '@/lib/chat-text';
import { StickerView } from '@/lib/stickers';

const FILE_ICONS = {
  image: FileImage,
  pdf: FileText,
  archive: FileArchive,
  audio: FileAudio,
  video: FileVideo,
  doc: FileText,
  sheet: FileSpreadsheet,
  code: FileCode2,
  file: FileIcon,
} as const;

export function MessageAttachment({
  attachment,
  compact = false,
  className,
}: {
  attachment: Attachment;
  compact?: boolean;
  className?: string;
}) {
  const apiOrigin = useStore((s) => s.apiOrigin);
  const openLightbox = useStore((s) => s.openLightbox);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [attachment.url]);

  const kind = attachment.kind;
  const src = fileUrl(attachment.url, apiOrigin);
  const stored = attachment.url.startsWith('/uploads/chat/');
  const downloadHref = stored ? `${src}?download=1` : src;

  if (kind === 'sticker') {
    const id = attachment.url.startsWith('sticker:') ? attachment.url.slice('sticker:'.length) : attachment.name || '';
    return (
      <div className={cn('mt-1 inline-flex', className)} data-attachment-kind="sticker">
        <StickerView id={id} className={compact ? 'h-28 w-28 drop-shadow-[0_6px_16px_rgba(0,0,0,0.35)]' : 'h-36 w-36 drop-shadow-[0_8px_22px_rgba(0,0,0,0.4)]'} />
      </div>
    );
  }

  if ((kind === 'image' || kind === 'gif') && !failed) {
    return (
      <button
        type="button"
        data-attachment-kind={kind}
        onClick={() => openLightbox({ url: src, kind, name: attachment.name })}
        className={cn(
          'group/media relative mt-1.5 block max-w-full overflow-hidden rounded-xl border border-white/[0.08] bg-black/30 transition-colors hover:border-accent/40 focus-visible:outline-accent',
          className,
        )}
        aria-label={`Open ${kind === 'gif' ? 'GIF' : 'image'}${attachment.name ? `: ${attachment.name}` : ''}`}
        title="Click to enlarge"
      >
        <img
          src={src}
          alt={attachment.name || (kind === 'gif' ? 'GIF' : 'Image')}
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className={cn(
            'block h-auto w-auto rounded-xl object-contain',
            compact ? 'max-h-44 max-w-[196px]' : 'max-h-72 max-w-[min(420px,100%)]',
          )}
        />
        {kind === 'gif' && (
          <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white">
            GIF
          </span>
        )}
        <span className="pointer-events-none absolute right-1.5 top-1.5 hidden rounded-md bg-black/65 p-1 text-white group-hover/media:block">
          <Maximize2 className="h-3 w-3" />
        </span>
      </button>
    );
  }

  const category = guessFileCategory(attachment.name, attachment.mime);
  const Icon = FILE_ICONS[category];
  return (
    <a
      href={downloadHref}
      download={attachment.name || true}
      rel="noopener noreferrer"
      data-attachment-kind="file"
      className={cn(
        'mt-1.5 flex max-w-full items-center gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.04] p-2.5 pr-3 transition-colors hover:border-accent/40 hover:bg-white/[0.06]',
        className,
      )}
      title={`Download ${attachment.name || 'attachment'}`}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent/12 text-accent">
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium text-ink">{attachment.name || 'Attachment'}</span>
        <span className="block text-[10px] uppercase tracking-wide text-muted">
          {category === 'file' ? 'File' : category}
          {attachment.size ? ` · ${formatBytes(attachment.size)}` : ''}
        </span>
      </span>
      <Download className="h-4 w-4 shrink-0 text-muted" />
    </a>
  );
}
