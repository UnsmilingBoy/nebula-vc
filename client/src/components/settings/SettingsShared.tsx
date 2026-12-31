import { X } from 'lucide-react';

/** Shared card shell for settings pages. */
export function SectionCard({ title, description, children, action }: { title: string; description?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-white/[0.07] bg-[#121412] p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          {description && <p className="mt-1 text-xs leading-relaxed text-muted">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Shared circular close button with the ESC hint used by full-page settings. */
export function SettingsCloseButton({ onClose, label, testId }: { onClose: () => void; label: string; testId?: string }) {
  return (
    <button onClick={onClose} className="group flex shrink-0 flex-col items-center gap-1 text-muted hover:text-ink" aria-label={label} data-testid={testId}>
      <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.03] transition-colors group-hover:border-accent/50">
        <X className="h-5 w-5" />
      </span>
      <span className="text-[9px] font-bold tracking-wider">ESC</span>
    </button>
  );
}
